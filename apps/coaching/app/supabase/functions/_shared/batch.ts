// Bounded-concurrency map for roster-scale cron loops.
//
// Runs fn over items with at most `concurrency` promises in flight at once,
// instead of awaiting each client serially. This is what keeps the weekly
// crons inside the edge-function wall-clock at 500+ members: a serial loop of
// N clients doing several DB round-trips each is O(N) wall time; this makes it
// roughly O(N / concurrency).
//
// Each item's result (or thrown error) is captured per-item so one client
// failing never aborts the whole batch. Results come back in input order.
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<Array<{ ok: true; value: R } | { ok: false; error: unknown }>> {
  const results: Array<{ ok: true; value: R } | { ok: false; error: unknown }> = new Array(items.length);
  let next = 0;
  const lanes = Math.max(1, Math.min(concurrency, items.length || 1));
  const workers = new Array(lanes).fill(0).map(async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) break;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

// Split an array into chunks of size n (for paged bulk .in() queries).
export function chunk<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
