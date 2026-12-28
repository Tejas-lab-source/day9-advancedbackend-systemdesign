import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Config } from './config.ts';
import { openDatabase } from './db.ts';
import { log } from './log.ts';
import { countTotals, createOrder, listOrders, requestRefund } from './orders.ts';
import { startProcessor } from './processor.ts';
import { startReceiver } from './receiver.ts';

export async function startShop(config: Config) {
  const db = await openDatabase(config.db);
  const receiver = await startReceiver(db, config);
  const processor = startProcessor(db);
  const app = express();
  app.use(express.json());

  app.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok', webhooks: receiver.mode });
  });

  app.get('/orders', async (_req, res) => {
    res.json({ mode: receiver.mode, totals: await countTotals(db), orders: await listOrders(db) });
  });

  app.post('/orders', async (req, res) => {
    const outcome = req.body?.outcome === 'fail' ? 'fail' : 'succeed';
    res.status(201).json({ id: await createOrder(db, config.providerUrl, outcome) });
  });

  app.post('/orders/:id/refund', async (req, res) => {
    const asked = await requestRefund(db, config.providerUrl, req.params.id);
    res.status(asked ? 202 : 409).json(asked ? { status: 'requested' } : { error: 'only a paid order can be refunded' });
  });

  app.post('/demo/mode', async (req, res) => {
    const mode = req.body?.mode;
    if (mode !== 'normal' && mode !== 'slow' && mode !== 'down') {
      return void res.status(400).json({ error: 'mode must be normal, slow or down' });
    }
    await receiver.setMode(mode);
    res.json({ mode });
  });

  app.post('/demo/clear', async (_req, res) => {
    await db.query('TRUNCATE orders, inbox, ledger, rejected');
    log('DEMO: shop data cleared');
    res.json({ status: 'cleared' });
  });

  const server = app.listen(config.apiPort);
  await new Promise((resolve, reject) => server.once('listening', resolve).once('error', reject));
  const apiPort = (server.address() as AddressInfo).port;
  log(`shop is ready: API on port ${apiPort}, webhooks on port ${receiver.port}`);

  return {
    apiPort,
    webhookPort: receiver.port,
    db,
    async stop() {
      server.close();
      server.closeAllConnections();
      await receiver.close();
      await processor.stop();
      await db.end();
    },
  };
}
