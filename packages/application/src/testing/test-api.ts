/**
 * The slice of a test runner's API that reusable contract suites need. Suites receive it as a
 * parameter instead of importing `vitest`, so this package keeps zero runtime dependencies
 * (Constitution I/VIII; contracts/architecture-rules.md). Vitest's `describe`, `it` and
 * `expect` satisfy it structurally.
 */
export interface AsyncAssertion {
  toThrow(expected?: unknown): Promise<void>;
  toBe(expected: unknown): Promise<void>;
  toBeUndefined(): Promise<void>;
}

export interface Assertion {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toMatchObject(expected: object): void;
  toBeDefined(): void;
  toBeUndefined(): void;
  toBeGreaterThanOrEqual(expected: number): void;
  toBeLessThanOrEqual(expected: number): void;
  toHaveLength(expected: number): void;
  readonly not: Assertion;
  readonly resolves: AsyncAssertion;
  readonly rejects: AsyncAssertion;
}

export interface TestApi {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => void | Promise<void>): void;
  expect(actual: unknown): Assertion;
}
