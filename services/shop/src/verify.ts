import { createHmac, timingSafeEqual } from 'node:crypto';

export type VerifyResult = { ok: true; eventId: string } | { ok: false; reason: string };

const TOLERANCE_SECONDS = 5 * 60;

// Checks who sent the message (signature) and when (timestamp).
// rawBody must be the exact bytes from the network. JSON.parse + JSON.stringify can change
// spaces or number formats, and then an honest signature would not match any more.
export function verifyWebhook(
  secret: string,
  headers: Record<string, string | string[] | undefined>,
  rawBody: Buffer,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): VerifyResult {
  const id = headers['webhook-id'];
  const timestamp = headers['webhook-timestamp'];
  const signatures = headers['webhook-signature'];
  if (typeof id !== 'string' || typeof timestamp !== 'string' || typeof signatures !== 'string') {
    return { ok: false, reason: 'missing webhook headers' };
  }

  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(rawBody).digest();

  // The header can hold several signatures, so the secret can be changed without downtime
  const matches = signatures.split(' ').some((entry) => {
    const [version, value = ''] = entry.split(',');
    const received = Buffer.from(value, 'base64');
    // timingSafeEqual always takes the same time, so an attacker cannot guess the
    // signature byte by byte from tiny time differences. It needs equal lengths.
    return version === 'v1' && received.length === expected.length && timingSafeEqual(received, expected);
  });
  if (!matches) return { ok: false, reason: 'signature does not match the body' };

  // A copied old request still has a correct signature. The time limit stops it (replay attack).
  const age = Math.abs(nowSeconds - Number(timestamp));
  if (!(age <= TOLERANCE_SECONDS)) return { ok: false, reason: 'timestamp is too old or in the future' };

  return { ok: true, eventId: id };
}
