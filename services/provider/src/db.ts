import pg from 'pg';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS payments (
    id           text PRIMARY KEY,
    order_id     text NOT NULL UNIQUE,  -- asking twice for one order gives the same payment
    amount_cents integer NOT NULL,
    currency     text NOT NULL,
    outcome      text NOT NULL,         -- SIMULATED: decided when the payment is created
    status       text NOT NULL DEFAULT 'processing',
    process_at   timestamptz NOT NULL
  );

  -- What happened. "body" is the exact text we sign and send.
  CREATE TABLE IF NOT EXISTS events (
    id         text PRIMARY KEY,
    type       text NOT NULL,
    payment_id text NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
    order_id   text NOT NULL,
    body       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );

  -- One job: "bring this event to the merchant".
  -- status: pending -> sending -> delivered, or back to pending (retry), or dead.
  -- 'rejected' is only used for the simulated attack.
  CREATE TABLE IF NOT EXISTS deliveries (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    event_id        text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    kind            text NOT NULL DEFAULT 'normal',  -- normal | duplicate | tampered
    status          text NOT NULL DEFAULT 'pending',
    attempts_used   integer NOT NULL DEFAULT 0,      -- back to 0 after a manual replay
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    locked_until    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS deliveries_due ON deliveries (next_attempt_at)
    WHERE status IN ('pending', 'sending');

  -- History for the timeline: one row for each HTTP request.
  CREATE TABLE IF NOT EXISTS attempts (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    delivery_id   bigint NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
    started_at    timestamptz NOT NULL,
    duration_ms   integer NOT NULL,
    status_code   integer,              -- empty when there was no HTTP reply
    error         text,
    next_retry_at timestamptz
  );
  CREATE INDEX IF NOT EXISTS attempts_by_delivery ON attempts (delivery_id);
`;

export async function openDatabase(config: pg.PoolConfig): Promise<pg.Pool> {
  const db = new pg.Pool(config);
  db.on('error', () => {}); // a lost idle connection must not stop the service; the pool opens a new one
  await db.query(SCHEMA);
  return db;
}

// Runs the work in one transaction: everything is saved, or nothing is.
export async function inTransaction<T>(db: pg.Pool, work: (tx: pg.PoolClient) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    const result = await work(tx);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    tx.release();
  }
}
