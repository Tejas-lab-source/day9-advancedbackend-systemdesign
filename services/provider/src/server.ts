import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Config } from './config.ts';
import { openDatabase } from './db.ts';
import { listDeliveries, replayDelivery } from './deliveries.ts';
import { clearData, sendDuplicates, sendTampered } from './demo.ts';
import { log } from './log.ts';
import { createPayment, refundPayment } from './payments.ts';
import { startWorker } from './worker.ts';

export async function startProvider(config: Config) {
  const db = await openDatabase(config.db);
  const app = express();
  app.use(express.json());

  app.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok' });
  });

  // --- API for the shop ---
  app.post('/payments', async (req, res) => {
    const { order_id: orderId, amount_cents: amountCents, currency, outcome } = req.body ?? {};
    const valid = typeof orderId === 'string' && Number.isInteger(amountCents) && amountCents > 0
      && typeof currency === 'string' && ['succeed', 'fail'].includes(outcome);
    if (!valid) return void res.status(400).json({ error: 'order_id, amount_cents, currency and outcome are needed' });
    // 202 = accepted, not finished. The result comes later, by webhook.
    res.status(202).json(await createPayment(db, { orderId, amountCents, currency, outcome }, config.paymentDelayMs));
  });

  app.post('/payments/:id/refund', async (req, res) => {
    const refunded = await refundPayment(db, req.params.id);
    if (!refunded) return void res.status(409).json({ error: 'only a succeeded payment can be refunded' });
    res.status(202).json({ status: 'refunded' });
  });

  // --- API for the dashboard ---
  app.get('/deliveries', async (_req, res) => {
    // "now" lets the page count down with the server clock, not the browser clock
    res.json({ now: new Date(), maxAttempts: config.maxAttempts, deliveries: await listDeliveries(db) });
  });

  app.post('/deliveries/:id/replay', async (req, res) => {
    const replayed = /^\d+$/.test(req.params.id) && (await replayDelivery(db, req.params.id));
    res.status(replayed ? 202 : 409).json(replayed ? { status: 'queued' } : { error: 'not in the dead letter list' });
  });

  app.post('/demo/duplicate', async (_req, res) => {
    const eventId = await sendDuplicates(db);
    res.status(eventId ? 202 : 409).json(eventId ? { eventId } : { error: 'Create a successful payment first' });
  });

  app.post('/demo/tampered', async (_req, res) => {
    const result = await sendTampered(db, config);
    res.status(result ? 200 : 409).json(result ?? { error: 'Create a failing payment first' });
  });

  app.post('/demo/clear', async (_req, res) => {
    await clearData(db);
    res.json({ status: 'cleared' });
  });

  const server = app.listen(config.port);
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const port = (server.address() as AddressInfo).port;
  const worker = startWorker(db, config);
  log(`fake payment provider is ready on port ${port} (SIMULATED: no real money)`);

  return {
    port,
    db,
    async stop() {
      server.close();
      server.closeAllConnections();
      await worker.stop();
      await db.end();
    },
  };
}
