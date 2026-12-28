// SIMULATED trouble for the video. The trouble is staged, but the requests are real HTTP
// requests, and the shop answers them with its normal code.
import type pg from 'pg';
import type { Config } from './config.ts';
import { recordAttempt, sendWebhook } from './deliveries.ts';
import { log } from './log.ts';
import { signedHeaders } from './signature.ts';

type StoredEvent = { id: string; type: string; body: string };

// Sends the last payment.succeeded event again: 3 correctly signed copies at the same moment.
export async function sendDuplicates(db: pg.Pool): Promise<string | null> {
  const event = await lastEvent(db, 'payment.succeeded');
  if (!event) return null;
  await db.query(`INSERT INTO deliveries (event_id, kind) SELECT $1, 'duplicate' FROM generate_series(1, 3)`, [event.id]);
  log(`DEMO: ${event.id} will be sent 3 more times`);
  return event.id;
}

// An attacker takes a real message about a FAILED payment and changes it to "succeeded".
// They also change the event id, so it looks like a new event and not like a duplicate.
// They do not know the secret, so they can only reuse the old signature.
export async function sendTampered(db: pg.Pool, config: Config): Promise<{ shopReplied: number | null } | null> {
  const event = await lastEvent(db, 'payment.failed');
  if (!event) return null;
  const headers = signedHeaders(config.webhookSecret, event.id, event.body); // the honest signature
  headers['webhook-id'] = `${event.id}_changed`;
  const changedBody = event.body.replace('payment.failed', 'payment.succeeded');
  log(`DEMO: simulated attacker changes ${event.id} from payment.failed to payment.succeeded`);

  // Sent directly, not by the worker: an attacker does not use our retry queue
  const result = await sendWebhook(config, headers, changedBody);
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO deliveries (event_id, kind, status) VALUES ($1, 'tampered', $2) RETURNING id`,
    [event.id, result.statusCode === 200 ? 'delivered' : 'rejected'],
  );
  await recordAttempt(db, rows[0].id, result, null);
  log(`DEMO: tampered ${event.id} -> ${result.statusCode ?? result.error}`);
  return { shopReplied: result.statusCode };
}

export async function clearData(db: pg.Pool): Promise<void> {
  await db.query('TRUNCATE payments, events, deliveries, attempts');
  log('DEMO: provider data cleared');
}

async function lastEvent(db: pg.Pool, type: string): Promise<StoredEvent | undefined> {
  const { rows } = await db.query<StoredEvent>(
    'SELECT id, type, body FROM events WHERE type = $1 ORDER BY created_at DESC LIMIT 1',
    [type],
  );
  return rows[0];
}
