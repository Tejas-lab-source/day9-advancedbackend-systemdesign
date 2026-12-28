import type { ShopState } from './api.ts';

export function Totals({ totals, dead }: { totals: ShopState['totals']; dead: number }) {
  // Both numbers come from the shop's ledger table. If a duplicate was booked, they would differ.
  const exactlyOnce = totals.orders_paid === totals.times_paid;
  return (
    <section className="totals">
      <Tile label="Orders paid" value={totals.orders_paid} />
      <Tile label="Payments booked" value={totals.times_paid}
        note={exactlyOnce ? '✔ once per order' : '✖ PAID TWICE'} tone={exactlyOnce ? 'good' : 'bad'} />
      <Tile label="Duplicates ignored" value={totals.duplicates_ignored} />
      <Tile label="Fake events rejected" value={totals.rejected} />
      <Tile label="In dead letter list" value={dead} />
    </section>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: number; note?: string; tone?: string }) {
  return (
    <div className="tile">
      <span className="label">{label}</span>
      <strong>{value}</strong>
      {note && <span className={`badge ${tone}`}>{note}</span>}
    </div>
  );
}
