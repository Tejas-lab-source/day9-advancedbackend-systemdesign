import type pg from 'pg';
import { inTransaction } from './db.ts';
import type { PaymentEvent } from './inbox.ts';
import { log } from './log.ts';

const POLL_MS = 200;
const MAX_ERRORS = 5;

type InboxRow = { event_id: string; payload: PaymentEvent; errors: number; note: string | null };
type Result = { done: true; message: string } | { done: false; waitingFor: string };

// Background work: takes saved events one by one, after the provider already got its 200.
export function startProcessor(db: pg.Pool): { stop: () => Promise<void> } {
  let stopped = false;
  async function run(): Promise<void> {
    while (!stopped) {
      const didWork = await processNext(db).catch((error) => {
        log(`processor problem, will try again: ${error.message}`);
        return false;
      });
      if (!didWork) await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }
  const loop = run();
  return { async stop() { stopped = true; await loop; } };
}

// The order change and "this event is processed" are saved in ONE transaction.
// If we crash in the middle, both are undone, and the event is processed again later.
async function processNext(db: pg.Pool): Promise<boolean> {
  return inTransaction(db, async (tx) => {
    const { rows } = await tx.query<InboxRow>(
      `SELECT event_id, payload, errors, note FROM inbox
       WHERE status = 'waiting' AND process_after <= now()
       ORDER BY received_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    const row = rows[0];
    if (!row) return false;

    await tx.query('SAVEPOINT before_event');
    try {
      const result = await applyEvent(tx, row.event_id, row.payload);
      if (result.done) {
        await tx.query(`UPDATE inbox SET status = 'processed', processed_at = now(), note = $2 WHERE event_id = $1`,
          [row.event_id, result.message]);
        log(`${row.event_id} processed: ${result.message}`);
      } else {
        await tx.query(`UPDATE inbox SET process_after = now() + interval '1 second', note = $2 WHERE event_id = $1`,
          [row.event_id, result.waitingFor]);
        if (row.note !== result.waitingFor) log(`${row.event_id} came too early: ${result.waitingFor}`);
      }
    } catch (error) {
      // Undo the half-done work, but remember the failure. A broken event must not block the others.
      const message = (error as Error).message;
      await tx.query('ROLLBACK TO SAVEPOINT before_event');
      await tx.query(
        `UPDATE inbox SET errors = errors + 1, note = $2, process_after = now() + interval '2 seconds',
           status = CASE WHEN errors + 1 >= $3 THEN 'failed' ELSE 'waiting' END
         WHERE event_id = $1`,
        [row.event_id, message, MAX_ERRORS],
      );
      log(`${row.event_id} processing error ${row.errors + 1}/${MAX_ERRORS}: ${message}`);
    }
    return true;
  });
}

async function applyEvent(tx: pg.PoolClient, eventId: string, event: PaymentEvent): Promise<Result> {
  const { order_id: orderId, amount_cents: amount, currency } = event.data;
  const { rows } = await tx.query<{ status: string; amount_cents: number; currency: string }>(
    'SELECT status, amount_cents, currency FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
  const order = rows[0];
  if (!order) throw new Error(`order ${orderId} does not exist`);

  const setStatus = (status: string) => tx.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, status]);
  const book = (kind: string) => tx.query(
    'INSERT INTO ledger (order_id, event_id, kind, amount_cents) VALUES ($1, $2, $3, $4)', [orderId, eventId, kind, amount]);

  switch (event.type) {
    case 'payment.succeeded':
      // A second safety net after the inbox: only an unpaid order can become paid.
      // "failed" is allowed too, because a customer can try to pay again.
      if (order.status !== 'pending' && order.status !== 'failed') {
        return { done: true, message: `${orderId} is already ${order.status}, nothing to do` };
      }
      if (order.amount_cents !== amount || order.currency !== currency) {
        throw new Error(`${orderId} expected ${order.amount_cents} ${order.currency}, event says ${amount} ${currency}`);
      }
      await setStatus('paid');
      await book('payment');
      return { done: true, message: `${orderId} marked PAID` };

    case 'payment.failed':
      if (order.status !== 'pending') return { done: true, message: `${orderId} is already ${order.status}, nothing to do` };
      await setStatus('failed');
      return { done: true, message: `${orderId} marked FAILED` };

    case 'refund.created':
      // Webhooks can arrive in the wrong order. Do not guess: wait for the payment event.
      if (order.status === 'pending' || order.status === 'failed') {
        return { done: false, waitingFor: `waiting for payment.succeeded of ${orderId}` };
      }
      if (order.status === 'refunded') return { done: true, message: `${orderId} is already refunded, nothing to do` };
      await setStatus('refunded');
      await book('refund');
      return { done: true, message: `${orderId} marked REFUNDED` };

    default:
      return { done: true, message: `unknown type ${event.type}, ignored` };
  }
}
