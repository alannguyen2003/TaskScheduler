// 003 T037 — the executor registry is complete and unambiguous (contracts/task-executor.md).
import { TASK_TYPES } from "@sta/domain";
import { describe, expect, it } from "vitest";
import { MapTaskExecutorRegistry } from "./map-task-executor-registry.js";
import { StubTaskExecutor } from "./stub-task-executor.js";

describe("MapTaskExecutorRegistry", () => {
  it("returns the executor registered for each type", () => {
    const executors = TASK_TYPES.map((type) => new StubTaskExecutor(type));
    const registry = new MapTaskExecutorRegistry(executors);

    for (const executor of executors) expect(registry.get(executor.type)).toBe(executor);
  });

  it("throws when a task type has no executor", () => {
    const partial = TASK_TYPES.filter((type) => type !== "EMAIL").map((type) => new StubTaskExecutor(type));

    expect(() => new MapTaskExecutorRegistry(partial)).toThrow(/EMAIL/);
  });

  it("throws when a task type has two executors", () => {
    const doubled = [
      ...TASK_TYPES.map((type) => new StubTaskExecutor(type)),
      new StubTaskExecutor("FILE_READ"),
    ];

    expect(() => new MapTaskExecutorRegistry(doubled)).toThrow(/FILE_READ/);
  });
});
