// The failure demo as one command. It uses the running services, like the buttons on the page.
// It checks each result, and ends with an error code if something is wrong (CI uses this too).
const SHOP = process.env.SHOP_API ?? 'http://localhost:3009/api/shop';
const PROVIDER = process.env.PROVIDER_API ?? 'http://localhost:3009/api/provider';

type Order = { id: string; status: string; times_paid: number; webhooks_received: number };
type Attempt = { status_code: number | null; error: string | null; duration_ms: number };
type Delivery = { order_id: string; kind: string; status: string; attempts: Attempt[] };

let problems = 0;

title('1. Shop is DOWN');
await setMode('down');
const downOrder = await createOrder('succeed');
await waitFor('2 failed attempts', async () => (await deliveryOf(downOrder)).attempts.length >= 2);
await setMode('normal');
await waitFor('delivery', async () => (await deliveryOf(downOrder)).status === 'delivered');
await showAttempts(downOrder);
await checkOrder(downOrder, 'paid', 1);

title('2. Shop is SLOW');
await setMode('slow');
const slowOrder = await createOrder('succeed');
await waitFor('a timeout', async () => (await deliveryOf(slowOrder)).attempts.length >= 1);
await setMode('normal');
await waitFor('delivery', async () => (await deliveryOf(slowOrder)).status === 'delivered');
await showAttempts(slowOrder);
await checkOrder(slowOrder, 'paid', 1);

title('3. DUPLICATE event, 3 more copies at the same moment');
await post(`${PROVIDER}/demo/duplicate`);
const before = (await orderOf(slowOrder)).webhooks_received;
await waitFor('the copies', async () =>
  (await deliveries()).filter((d) => d.order_id === slowOrder && d.kind === 'duplicate' && d.status === 'delivered').length >= 3);
console.log(`   webhooks received for this order: ${before} -> ${(await orderOf(slowOrder)).webhooks_received}`);
await checkOrder(slowOrder, 'paid', 1);

title('4. TAMPERED event: "failed" changed to "succeeded"');
const failedOrder = await createOrder('fail');
await waitFor('the failed payment', async () => (await orderOf(failedOrder)).status === 'failed');
const { shopReplied } = (await post(`${PROVIDER}/demo/tampered`)) as { shopReplied: number };
check(`the shop replied ${shopReplied}, expected 401`, shopReplied === 401);
await checkOrder(failedOrder, 'failed', 0);

console.log(problems === 0 ? '\nAll checks passed.' : `\n${problems} check(s) FAILED.`);
process.exit(problems === 0 ? 0 : 1);

// --- helpers ---

function title(text: string): void {
  console.log(`\n${text}`);
}

function check(text: string, ok: boolean): void {
  console.log(`   ${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) problems++;
}

async function checkOrder(id: string, status: string, timesPaid: number): Promise<void> {
  await pause(1000); // time for a wrong second booking, if there was a bug
  const order = await orderOf(id);
  check(`${id} is "${order.status}", marked paid ${order.times_paid} time(s)`,
    order.status === status && order.times_paid === timesPaid);
}

async function showAttempts(id: string): Promise<void> {
  (await deliveryOf(id)).attempts.forEach((attempt, index) =>
    console.log(`   attempt ${index + 1}: ${attempt.status_code ?? attempt.error} (${attempt.duration_ms} ms)`));
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(what: string, ready: () => Promise<boolean>): Promise<void> {
  const end = Date.now() + 60_000;
  while (!(await ready())) {
    if (Date.now() > end) throw new Error(`Waited 60 seconds for: ${what}`);
    await pause(200);
  }
}

async function post(url: string, body: object = {}): Promise<unknown> {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${url} replied ${response.status}: ${await response.text()}`);
  return response.json();
}

function setMode(mode: string): Promise<unknown> {
  return post(`${SHOP}/demo/mode`, { mode });
}

async function createOrder(outcome: string): Promise<string> {
  return ((await post(`${SHOP}/orders`, { outcome })) as { id: string }).id;
}

async function orderOf(id: string): Promise<Order> {
  const { orders } = (await (await fetch(`${SHOP}/orders`)).json()) as { orders: Order[] };
  return orders.find((order) => order.id === id)!;
}

async function deliveries(): Promise<Delivery[]> {
  return ((await (await fetch(`${PROVIDER}/deliveries`)).json()) as { deliveries: Delivery[] }).deliveries;
}

async function deliveryOf(orderId: string): Promise<Delivery> {
  const found = (await deliveries()).find((d) => d.order_id === orderId && d.kind === 'normal');
  return found ?? { order_id: orderId, kind: 'normal', status: 'none', attempts: [] };
}
