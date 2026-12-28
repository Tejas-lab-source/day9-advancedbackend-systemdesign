export type Mode = 'normal' | 'slow' | 'down';

export type Order = {
  id: string;
  amount_cents: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed' | 'refunded';
  times_paid: number;
  webhooks_received: number;
  problem: string | null;
};

export type ShopState = {
  mode: Mode;
  totals: { orders_paid: number; times_paid: number; duplicates_ignored: number; rejected: number };
  orders: Order[];
};

export type Attempt = {
  id: number;
  started_at: string;
  duration_ms: number;
  status_code: number | null;
  error: string | null;
  next_retry_at: string | null;
};

export type Delivery = {
  id: string;
  event_id: string;
  type: string;
  order_id: string;
  kind: 'normal' | 'duplicate' | 'tampered';
  status: 'pending' | 'sending' | 'delivered' | 'dead' | 'rejected';
  next_attempt_at: string;
  attempts: Attempt[];
};

export type ProviderState = { now: string; maxAttempts: number; deliveries: Delivery[] };

export async function get<T>(path: string): Promise<T> {
  return read<T>(await fetch(`/api/${path}`));
}

export async function post<T>(path: string, body: object = {}): Promise<T> {
  return read<T>(
    await fetch(`/api/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

async function read<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Request failed (${response.status})`);
  return data;
}
