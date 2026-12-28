🚀 Day 09/21 (Advanced Backend & System Design) — Webhooks → Payment Processor

Problem:
You pay online, but the shop's server is down at that moment. How does the shop find out that you paid?

Payment done
   ↓
Provider → calls shop → ✖ no reply
   ↓ wait, try again
Provider → calls shop → ✔ 200 OK
   ↓
Order paid (exactly once)

The concept:
1. Push, not polling. The provider calls my server when something happens. I don't keep asking.
2. No confirmation? It tries again. Each wait gets longer, with a random part.
3. So duplicates are normal. The shop saves each event ID once and ignores the copies.
4. Trust nobody. The shop checks an HMAC signature on the raw body, and the timestamp.
5. Save first, reply 200 fast, do the work later.

Definitions:
• Webhook: an HTTP request from another system when an event happens
• At-least-once delivery: the message can arrive more than once
• Idempotent: doing it twice gives the same result as doing it once
• Dead letter: an event that failed every try and waits for a person

The Project:
A simulated payment provider and a shop, as two services (Node.js, TypeScript, PostgreSQL, React, Docker). I can switch the shop off, make it slow, send duplicates, or change an event on the way. The order is still paid once, and the changed event gets 401.

Real logs from my demo run:
[WEBHOOKS] 20:40:11.968 PROVIDER evt_e02d56e8a5294bba payment.succeeded attempt 1/5 -> connection refused (60 ms), retry in 1.4 s
[WEBHOOKS] 20:40:17.307 PROVIDER evt_e02d56e8a5294bba payment.succeeded attempt 3/5 -> 200 (23 ms), delivered
[WEBHOOKS] 20:40:25.056 SHOP     evt_93240b1f20904df3 payment.succeeded DUPLICATE, already saved, ignored
[WEBHOOKS] 20:40:29.666 SHOP     REJECTED with 401: signature does not match the body

What I learned: don't try to stop duplicates. Make them harmless.

💼 Open to Backend & Distributed Systems opportunities

Code -> https://github.com/Tejas-lab-source/day9-advancedbackend-systemdesign

#Backend #SystemDesign #Webhooks #NodeJS #DistributedSystems #TypeScript
