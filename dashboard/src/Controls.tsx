import { type Mode, post } from './api.ts';

export type Run = (action: () => Promise<string>) => Promise<void>;

const MODES: { mode: Mode; label: string; message: string }[] = [
  { mode: 'normal', label: '✔ Shop is up', message: 'The shop is up again. The next retry should get 200.' },
  { mode: 'slow', label: '◷ Shop is slow', message: 'The shop saves events, but replies too late. The provider will time out.' },
  { mode: 'down', label: '✖ Shop is down', message: 'The shop closed its webhook port. The provider cannot connect.' },
];

export function Controls({ mode, message, run }: { mode: Mode; message: string; run: Run }) {
  const createOrder = (outcome: 'succeed' | 'fail') =>
    run(async () => {
      const { id } = await post<{ id: string }>('shop/orders', { outcome });
      return `${id} created. The provider will send the result by webhook.`;
    });

  return (
    <section className="controls">
      <div className="group">
        <button className="primary" onClick={() => createOrder('succeed')}>New payment</button>
        <button onClick={() => createOrder('fail')}>New payment that fails</button>
      </div>
      <div className="group" role="group" aria-label="Shop condition">
        {MODES.map((item) => (
          <button
            key={item.mode}
            aria-pressed={mode === item.mode}
            className={`mode-${item.mode}`}
            onClick={() => run(async () => {
              await post('shop/demo/mode', { mode: item.mode });
              return item.message;
            })}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="group">
        <button onClick={() => run(async () => {
          const { eventId } = await post<{ eventId: string }>('provider/demo/duplicate');
          return `${eventId} is sent 3 more times. The order must stay paid once.`;
        })}>
          Send duplicate ×3
        </button>
        <button onClick={() => run(async () => {
          const { shopReplied } = await post<{ shopReplied: number | null }>('provider/demo/tampered');
          return `Attacker changed "failed" to "succeeded". The shop replied: ${shopReplied ?? 'nothing (no connection)'}.`;
        })}>
          Send tampered event
        </button>
      </div>
      <p className="message" role="status">{message}</p>
    </section>
  );
}
