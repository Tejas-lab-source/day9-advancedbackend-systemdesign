import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signWebhook } from '../src/signature.ts';

test('matches the public example of the Standard Webhooks specification', () => {
  // This secret is a published documentation example. It protects nothing.
  const signature = signWebhook(
    'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'msg_p5jXN8AQM9LWM0D4loKWxJek', 1614265330, '{"test": 2432232314}');
  assert.equal(signature, 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
});
