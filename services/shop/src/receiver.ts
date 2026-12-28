import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type pg from 'pg';
import type { Config } from './config.ts';
import { type PaymentEvent, saveEvent, saveRejection } from './inbox.ts';
import { log } from './log.ts';
import { verifyWebhook } from './verify.ts';

export type Mode = 'normal' | 'slow' | 'down';

// The public door for webhooks: verify, save, reply 200. The real work happens in processor.ts.
// It has its own port, so "shop is down" can really close it while the dashboard still works.
export async function startReceiver(db: pg.Pool, config: Config) {
  let mode: Mode = 'normal';
  let server: Server | null = null;
  let port = config.webhookPort;
  const app = express();

  // express.raw keeps the body as bytes. express.json here would break the signature check.
  app.post('/webhooks/payments', express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const check = verifyWebhook(config.webhookSecret, req.headers, rawBody);
    if (!check.ok) {
      log(`REJECTED with 401: ${check.reason}`);
      await saveRejection(db, check.reason);
      return void res.status(401).json({ error: check.reason });
    }

    const event = parseEvent(rawBody); // only now is it safe to read the content
    if (!event) return void res.status(400).json({ error: 'not a valid event' });

    // If this save fails, Express replies 500 and the provider sends the event again. Nothing is lost.
    const { isNew } = await saveEvent(db, check.eventId, event);
    log(`${check.eventId} ${event.type} ${isNew ? 'verified and saved' : 'DUPLICATE, already saved, ignored'}`);

    if (mode === 'slow') {
      log(`SIMULATED slow shop: reply waits ${config.slowReplyMs} ms`);
      await new Promise((resolve) => setTimeout(resolve, config.slowReplyMs));
    }
    // A duplicate also gets 200. An error would only make the provider send it again.
    res.status(200).json({ received: true });
  });

  async function open(): Promise<void> {
    if (server) return;
    server = createServer(app);
    server.listen(port);
    await new Promise((resolve, reject) => server!.once('listening', resolve).once('error', reject));
    port = (server.address() as AddressInfo).port; // keeps the same port when we open again
  }

  async function close(): Promise<void> {
    if (!server) return;
    const closed = new Promise((resolve) => server!.close(resolve));
    server.closeAllConnections();
    await closed;
    server = null;
  }

  await open();
  return {
    get port() { return port; },
    get mode() { return mode; },
    async setMode(next: Mode): Promise<void> {
      mode = next;
      // "down" is real: nothing listens on the port, so the provider gets "connection refused"
      await (next === 'down' ? close() : open());
      log(`DEMO: shop is now ${next.toUpperCase()}`);
    },
    close,
  };
}

function parseEvent(rawBody: Buffer): PaymentEvent | null {
  try {
    const event = JSON.parse(rawBody.toString('utf8'));
    return typeof event?.type === 'string' && typeof event.data?.order_id === 'string' ? event : null;
  } catch {
    return null;
  }
}
