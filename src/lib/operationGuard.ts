const pendingOperations = new Map<string, Promise<unknown>>();

/** Collapse simultaneous retries for the same action into one request. */
export function runSingleFlight<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const current = pendingOperations.get(key);
  if (current) return current as Promise<T>;

  const pending = Promise.resolve().then(operation);
  pendingOperations.set(key, pending);
  const clear = () => {
    if (pendingOperations.get(key) === pending) pendingOperations.delete(key);
  };
  void pending.then(clear, clear);
  return pending;
}
