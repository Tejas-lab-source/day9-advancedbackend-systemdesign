import assert from 'node:assert/strict';
import { test } from 'node:test';
import { retryDelayMs } from '../src/backoff.ts';

const longest = () => 1;
const shortest = () => 0;

test('the wait doubles after each failure', () => {
  assert.deepEqual([1, 2, 3, 4].map((n) => retryDelayMs(n, 2000, 16000, longest)), [2000, 4000, 8000, 16000]);
});

test('the wait never goes over the cap', () => {
  assert.equal(retryDelayMs(50, 2000, 16000, longest), 16000);
});

test('jitter keeps the wait between half and full', () => {
  assert.equal(retryDelayMs(3, 2000, 16000, shortest), 4000);
  const waits = Array.from({ length: 200 }, () => retryDelayMs(3, 2000, 16000));
  assert.ok(waits.every((wait) => wait >= 4000 && wait <= 8000));
  assert.ok(new Set(waits).size > 1, 'waits must not all be the same');
});
