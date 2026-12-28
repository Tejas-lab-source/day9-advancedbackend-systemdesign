// Starts both services, connects them with real HTTP and a real PostgreSQL, and breaks things.
// Retry delays are very short here. The rules are the same as in the demo.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import pg from 'pg';
import { startProvider } from '../services/provider/src/server.ts';
import { signedHeaders, signWebhook } from '../services/provider/src/signature.ts';
import { startShop } from '../services/shop/src/server.ts';

process.env.LOG_SILENT ??= '1';
const webhookSecret = `whsec_${randomBytes(32).toString('base64')}`;
const MAX_ATTEMPTS = 4;

let shop: Awaited<ReturnType<typeof startShop>>;
let provider: Awaited<ReturnType<typeof startProvider>>;
let shopApi: string;
let providerApi: string;
let webhookUrl: string;

before(async () => {
  await recreateDatabases('test_shop', 'test_provider');
  const providerPort = 4901; // the shop must know it before the provider starts
  shop = await startShop({
    apiPort: 0, webhookPort: 0, webhookSecret, slowReplyMs: 600,
    db: dbConfig('test_shop'), providerUrl: `http://127.0.0.1:${providerPort}`,
  });
  webhookUrl = `http://127.0.0.1:${shop.webhookPort}/webhooks/payments`;
  provider = await startProvider({
    port: providerPort, webhookSecret, webhookUrl, db: dbConfig('test_provider'),
    paymentDelayMs: 50, retryBaseMs: 100, retryCapMs: 400, maxAttempts: MAX_ATTEMPTS, deliveryTimeoutMs: 300,
  });
  shopApi = `http://127.0.0.1:${shop.apiPort}`;
  providerApi = `http://127.0.0.1:${providerPort}`;
});

after(async () => {
  await provider?.stop();
  await shop?.stop();
});

beforeEach(async () => {
  await setMode('normal');
});

test('normal payment: the order is paid by the webhook, once', async () => {
  const id = await createOrder('succeed');
  await waitForStatus(id, 'paid');
  await assertPaidOnce(id);
});

test('shop is down: the provider retries, and the order is paid once when the shop is back', async () => {
  await setMode('down');
  const id = await createOrder('succeed');
  await waitFor('one failed attempt', async () => (await deliveryOf(id))?.attempts.length >= 1);
  const failed = await deliveryOf(id);
  assert.equal(failed.attempts[0].status_code, null);
  assert.equal(failed.attempts[0].error, 'connection refused');
  assert.ok(failed.attempts[0].next_retry_at, 'the next retry time is saved');

  await setMode('normal');
  await waitForStatus(id, 'paid');
  await waitFor('delivered', async () => (await deliveryOf(id)).status === 'delivered');
  assert.equal((await deliveryOf(id)).attempts.at(-1).status_code, 200);
  await assertPaidOnce(id);
});

test('shop is slow: the provider times out and sends again, but the order is paid once', async () => {
  await setMode('slow');
  const id = await createOrder('succeed');
  await waitFor('a timeout', async () => (await deliveryOf(id))?.attempts.length >= 1);
  assert.equal((await deliveryOf(id)).attempts[0].error, 'timeout, no reply');
  await waitForStatus(id, 'paid'); // already paid, although the provider thinks it failed

  await setMode('normal');
  await waitFor('delivered', async () => (await deliveryOf(id)).status === 'delivered');
  assert.ok((await orderOf(id)).webhooks_received >= 2, 'the same event arrived more than once');
  await assertPaidOnce(id);
});

test('duplicate event: 20 copies at the same moment, the order is paid once', async () => {
  const id = 'order_race';
  await shop.db.query(`INSERT INTO orders (id, amount_cents, currency) VALUES ($1, 100, 'INR')`, [id]);
  const body = eventBody('payment.succeeded', id, 100);
  const codes = await Promise.all(Array.from({ length: 20 }, () => post('evt_race', body)));
  assert.deepEqual(new Set(codes), new Set([200]), 'duplicates also get 200');
  await waitForStatus(id, 'paid');
  assert.equal((await orderOf(id)).webhooks_received, 20);
  await assertPaidOnce(id);
});

test('duplicate button: 3 more copies are delivered and ignored', async () => {
  const id = await createOrder('succeed');
  await waitForStatus(id, 'paid');
  assert.equal((await call(`${providerApi}/demo/duplicate`, {})).status, 202);
  await waitFor('4 webhooks', async () => (await orderOf(id)).webhooks_received === 4);
  await assertPaidOnce(id);
});

test('tampered event: rejected with 401, and the order stays unpaid', async () => {
  const id = await createOrder('fail');
  await waitForStatus(id, 'failed');
  const reply = await call(`${providerApi}/demo/tampered`, {});
  assert.deepEqual(await reply.json(), { shopReplied: 401 });
  await pause(400);
  assert.equal((await orderOf(id)).status, 'failed');
  assert.equal(await timesPaid(id), 0);

  // Proof that the signature is what stopped it: the same content, honestly signed, is accepted
  assert.equal(await post('evt_honest', eventBody('payment.succeeded', id, 49900)), 200);
  await waitForStatus(id, 'paid');
});

test('replay attack: an old request with a correct signature is rejected', async () => {
  const body = eventBody('payment.succeeded', 'order_x', 100);
  const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
  const response = await fetch(webhookUrl, {
    method: 'POST', body,
    headers: {
      'webhook-id': 'evt_old', 'webhook-timestamp': String(tenMinutesAgo),
      'webhook-signature': signWebhook(webhookSecret, 'evt_old', tenMinutesAgo, body),
    },
  });
  assert.equal(response.status, 401);
});

test('dead letter: after the last attempt it stops, and the replay button delivers it', async () => {
  await setMode('down');
  const id = await createOrder('succeed');
  await waitFor('dead letter', async () => (await deliveryOf(id))?.status === 'dead');
  const dead = await deliveryOf(id);
  assert.equal(dead.attempts.length, MAX_ATTEMPTS);
  assert.equal(dead.attempts.at(-1).next_retry_at, null);

  await setMode('normal');
  await pause(500);
  assert.equal((await orderOf(id)).status, 'pending', 'nothing happens until a person clicks replay');
  assert.equal((await call(`${providerApi}/deliveries/${dead.id}/replay`, {})).status, 202);
  await waitForStatus(id, 'paid');
  await assertPaidOnce(id);
});

test('wrong order: a refund that arrives before its payment waits for it', async () => {
  const id = 'order_early';
  await shop.db.query(`INSERT INTO orders (id, amount_cents, currency) VALUES ($1, 100, 'INR')`, [id]);
  await post('evt_refund', eventBody('refund.created', id, 100));
  await waitFor('the note', async () => /waiting for payment/.test((await orderOf(id)).problem ?? ''));
  assert.equal((await orderOf(id)).status, 'pending');
  await post('evt_payment', eventBody('payment.succeeded', id, 100));
  await waitForStatus(id, 'refunded');
  await assertPaidOnce(id);
});

test('wrong amount: a signed event for another amount does not pay the order', async () => {
  const id = 'order_amount';
  await shop.db.query(`INSERT INTO orders (id, amount_cents, currency) VALUES ($1, 100, 'INR')`, [id]);
  await post('evt_amount', eventBody('payment.succeeded', id, 1));
  await waitFor('the error', async () => /expected 100 INR/.test((await orderOf(id)).problem ?? ''));
  assert.equal(await timesPaid(id), 0);
});

test('provider crash: a delivery that was left in "sending" is taken again', async () => {
  const id = await createOrder('succeed');
  await waitFor('delivered', async () => (await deliveryOf(id))?.status === 'delivered');
  const delivery = await deliveryOf(id);
  await provider.db.query(
    `UPDATE deliveries SET status = 'sending', locked_until = now() - interval '1 second' WHERE id = $1`, [delivery.id]);
  await waitFor('second delivery', async () => (await deliveryOf(id)).attempts.length === 2);
  await assertPaidOnce(id);
});

// --- helpers ---

function dbConfig(database: string): pg.PoolConfig {
  const { PGHOST, PGUSER, PGPASSWORD, PGPASSWORD_FILE } = process.env;
  return {
    host: PGHOST ?? '127.0.0.1',
    user: PGUSER ?? 'postgres',
    password: PGPASSWORD_FILE ? readFileSync(PGPASSWORD_FILE, 'utf8') : PGPASSWORD,
    database,
  };
}

async function recreateDatabases(...names: string[]): Promise<void> {
  const admin = new pg.Client(dbConfig('postgres'));
  await admin.connect();
  for (const name of names) {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  }
  await admin.end();
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what: string, check: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    if (await check()) return;
    await pause(25);
  }
  assert.fail(`waited 10 seconds for: ${what}`);
}

function call(url: string, body: object): Promise<Response> {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

async function setMode(mode: string): Promise<void> {
  assert.equal((await call(`${shopApi}/demo/mode`, { mode })).status, 200);
}

async function createOrder(outcome: 'succeed' | 'fail'): Promise<string> {
  const response = await call(`${shopApi}/orders`, { outcome });
  assert.equal(response.status, 201);
  return ((await response.json()) as { id: string }).id;
}

async function orderOf(id: string): Promise<any> {
  const { orders } = (await (await fetch(`${shopApi}/orders`)).json()) as { orders: any[] };
  return orders.find((order) => order.id === id);
}

async function deliveryOf(orderId: string): Promise<any> {
  const { deliveries } = (await (await fetch(`${providerApi}/deliveries`)).json()) as { deliveries: any[] };
  return deliveries.find((delivery) => delivery.order_id === orderId);
}

const timesPaid = async (id: string): Promise<number> => (await orderOf(id)).times_paid;

// The background worker needs a moment. Without the pause, we could miss a second booking.
async function assertPaidOnce(id: string): Promise<void> {
  await pause(400);
  assert.equal(await timesPaid(id), 1);
}

const waitForStatus = (id: string, status: string) =>
  waitFor(`${id} to be ${status}`, async () => (await orderOf(id)).status === status);

function eventBody(type: string, orderId: string, amount: number): string {
  return JSON.stringify({ type, data: { payment_id: 'pay_test', order_id: orderId, amount_cents: amount, currency: 'INR' } });
}

async function post(eventId: string, body: string): Promise<number> {
  return (await fetch(webhookUrl, { method: 'POST', headers: signedHeaders(webhookSecret, eventId, body), body })).status;
}
