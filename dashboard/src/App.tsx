import { useCallback, useEffect, useState } from 'react';
import { get, post, type ProviderState, type ShopState } from './api.ts';
import { Controls } from './Controls.tsx';
import { DeadLetters } from './DeadLetters.tsx';
import { Orders } from './Orders.tsx';
import { Timeline } from './Timeline.tsx';
import { Totals } from './Totals.tsx';

const REFRESH_MS = 500;

export function App() {
  const [shop, setShop] = useState<ShopState | null>(null);
  const [provider, setProvider] = useState<ProviderState | null>(null);
  const [message, setMessage] = useState('Click "New payment" to start.');
  const [offline, setOffline] = useState(false);

  // This page uses polling: it asks again and again. Fine for one screen,
  // and a nice contrast to the webhooks it shows.
  const refresh = useCallback(async () => {
    try {
      const [nextShop, nextProvider] = await Promise.all([
        get<ShopState>('shop/orders'),
        get<ProviderState>('provider/deliveries'),
      ]);
      setShop(nextShop);
      setProvider(nextProvider);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  // Runs a button click, shows what happened, and updates the page at once
  async function run(action: () => Promise<string>) {
    try {
      setMessage(await action());
    } catch (error) {
      setMessage((error as Error).message);
    }
    await refresh();
  }

  if (!shop || !provider) {
    return <p className="loading">{offline ? 'Waiting for the services to start…' : 'Loading…'}</p>;
  }

  return (
    <main>
      <header>
        <h1>Webhooks: Payment Processor</h1>
        <span className="badge warn">SIMULATED: no real money</span>
        {offline && <span className="badge bad">✖ connection to the services lost</span>}
        <button className="quiet" onClick={toggleTheme}>◐ Light / dark</button>
        <button className="quiet" onClick={() => run(clearAll)}>Clear demo data</button>
      </header>

      <Controls mode={shop.mode} message={message} run={run} />
      <Totals totals={shop.totals} dead={provider.deliveries.filter((d) => d.status === 'dead').length} />

      <div className="columns">
        <div>
          <Orders orders={shop.orders} run={run} />
          <DeadLetters deliveries={provider.deliveries} run={run} />
        </div>
        <Timeline provider={provider} />
      </div>
    </main>
  );
}

async function clearAll(): Promise<string> {
  await post('shop/demo/mode', { mode: 'normal' });
  await post('provider/demo/clear');
  await post('shop/demo/clear');
  return 'All demo data cleared.';
}

function toggleTheme() {
  const root = document.documentElement;
  const systemDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = root.dataset.theme ? root.dataset.theme === 'dark' : systemDark;
  root.dataset.theme = isDark ? 'light' : 'dark';
}
