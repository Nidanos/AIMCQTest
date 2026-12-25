const running = new Map<string, Promise<unknown>>();

/** Runs `work` for a key once at a time. A second caller (another tab, a retry) gets the same result. */
export function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const current = running.get(key) as Promise<T> | undefined;
  if (current) return current;
  const promise = work().finally(() => running.delete(key));
  running.set(key, promise);
  return promise;
}

/** How many pieces of work are running under a key prefix. */
export function countRunning(prefix: string): number {
  return Array.from(running.keys()).filter((key) => key.startsWith(prefix)).length;
}
