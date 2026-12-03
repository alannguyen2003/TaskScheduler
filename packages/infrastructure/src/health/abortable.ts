/**
 * Settles with `work`, or rejects with the signal's reason as soon as `signal` aborts — so a
 * health check never outlives its timeout even when the driver call ignores cancellation.
 * The abandoned `work` promise is still observed, so a late rejection is not unhandled.
 */
export function abortable<T>(work: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  const observed = Promise.resolve(work);
  if (signal.aborted) {
    observed.catch(() => undefined);
    return Promise.reject(signal.reason as Error);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      observed.catch(() => undefined);
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    observed.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
