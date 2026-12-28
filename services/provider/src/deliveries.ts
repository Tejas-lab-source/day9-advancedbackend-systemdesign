import type pg from 'pg';
import { retryDelayMs } from './backoff.ts';
import type { Config } from './config.ts';
import { inTransaction } from './db.ts';
import { log } from './log.ts';
import { signedHeaders } from './signature.ts';

export type Delivery = { id: string; event_id: string; type: string; body: string; attempts_used: number };
export type SendResult = { startedAt: Date; durationMs: number; statusCode: number | null; error: string | null };

// Takes jobs that are due. SKIP LOCKED lets several workers share the table without
// taking the same job. If a worker crashes, its lock expires and another one takes the job.
export async function claimDueDeliveries(db: pg.Pool, limit: number, timeoutMs: number): Promise<Delivery[]> {
  const { rows } = await db.query<Delivery>(
    `UPDATE deliveries d SET status = 'sending', locked_until = now() + $2 * interval '1 millisecond'
     FROM events e
     WHERE e.id = d.event_id AND d.id IN (
       SELECT id FROM deliveries
       WHERE (status = 'pending' AND next_attempt_at <= now()) OR (status = 'sending' AND locked_until < now())
       ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING d.id, d.event_id, d.attempts_used, e.type, e.body`,
    [limit, timeoutMs + 10_000],
  );
  return rows;
}

export async function deliver(db: pg.Pool, config: Config, delivery: Delivery): Promise<void> {
  const headers = signedHeaders(config.webhookSecret, delivery.event_id, delivery.body);
  const result = await sendWebhook(config, headers, delivery.body);
  const attempt = delivery.attempts_used + 1;

  const delivered = result.statusCode !== null && result.statusCode >= 200 && result.statusCode < 300;
  const dead = !delivered && attempt >= config.maxAttempts;
  const waitMs = delivered || dead ? null : retryDelayMs(attempt, config.retryBaseMs, config.retryCapMs);
  const status = delivered ? 'delivered' : dead ? 'dead' : 'pending';

  await inTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ next_attempt_at: Date }>(
      `UPDATE deliveries SET status = $2, attempts_used = $3, locked_until = NULL,
         next_attempt_at = now() + coalesce($4::int, 0) * interval '1 millisecond'
       WHERE id = $1 RETURNING next_attempt_at`,
      [delivery.id, status, attempt, waitMs],
    );
    if (!rows[0]) return; // "Clear demo data" was clicked while we were sending
    await recordAttempt(tx, delivery.id, result, waitMs === null ? null : rows[0].next_attempt_at);
  });

  const outcome = delivered
    ? 'delivered'
    : dead
      ? 'moved to DEAD LETTER list'
      : `retry in ${((waitMs ?? 0) / 1000).toFixed(1)} s`;
  log(`${delivery.event_id} ${delivery.type} attempt ${attempt}/${config.maxAttempts} -> ${result.statusCode ?? result.error} (${result.durationMs} ms), ${outcome}`);
}

// One HTTP request. Never throws: "no reply" is a normal result for a webhook sender.
export async function sendWebhook(config: Config, headers: Record<string, string>, body: string): Promise<SendResult> {
  const startedAt = new Date();
  let statusCode: number | null = null;
  let error: string | null = null;
  try {
    const response = await fetch(config.webhookUrl, {
      method: 'POST',
      headers,
      body,
      redirect: 'manual', // a redirect is not a confirmation
      signal: AbortSignal.timeout(config.deliveryTimeoutMs),
    });
    statusCode = response.status;
    await response.body?.cancel(); // only the status code matters
  } catch (cause) {
    error = describeError(cause);
  }
  return { startedAt, durationMs: Date.now() - startedAt.getTime(), statusCode, error };
}

function describeError(cause: unknown): string {
  if (!(cause instanceof Error)) return 'network error';
  if (cause.name === 'TimeoutError') return 'timeout, no reply';
  const code = (cause.cause as { code?: string } | undefined)?.code;
  return code === 'ECONNREFUSED' ? 'connection refused' : `network error${code ? ` (${code})` : ''}`;
}

export async function recordAttempt(
  db: pg.Pool | pg.PoolClient, deliveryId: string, result: SendResult, nextRetryAt: Date | null,
): Promise<void> {
  await db.query(
    `INSERT INTO attempts (delivery_id, started_at, duration_ms, status_code, error, next_retry_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [deliveryId, result.startedAt, result.durationMs, result.statusCode, result.error, nextRetryAt],
  );
}

// Manual replay: a dead delivery goes back to the queue with a new set of attempts.
export async function replayDelivery(db: pg.Pool, id: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE deliveries SET status = 'pending', attempts_used = 0, next_attempt_at = now()
     WHERE id = $1 AND status = 'dead'`,
    [id],
  );
  if (rowCount) log(`delivery ${id} replayed by hand, back in the queue`);
  return rowCount === 1;
}

// The newest 50 plus all dead ones, each with its attempts. This is the data behind the timeline.
export async function listDeliveries(db: pg.Pool): Promise<unknown[]> {
  const { rows } = await db.query(
    `SELECT d.id, d.event_id, e.type, e.order_id, d.kind, d.status, d.next_attempt_at, d.created_at,
       coalesce((SELECT json_agg(a ORDER BY a.id) FROM attempts a WHERE a.delivery_id = d.id), '[]') AS attempts
     FROM deliveries d JOIN events e ON e.id = d.event_id
     WHERE d.status = 'dead' OR d.id IN (SELECT id FROM deliveries ORDER BY id DESC LIMIT 50)
     ORDER BY d.id DESC`,
  );
  return rows;
}
