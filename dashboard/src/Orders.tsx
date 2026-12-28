import { type Order, post } from './api.ts';
import type { Run } from './Controls.tsx';

const LOOK = {
  pending: { tone: 'wait', text: '… pending' },
  paid: { tone: 'good', text: '✔ PAID' },
  failed: { tone: 'bad', text: '✖ not paid' },
  refunded: { tone: 'info', text: '↩ refunded' },
};

export function Orders({ orders, run }: { orders: Order[]; run: Run }) {
  return (
    <section className="card">
      <h2>Shop orders</h2>
      {orders.length === 0 && <p className="empty">No orders yet.</p>}
      {orders.slice(0, 6).map((order) => (
        <article key={order.id} className="order">
          <div className="line">
            <strong className="mono">{order.id}</strong>
            <span className={`badge ${LOOK[order.status].tone}`}>{LOOK[order.status].text}</span>
            {order.status === 'paid' && (
              <button className="small" onClick={() => run(async () => {
                await post(`shop/orders/${order.id}/refund`);
                return `Refund asked for ${order.id}. The order changes when refund.created arrives.`;
              })}>
                Refund
              </button>
            )}
          </div>
          <p>
            ₹{(order.amount_cents / 100).toFixed(2)} · webhooks received <b>{order.webhooks_received}</b> · marked
            paid <b>{order.times_paid}×</b>
          </p>
          {order.problem && <p className="problem">{order.problem}</p>}
        </article>
      ))}
    </section>
  );
}
