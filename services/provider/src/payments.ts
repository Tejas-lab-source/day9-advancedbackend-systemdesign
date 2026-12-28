import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { inTransaction } from './db.ts';
import { log } from './log.ts';

export type Outcome = 'succeed' | 'fail';
type Payment = { id: string; order_id: string; amount_cents: number; currency: string; outcome: Outcome; status: string };

export async function createPayment(
  db: pg.Pool,
  input: { orderId: string; amountCents: number; currency: string; outcome: Outcome },
  delayMs: number,
): Promise<{ id: string; status: string }> {
  // If the shop asks again for the same order, it gets the payment that already exists
  const { rows } = await db.query<Payment>(
    `INSERT INTO payments (id, order_id, amount_cents, currency, outcome, process_at)
     VALUES ($1, $2, $3, $4, $5, now() + $6 * interval '1 millisecond')
     ON CONFLICT (order_id) DO UPDATE SET order_id = EXCLUDED.order_id
     RETURNING *`,
    [newId('pay'), input.orderId, input.amountCents, input.currency, input.outcome, delayMs],
  );
  log(`payment ${rows[0].id} for ${input.orderId} accepted, result in about ${delayMs} ms`);
  return { id: rows[0].id, status: rows[0].status };
}

// The "bank" answer. A date in the database, not a setTimeout: a restart loses nothing.
export async function finishDuePayments(db: pg.Pool): Promise<void> {
  await inTransaction(db, async (tx) => {
    const { rows } = await tx.query<Payment>(
      `UPDATE payments SET status = CASE outcome WHEN 'succeed' THEN 'succeeded' ELSE 'failed' END
       WHERE id IN (SELECT id FROM payments WHERE status = 'processing' AND process_at <= now()
                    LIMIT 20 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
    );
    for (const payment of rows) await addEvent(tx, `payment.${payment.status}`, payment);
  });
}

export async function refundPayment(db: pg.Pool, paymentId: string): Promise<boolean> {
  return inTransaction(db, async (tx) => {
    // The WHERE makes a second click on "refund" do nothing
    const { rows } = await tx.query<Payment>(
      `UPDATE payments SET status = 'refunded' WHERE id = $1 AND status = 'succeeded' RETURNING *`,
      [paymentId],
    );
    if (!rows[0]) return false;
    await addEvent(tx, 'refund.created', rows[0]);
    return true;
  });
}

// Saved in the same transaction as the payment change ("transactional outbox").
// So we can never have a paid payment without its event, or an event without its payment.
async function addEvent(tx: pg.PoolClient, type: string, payment: Payment): Promise<void> {
  const id = newId('evt');
  const body = JSON.stringify({
    type,
    timestamp: new Date().toISOString(),
    data: {
      payment_id: payment.id,
      order_id: payment.order_id,
      amount_cents: payment.amount_cents,
      currency: payment.currency,
      simulated: true,
    },
  });
  await tx.query('INSERT INTO events (id, type, payment_id, order_id, body) VALUES ($1, $2, $3, $4, $5)', [
    id, type, payment.id, payment.order_id, body,
  ]);
  await tx.query('INSERT INTO deliveries (event_id) VALUES ($1)', [id]);
  log(`event ${id} ${type} for ${payment.order_id} saved, ready to send`);
}

function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
}
