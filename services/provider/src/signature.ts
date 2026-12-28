import { createHmac } from 'node:crypto';

// Signs "id.timestamp.body", as the Standard Webhooks specification describes.
// The id and the time are inside the signed text, so nobody can change them either.
export function signWebhook(secret: string, id: string, timestamp: number, body: string): string {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const mac = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return `v1,${mac}`;
}

export function signedHeaders(secret: string, eventId: string, body: string): Record<string, string> {
  // Each attempt gets a fresh timestamp, so an honest retry never looks "too old"
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    'content-type': 'application/json',
    'webhook-id': eventId,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': signWebhook(secret, eventId, timestamp, body),
  };
}
