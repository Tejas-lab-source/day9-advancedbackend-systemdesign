// Exponential backoff: the wait doubles after each failure (2s, 4s, 8s, 16s...) up to a cap.
// Jitter: half of the wait is random. Without it, all events that failed together would
// come back together, and hit the shop again at the moment it tries to recover.
export function retryDelayMs(
  failedAttempts: number,
  baseMs: number,
  capMs: number,
  random: () => number = Math.random,
): number {
  const full = Math.min(capMs, baseMs * 2 ** (failedAttempts - 1));
  return Math.round(full / 2 + random() * (full / 2));
}
