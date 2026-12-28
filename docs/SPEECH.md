# Speech

Words: 223 (full version), 85 (30-second version)

## Full version

You pay online. The money leaves your account. But the shop's server is down at that moment. So how does the shop find out that you paid?

The answer is webhooks. Think of a food counter. You don't ask every minute if your food is ready. You leave your number, and they call you. If you don't pick up, they call again.

I built a fake payment provider and a small shop. When a payment is done, the provider calls the shop.

Now I turn the shop off and make a payment. The call fails. The provider waits, and tries again. Each wait gets longer. I turn the shop on, and the next try works. The order is paid.

Now the shop is slow. It saves the event, but it answers too late. So the provider sends it again. The shop has seen this event ID, so it ignores the copy. I can send three more copies. Still paid only once.

Last one. An attacker changes a failed payment to a successful one. The signature does not match, so the shop says no.

With many servers, the idea stays the same. They all check event IDs in one shared database. And the shop saves first, replies fast, and does the work later.

What I learned: don't try to stop duplicates. Make them harmless.

## 30-second version

You pay online, but the shop's server is down. How does the shop find out? With webhooks. The payment provider calls the shop, and keeps calling until the shop confirms.

I built both sides. When the shop is down, the provider waits and tries again. When the same event comes twice, the order is still paid only once. And when someone changes the message, the signature does not match, so the shop rejects it.

What I learned: don't try to stop duplicates. Make them harmless.
