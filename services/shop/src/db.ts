import pg from 'pg';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    id           text PRIMARY KEY,
    amount_cents integer NOT NULL,
    currency     text NOT NULL,
    status       text NOT NULL DEFAULT 'pending',  -- pending | paid | failed | refunded
    payment_id   text,
    created_at   timestamptz NOT NULL DEFAULT now()
  );

  -- Every verified event, saved before we reply 200.
  -- The primary key is what makes a duplicate harmless: one event id, one row.
  CREATE TABLE IF NOT EXISTS inbox (
    event_id       text PRIMARY KEY,
    type           text NOT NULL,
    order_id       text NOT NULL,
    payload        jsonb NOT NULL,
    status         text NOT NULL DEFAULT 'waiting',  -- waiting | processed | failed
    times_received integer NOT NULL DEFAULT 1,
    errors         integer NOT NULL DEFAULT 0,
    note           text,
    process_after  timestamptz NOT NULL DEFAULT now(),
    received_at    timestamptz NOT NULL DEFAULT now(),
    processed_at   timestamptz
  );
  CREATE INDEX IF NOT EXISTS inbox_waiting ON inbox (process_after) WHERE status = 'waiting';

  -- One row each time money is booked. There is NO unique rule here on purpose:
  -- if our code had a double-payment bug, this table would show two rows.
  CREATE TABLE IF NOT EXISTS ledger (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id     text NOT NULL,
    event_id     text NOT NULL,
    kind         text NOT NULL,  -- payment | refund
    amount_cents integer NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
  );

  -- Requests that failed the signature or timestamp check. We never act on them.
  CREATE TABLE IF NOT EXISTS rejected (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reason      text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now()
  );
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
