import type pg from 'pg';

export type PaymentEvent = {
  type: string;
  data: { payment_id: string; order_id: string; amount_cents: number; currency: string };
};

// Saves the event, or only counts it if we already have this id.
// One SQL statement, so two copies arriving at the same moment cannot both be "new".
export async function saveEvent(db: pg.Pool, eventId: string, event: PaymentEvent): Promise<{ isNew: boolean }> {
  const { rows } = await db.query<{ times_received: number }>(
    `INSERT INTO inbox (event_id, type, order_id, payload) VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_id) DO UPDATE SET times_received = inbox.times_received + 1
     RETURNING times_received`,
    [eventId, event.type, event.data.order_id, event],
  );
  return { isNew: rows[0].times_received === 1 };
}

export async function saveRejection(db: pg.Pool, reason: string): Promise<void> {
  await db.query('INSERT INTO rejected (reason) VALUES ($1)', [reason]);
}
