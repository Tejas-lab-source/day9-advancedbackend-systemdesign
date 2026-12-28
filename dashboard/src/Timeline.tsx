import type { Attempt, Delivery, ProviderState } from './api.ts';

const LOOK = {
  pending: { tone: 'wait', text: '… waiting' },
  sending: { tone: 'info', text: '→ sending' },
  delivered: { tone: 'good', text: '✔ delivered' },
  dead: { tone: 'bad', text: '✖ dead letter' },
  rejected: { tone: 'bad', text: '✖ rejected by the shop' },
};

export function Timeline({ provider }: { provider: ProviderState }) {
  return (
    <section className="card timeline">
      <h2>Delivery timeline <small>(provider side, newest first)</small></h2>
      {provider.deliveries.length === 0 && <p className="empty">No webhooks sent yet.</p>}
      {provider.deliveries.map((delivery) => (
        <Row key={delivery.id} delivery={delivery} now={provider.now} maxAttempts={provider.maxAttempts} />
      ))}
    </section>
  );
}

function Row({ delivery, now, maxAttempts }: { delivery: Delivery; now: string; maxAttempts: number }) {
  const secondsLeft = Math.max(0, (Date.parse(delivery.next_attempt_at) - Date.parse(now)) / 1000);
  return (
    <article className="delivery">
      <div className="line">
        <strong>{delivery.type}{delivery.kind === 'tampered' && ' → payment.succeeded'}</strong>
        <span className="mono dim">{delivery.order_id}</span>
        {delivery.kind === 'duplicate' && <span className="badge info">⧉ duplicate</span>}
        {delivery.kind === 'tampered' && <span className="badge warn">⚠ tampered (simulated attack)</span>}
        <span className={`badge ${LOOK[delivery.status].tone} right`}>{LOOK[delivery.status].text}</span>
      </div>
      <ol>
        {delivery.attempts.map((attempt, index) => (
          <AttemptChip key={attempt.id} attempt={attempt} number={index + 1} />
        ))}
        {delivery.status === 'pending' && delivery.attempts.length > 0 && (
          <li className="chip next">
            <span>Next try at {clock(delivery.next_attempt_at)}</span>
            <strong>in {secondsLeft.toFixed(0)} s</strong>
            <span>max {maxAttempts} tries</span>
          </li>
        )}
        {delivery.status === 'sending' && (
          <li className="chip next">
            <span>Try {delivery.attempts.length + 1}</span>
            <strong>sending…</strong>
            <span>waiting for a reply</span>
          </li>
        )}
      </ol>
    </article>
  );
}

function AttemptChip({ attempt, number }: { attempt: Attempt; number: number }) {
  const ok = attempt.status_code !== null && attempt.status_code >= 200 && attempt.status_code < 300;
  return (
    <li className={`chip ${ok ? 'good' : 'bad'}`}>
      <span>Try {number} · {clock(attempt.started_at)}</span>
      <strong>{ok ? '✔' : '✖'} {attempt.status_code ?? 'no reply'}</strong>
      <span>{attempt.error ?? `${attempt.duration_ms} ms`}</span>
    </li>
  );
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB');
}
