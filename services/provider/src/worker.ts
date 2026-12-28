import type pg from 'pg';
import type { Config } from './config.ts';
import { claimDueDeliveries, deliver } from './deliveries.ts';
import { log } from './log.ts';
import { finishDuePayments } from './payments.ts';

const POLL_MS = 200;
const MAX_IN_FLIGHT = 20;

// Looks for work a few times per second. All state is in the database,
// so a restart (or a second worker) continues where this one stopped.
export function startWorker(db: pg.Pool, config: Config): { stop: () => Promise<void> } {
  const inFlight = new Set<Promise<void>>();
  let stopped = false;

  async function run(): Promise<void> {
    while (!stopped) {
      try {
        await finishDuePayments(db);
        const free = MAX_IN_FLIGHT - inFlight.size;
        const due = free > 0 ? await claimDueDeliveries(db, free, config.deliveryTimeoutMs) : [];
        for (const delivery of due) {
          // Not awaited: one slow shop must not block the other deliveries
          const job = deliver(db, config, delivery)
            .catch((error) => log(`could not save the result of delivery ${delivery.id}: ${error.message}`))
            .finally(() => inFlight.delete(job));
          inFlight.add(job);
        }
      } catch (error) {
        log(`worker problem, will try again: ${(error as Error).message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  const loop = run();
  return {
    async stop() {
      stopped = true;
      await loop;
      await Promise.all(inFlight);
    },
  };
}
