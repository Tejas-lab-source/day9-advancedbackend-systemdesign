import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { log } from './log.ts';

const PRICE_CENTS = 49900; // SIMULATED product: a keyboard for 499 rupees
const CURRENCY = 'INR';

export async function createOrder(db: pg.Pool, providerUrl: string, outcome: 'succeed' | 'fail'): Promise<string> {
  const id = `order_${randomUUID().slice(0, 6)}`;
  // Save the order first: a very fast webhook must already find it
  await db.query('INSERT INTO orders (id, amount_cents, currency) VALUES ($1, $2, $3)', [id, PRICE_CENTS, CURRENCY]);
  log(`${id} created, asking the provider to take the payment`);

  const payment = await callProvider(`${providerUrl}/payments`, {
    order_id: id, amount_cents: PRICE_CENTS, currency: CURRENCY, outcome,
  });
  await db.query('UPDATE orders SET payment_id = $2 WHERE id = $1', [id, payment.id]);
  return id;
}

// Only asks for the refund. The order changes later, when refund.created arrives.
export async function requestRefund(db: pg.Pool, providerUrl: string, orderId: string): Promise<boolean> {
  const { rows } = await db.query<{ payment_id: string }>(
    `SELECT payment_id FROM orders WHERE id = $1 AND status = 'paid'`, [orderId]);
  if (!rows[0]?.payment_id) return false;
  await callProvider(`${providerUrl}/payments/${rows[0].payment_id}/refund`, {});
  log(`${orderId} refund requested`);
  return true;
}

async function callProvider(url: string, body: object): Promise<{ id: string }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`provider replied ${response.status}`);
  return (await response.json()) as { id: string };
}

export async function listOrders(db: pg.Pool): Promise<unknown[]> {
  // times_paid is counted from the ledger, so it shows what really happened
  const { rows } = await db.query(
    `SELECT o.id, o.amount_cents, o.currency, o.status, o.created_at,
       (SELECT count(*)::int FROM ledger l WHERE l.order_id = o.id AND l.kind = 'payment') AS times_paid,
       (SELECT coalesce(sum(times_received), 0)::int FROM inbox i WHERE i.order_id = o.id) AS webhooks_received,
       (SELECT string_agg(i.note, ', ') FROM inbox i WHERE i.order_id = o.id AND i.status <> 'processed') AS problem
     FROM orders o ORDER BY o.created_at DESC LIMIT 50`,
  );
  return rows;
}

export async function countTotals(db: pg.Pool): Promise<unknown> {
  const { rows } = await db.query(
    `SELECT
       (SELECT count(DISTINCT order_id)::int FROM ledger WHERE kind = 'payment') AS orders_paid,
       (SELECT count(*)::int FROM ledger WHERE kind = 'payment') AS times_paid,
       (SELECT coalesce(sum(times_received - 1), 0)::int FROM inbox) AS duplicates_ignored,
       (SELECT count(*)::int FROM rejected) AS rejected`,
  );
  return rows[0];
}
