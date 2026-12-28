# Webhooks, from zero

## 1. The problem

You order food at a busy counter. The food is not ready yet. You have two choices:

- Walk to the counter every minute and ask: "Is it ready?" Most of the time the answer is no.
- Leave your phone number. They call you when it is ready.

A payment is the same. The shop asks a payment provider to take money. The bank may need seconds, or minutes. The shop must know the result, but it does not know *when* the result will come.

Asking again and again is called **polling**. It wastes requests, and you still learn the news late. Being called is called **push**. A webhook is push between two servers.

## 2. The simple idea

1. A **webhook** is an HTTP request that another system sends to *your* server when something happens.
2. You reply with a 2xx status code (like 200). That means: "I have it."
3. If you do not confirm, the sender tries again later.
4. So the same message can come twice, late, or in the wrong order. Your code must be ready for that.

## 3. How it works, step by step

An **event** is a message about something that happened, for example `payment.succeeded`. Each event has its own id.

```mermaid
sequenceDiagram
    participant S as Shop
    participant P as Provider
    S->>P: Create payment for order_1
    P-->>S: 202 Accepted (not finished yet)
    Note over P: Payment finishes.<br/>Save payment + event together
    P->>S: Webhook evt_1, signed (try 1)
    Note over S: Shop is down
    Note over P: No reply. Wait about 2 s
    P->>S: Webhook evt_1, signed again (try 2)
    Note over S: 1. Check signature and time<br/>2. Save evt_1
    S-->>P: 200 OK
    Note over S: 3. Background: mark order_1 paid
    P->>S: Webhook evt_1 (a duplicate)
    Note over S: evt_1 is already saved. Ignore it
    S-->>P: 200 OK
```

1. The shop creates a payment. The provider answers **202**, which means "accepted, not finished".
2. The payment finishes. The provider saves the result and the event in its database.
3. A **worker** (a loop that runs in the background) sends the event to the shop.
4. The shop checks that the message is real and fresh.
5. The shop saves the event and replies 200 quickly.
6. Another loop in the shop does the real work: it marks the order as paid.

## 4. How our code does it

### Save the event together with the payment

File: `services/provider/src/payments.ts`

The payment change, the event and the delivery job are saved in one **transaction**. A transaction means: everything is saved, or nothing is. So there is never a finished payment without its event. This pattern is called a **transactional outbox**.

### Sign the message

Anyone on the internet can send a request to your webhook address. How do you know it is from the provider?

Both sides know one **secret**. The provider uses it to calculate an **HMAC**: a short code made from the secret and the message. If one letter of the message changes, the code is completely different. Without the secret, nobody can calculate it.

File: `services/provider/src/signature.ts`

```ts
const mac = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
```

We sign the event id, the time and the body together. Our format follows the open [Standard Webhooks](https://www.standardwebhooks.com/) specification.

HMAC does not hide the message. It only proves who made it, and that it was not changed. **HTTPS** is what hides it on the way.

### Verify on the raw body

The **raw body** is the exact bytes that came from the network. The shop must check these bytes, before it reads the JSON.

Why? If you parse JSON and write it again, a space can disappear, or `10.50` can become `10.5`. The meaning is the same, but the bytes are not. Then the signature of an honest message fails.

File: `services/shop/src/receiver.ts`

```ts
app.post('/webhooks/payments', express.raw({ type: '*/*', limit: '100kb' }), async (req, res) => {
```

File: `services/shop/src/verify.ts`

```ts
return version === 'v1' && received.length === expected.length && timingSafeEqual(received, expected);
```

`timingSafeEqual` is a **constant-time comparison**. A normal comparison can stop at the first wrong byte. So a better guess can take a tiny bit longer, and an attacker could learn from that. This one always checks all bytes.

### Check the time

A **replay attack** is when someone copies a real request and sends it again later. The signature is still correct, because nothing changed.

```ts
const age = Math.abs(nowSeconds - Number(timestamp));
if (!(age <= TOLERANCE_SECONDS)) return { ok: false, reason: 'timestamp is too old or in the future' };
```

We accept 5 minutes. The attacker cannot change the timestamp, because it is inside the signed text. A copy that comes *within* 5 minutes passes this check, but it has the same event id. So it is only a duplicate, and we ignore it.

An honest retry is never too old: the provider signs each try with a new timestamp.

### Save once

**Idempotent** means: doing it twice gives the same result as doing it once. A lift button is idempotent. You can press it five times, and the lift comes once.

File: `services/shop/src/inbox.ts`

```sql
INSERT INTO inbox (event_id, type, order_id, payload) VALUES ($1, $2, $3, $4)
ON CONFLICT (event_id) DO UPDATE SET times_received = inbox.times_received + 1
```

`event_id` is the **primary key**: the database allows it only once. Two copies at the same moment cannot both create a row. "First SELECT, then INSERT" is not safe, because both copies can do the SELECT before one of them does the INSERT.

### Ack fast, process later

**Ack** is short for acknowledge: "I have it." The receiver only verifies, saves and replies. File `services/shop/src/processor.ts` does the work later.

If you send emails and update five systems before you reply, the provider may stop waiting and send the event again. But never reply 200 *before* you save. If you crash after that, the event is lost, and the provider will not send it again.

The processor changes the order and marks the event as processed in one transaction. It also has a second safety net: only an unpaid order can become paid.

### Retry with backoff and jitter

File: `services/provider/src/backoff.ts`

```ts
const full = Math.min(capMs, baseMs * 2 ** (failedAttempts - 1));
return Math.round(full / 2 + random() * (full / 2));
```

**Exponential backoff** means the wait doubles after each failure. It gives a broken shop time to recover. **Jitter** means a random part. Without it, all events that failed together would return together, and could knock the shop down again.

| After failed attempt | Wait in demo mode |
|---|---|
| 1 | 1 to 2 s |
| 2 | 2 to 4 s |
| 3 | 4 to 8 s |
| 4 | 8 to 16 s |
| 5 | no more tries: dead letter |

The worker looks for due jobs about 5 times per second, so the real wait can be a little longer.

## 5. What happens when things fail

| Failure | What our project does |
|---|---|
| Shop is down | No connection. The provider saves the attempt and the next retry time in its database |
| Shop is slow | The provider stops waiting after 3 s. The shop already saved the event, so the retry is a duplicate |
| Same event twice | One row in the inbox. The second copy gets 200 and changes nothing |
| Event was changed | The signature does not match. 401, and we never read the content |
| Old request copied | The timestamp is too old. 401 |
| All 5 attempts fail | The event goes to the **dead letter list**: a place for messages that need a person. The Replay button sends it again |
| Refund comes before the payment | The refund waits in the inbox until the payment event is processed |
| Signed event with a wrong amount | The order is not paid. After 5 errors the inbox row is marked `failed` |
| Provider crashes while sending | The job has a lock with an end time. After that, a worker takes it again |
| Shop crashes after saving | The event is still in the inbox. The processor continues after the restart |

**At-least-once delivery** is the name for this promise: the event comes one time *or more*, as long as the sender keeps trying. Why not exactly once? Look at the slow shop. The provider got no reply. Did the shop save the event? The provider cannot know. It must choose: send again (maybe a duplicate) or stop (maybe a lost event). For money, a duplicate is the safer choice, because the receiver can ignore it.

So: **at-least-once delivery + an idempotent receiver = the order is paid once.**

**Out-of-order events.** Retries break the order. Event 1 fails and waits, and event 2 passes at the first try. Do not trust the arrival order. Check the current state of the order, and decide: apply, ignore or wait. Another good way is to ask the provider's API for the current state when an event arrives.

## 6. Many servers, many users

- **Many workers in the provider.** They share one job table. `FOR UPDATE SKIP LOCKED` lets each worker take different rows, without waiting for the others. Our code already does this.
- **Many receivers in the shop.** Put them behind a **load balancer** (it spreads requests over servers). Any server can take any copy, because all of them use the same inbox table. A list of seen ids in the memory of one server would not work.
- **Too many events at once.** Because the shop acks first, a peak only makes the inbox longer. You can add processors to empty it.
- **One bad shop.** If one merchant is down for hours, its retries must not block the others. Big providers give each merchant its own limit, and switch off an address that fails for days. Our project does not do this.
- **Tables grow.** Keep event ids at least as long as the provider can retry or replay. Then delete old ones.
- **Changing the secret.** For a short time, the provider signs with the old *and* the new secret. Our shop accepts a list of signatures, so it can change without downtime.
- **Missed events.** Even good retries end. Serious shops also run a **reconciliation** job: from time to time, they ask the provider for the real list and compare. Polling is the backup of webhooks.

## 7. When to use it, and when not

Use webhooks when another company's system must tell your *server* about events, the events are not constant, and a delay of seconds is fine. Examples: payments, code pushes, deliveries, form answers.

Do not use them when:

- the receiver is a browser or a phone app (it has no public address),
- both services are yours (a message queue is often better),
- you need the answer now, in the same request (use a normal API call),
- your server cannot be reached from the internet.

| | Who starts | Good for | Weak point |
|---|---|---|---|
| **Webhook** | Sender calls your server | Events between companies | You need a public address, security and idempotency |
| **Polling** | You ask again and again | Simple cases, backup, no public address | Wasted requests, late news |
| **WebSocket** | Client opens one connection, both sides talk | Chat, games, live screens | Many open connections to manage |
| **Server-Sent Events** | Client opens one connection, server talks | Live updates in a browser | One direction only |
| **Message queue** (RabbitMQ, SQS, Kafka) | Sender puts, receiver takes | Services inside one company | Both sides need access to the same system |

Our dashboard uses polling (two requests every half second). For one local screen, that is the simplest choice.

## 8. Common mistakes and wrong beliefs

- **"Webhooks arrive exactly once."** No. Plan for duplicates.
- **"Webhooks arrive in order."** No. Check the state.
- **"The address is secret, so I need no signature."** Addresses leak, in logs and in screenshots.
- **"HTTPS is enough."** HTTPS protects the way. It does not prove who the sender is.
- **"The signature stops replay attacks."** Not alone. You also need the signed timestamp and the event id.
- **Parsing JSON before the signature check.** Then you check different bytes.
- **Comparing signatures with `===`.** Use a constant-time comparison.
- **Doing all the work before the reply.** This causes timeouts, and timeouts cause duplicates.
- **Replying 200 before saving.** A crash then loses the event.
- **Replying with an error for a duplicate.** The provider will only send it again. Reply 200.
- **Using the amount as the duplicate check.** Two real payments can have the same amount. Use the event id.
- **Retrying at once, without a pause.** You attack a server that is already in trouble.

## 9. Interview questions

**1. What is a webhook, and how is it different from polling?**
It is an HTTP request that another system sends to my server when something happens. With polling, I ask again and again. A webhook is faster and wastes fewer requests, but I must handle security, retries and duplicates.

**2. Why can the same webhook come twice?**
If the reply is lost or late, the sender does not know if I got the event. It sends again, to be safe. That is at-least-once delivery.

**3. How do you make sure an order is paid only once?**
I save the event id with a unique key, so the database accepts it once. Then I change the order and mark the event as processed in one transaction. The order can only go from unpaid to paid.

**4. How do you know that a webhook is real?**
I calculate the HMAC over the id, the timestamp and the raw body with the shared secret. I compare it with the header in constant time. Then I check that the timestamp is fresh.

**5. Why the raw body?**
The sender signed exact bytes. Parsing and writing JSON again can change spaces or numbers. Then a real message fails the check.

**6. Why reply before the work is done?**
The sender has a timeout. Slow work causes timeouts and duplicates. I save the event first, reply 200, and do the work in the background. Saving first is important, so a crash loses nothing.

**7. Why exponential backoff *and* jitter?**
Backoff gives the receiver time to recover. Jitter spreads the retries, so they do not all come at the same moment.

**8. What if a refund arrives before the payment?**
I do not trust the arrival order. I look at the order state. In my project the refund waits until the payment is processed. Another way is to ask the provider's API for the current state.

## 10. Read this just before recording

1. Polling: I keep asking. Webhook: they call me.
2. The provider repeats the call until it gets a 2xx reply.
3. No reply does not mean "not received". So duplicates are normal.
4. At-least-once delivery + idempotent receiver = paid once.
5. The unique event id in the database stops duplicates, even at the same moment.
6. HMAC over the raw body proves who sent it and that nothing changed.
7. The signed timestamp stops old copied requests. We accept 5 minutes.
8. Verify, save, reply 200, and do the work later. Never reply before saving.
9. The wait doubles, with a random part. After 5 tries: dead letter list and a Replay button.
10. Events can come in the wrong order. Check the state, not the arrival time.
