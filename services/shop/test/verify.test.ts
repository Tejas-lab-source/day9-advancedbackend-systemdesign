import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { verifyWebhook } from '../src/verify.ts';

const key = randomBytes(32);
const secret = `whsec_${key.toString('base64')}`;
const now = 1_800_000_000;
const body = '{"type":"payment.succeeded", "amount": 10.50}';

function sign(text: string, signingKey = key): string {
  return `v1,${createHmac('sha256', signingKey).update(text).digest('base64')}`;
}

function headers(changes: Record<string, string> = {}) {
  return {
    'webhook-id': 'evt_1',
    'webhook-timestamp': String(now),
    'webhook-signature': sign(`evt_1.${now}.${body}`),
    ...changes,
  };
}

const verify = (h: Record<string, string>, raw = body) => verifyWebhook(secret, h, Buffer.from(raw), now);

test('accepts an honest webhook', () => {
  assert.deepEqual(verify(headers()), { ok: true, eventId: 'evt_1' });
});

test('rejects a changed body', () => {
  assert.equal(verify(headers(), body.replace('10.50', '99.50')).ok, false);
});

test('rejects the same JSON written differently: only the raw bytes count', () => {
  const parsedAndWrittenAgain = JSON.stringify(JSON.parse(body));
  assert.notEqual(parsedAndWrittenAgain, body);
  assert.equal(verify(headers(), parsedAndWrittenAgain).ok, false);
});

test('rejects a changed event id or timestamp', () => {
  assert.equal(verify(headers({ 'webhook-id': 'evt_2' })).ok, false);
  assert.equal(verify(headers({ 'webhook-timestamp': String(now + 1) })).ok, false);
});

test('rejects a signature made with another secret', () => {
  const wrong = sign(`evt_1.${now}.${body}`, randomBytes(32));
  assert.equal(verify(headers({ 'webhook-signature': wrong })).ok, false);
});

test('rejects an old request with a correct signature (replay attack)', () => {
  for (const time of [now - 301, now + 301]) {
    const old = headers({ 'webhook-timestamp': String(time), 'webhook-signature': sign(`evt_1.${time}.${body}`) });
    assert.deepEqual(verify(old), { ok: false, reason: 'timestamp is too old or in the future' });
  }
});

test('rejects a timestamp that is not a number, even with a correct signature', () => {
  assert.equal(verify(headers({ 'webhook-timestamp': 'soon', 'webhook-signature': sign(`evt_1.soon.${body}`) })).ok, false);
});

test('rejects missing headers and broken signatures without crashing', () => {
  assert.equal(verify({}).ok, false);
  for (const broken of ['', 'v1', 'v1,', 'v1,abc', 'v2,abc']) {
    assert.equal(verify(headers({ 'webhook-signature': broken })).ok, false);
  }
});

test('accepts one correct signature in a list (while the secret is being changed)', () => {
  const both = `${sign('something else')} ${headers()['webhook-signature']}`;
  assert.equal(verify(headers({ 'webhook-signature': both })).ok, true);
});
