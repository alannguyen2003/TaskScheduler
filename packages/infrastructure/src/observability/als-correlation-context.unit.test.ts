import { describe, expect, it } from "vitest";
import { AlsCorrelationContext } from "./als-correlation-context.js";

describe("AlsCorrelationContext", () => {
  it("has no id outside any unit of work", () => {
    expect(new AlsCorrelationContext().currentId()).toBeUndefined();
  });

  it("binds the id for the duration of run() and returns fn's result", () => {
    const context = new AlsCorrelationContext();

    const result = context.run("req-1", () => context.currentId());

    expect(result).toBe("req-1");
    expect(context.currentId()).toBeUndefined();
  });

  it("lets a nested run shadow the outer id only inside the inner call", () => {
    const context = new AlsCorrelationContext();
    const seen: (string | undefined)[] = [];

    context.run("outer", () => {
      seen.push(context.currentId());
      context.run("inner", () => seen.push(context.currentId()));
      seen.push(context.currentId());
    });

    expect(seen).toEqual(["outer", "inner", "outer"]);
  });

  it("keeps the id across await and timers", async () => {
    const context = new AlsCorrelationContext();

    const seen = await context.run("async-1", async () => {
      await Promise.resolve();
      const afterAwait = context.currentId();
      const afterTimer = await new Promise<string | undefined>((resolve) =>
        setTimeout(() => resolve(context.currentId()), 1),
      );
      return [afterAwait, afterTimer];
    });

    expect(seen).toEqual(["async-1", "async-1"]);
  });

  it("isolates concurrent units of work", async () => {
    const context = new AlsCorrelationContext();
    const work = (id: string, waitMs: number) =>
      context.run(id, async () => {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        return context.currentId();
      });

    expect(await Promise.all([work("a", 5), work("b", 1)])).toEqual(["a", "b"]);
  });
});
