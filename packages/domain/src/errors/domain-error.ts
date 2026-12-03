/** One field-level problem, e.g. `{ path: "payload.to[0]", message: "Invalid email" }`. */
export interface ErrorDetail {
  readonly path: string;
  readonly message: string;
}

export interface DomainErrorOptions {
  readonly details?: readonly ErrorDetail[];
  readonly cause?: unknown;
}

/**
 * Root of every business-rule error. Each subclass declares a stable, upper-snake-case `code`;
 * only `apps/api` maps codes to HTTP statuses (Constitution II).
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  readonly details: readonly ErrorDetail[] | undefined;

  // Public (not protected) so subclasses that only declare `code` stay constructible; the
  // class itself is abstract, so it can never be instantiated directly.
  constructor(message: string, options: DomainErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.details = options.details;
  }
}

export function isDomainError(value: unknown): value is DomainError {
  return value instanceof DomainError;
}
