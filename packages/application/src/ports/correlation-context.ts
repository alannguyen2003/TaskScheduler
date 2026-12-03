/**
 * Binds a correlation id to one unit of work (an HTTP request now, a run attempt later) so any
 * code running inside it can read the id without it being passed around.
 */
export interface CorrelationContext {
  run<T>(id: string, fn: () => T): T;
  currentId(): string | undefined;
}

export const CORRELATION_CONTEXT = Symbol("CORRELATION_CONTEXT");
