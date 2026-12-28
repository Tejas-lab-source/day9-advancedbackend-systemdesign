import { readFileSync } from 'node:fs';
import type { PoolConfig } from 'pg';

export type Config = {
  port: number;
  db: PoolConfig;
  webhookUrl: string;
  webhookSecret: string;
  paymentDelayMs: number;
  retryBaseMs: number;
  retryCapMs: number;
  maxAttempts: number;
  deliveryTimeoutMs: number;
};

export function loadConfig(): Config {
  return {
    port: numberFrom('PORT', 4001),
    // host, user and database name come from the standard PGHOST, PGUSER, PGDATABASE variables
    db: { password: secretFrom('PGPASSWORD') },
    webhookUrl: process.env.WEBHOOK_URL ?? 'http://localhost:4003/webhooks/payments',
    webhookSecret: secretFrom('WEBHOOK_SECRET'),
    paymentDelayMs: numberFrom('PAYMENT_DELAY_MS', 2000),
    retryBaseMs: numberFrom('RETRY_BASE_MS', 2000),
    retryCapMs: numberFrom('RETRY_CAP_MS', 16000),
    maxAttempts: numberFrom('MAX_ATTEMPTS', 5),
    deliveryTimeoutMs: numberFrom('DELIVERY_TIMEOUT_MS', 3000),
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
