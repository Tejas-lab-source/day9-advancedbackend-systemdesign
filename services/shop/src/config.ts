import { readFileSync } from 'node:fs';
import type { PoolConfig } from 'pg';

export type Config = {
  apiPort: number;
  webhookPort: number;
  db: PoolConfig;
  providerUrl: string;
  webhookSecret: string;
  slowReplyMs: number;
};

export function loadConfig(): Config {
  return {
    apiPort: numberFrom('API_PORT', 4002),
    webhookPort: numberFrom('WEBHOOK_PORT', 4003),
    // host, user and database name come from the standard PGHOST, PGUSER, PGDATABASE variables
    db: { password: secretFrom('PGPASSWORD') },
    providerUrl: process.env.PROVIDER_URL ?? 'http://localhost:4001',
    webhookSecret: secretFrom('WEBHOOK_SECRET'),
    slowReplyMs: numberFrom('SLOW_REPLY_MS', 5000),
  };
}

function numberFrom(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number`);
  return value;
}

// A secret comes from NAME, or from the file named in NAME_FILE (how the containers get it).
function secretFrom(name: string): string {
  const file = process.env[`${name}_FILE`];
  const value = process.env[name] ?? (file ? readFileSync(file, 'utf8').trim() : '');
  if (!value) throw new Error(`Missing secret: set ${name} or ${name}_FILE`);
  return value;
}
