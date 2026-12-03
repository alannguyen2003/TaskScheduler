import { AsyncLocalStorage } from "node:async_hooks";
import type { CorrelationContext } from "@sta/application";

/** `CorrelationContext` backed by AsyncLocalStorage, so the id follows the async call chain. */
export class AlsCorrelationContext implements CorrelationContext {
  readonly #storage = new AsyncLocalStorage<string>();

  run<T>(id: string, fn: () => T): T {
    return this.#storage.run(id, fn);
  }

  currentId(): string | undefined {
    return this.#storage.getStore();
  }
}
