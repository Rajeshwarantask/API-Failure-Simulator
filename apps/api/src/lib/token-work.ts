// Bound CPU-heavy token operations independently of simulated latency. Each
// process has its own budget. No IP addresses, tokens or queues are retained.
export function createTokenWorkLimit(capacity: number) {
  let active = 0;
  return async function run<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (active >= capacity) return undefined;
    active++;
    try {
      return await work();
    } finally {
      active--;
    }
  };
}

export const runTokenWork = createTokenWorkLimit(16);
