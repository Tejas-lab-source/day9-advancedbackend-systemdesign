import { type Delivery, post } from './api.ts';
import type { Run } from './Controls.tsx';

export function DeadLetters({ deliveries, run }: { deliveries: Delivery[]; run: Run }) {
  const dead = deliveries.filter((delivery) => delivery.status === 'dead');
  return (
    <section className="card">
      <h2>Dead letter list</h2>
      {dead.length === 0 && <p className="empty">Empty. Events come here after the last failed attempt.</p>}
      {dead.map((delivery) => (
        <article key={delivery.id} className="line order">
          <span>
            <strong>{delivery.type}</strong> <span className="mono">{delivery.order_id}</span>
          </span>
          <button className="small primary" onClick={() => run(async () => {
            await post(`provider/deliveries/${delivery.id}/replay`);
            return `${delivery.type} for ${delivery.order_id} is back in the queue.`;
          })}>
            Replay
          </button>
        </article>
      ))}
    </section>
  );
}
