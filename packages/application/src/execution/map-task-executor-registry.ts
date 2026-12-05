import { TASK_TYPES, type TaskType } from "@sta/domain";
import type { TaskExecutor, TaskExecutorRegistry } from "../ports/task-executor.js";

/**
 * A `TaskExecutorRegistry` built once by the worker's composition root. Construction fails if a
 * `TaskType` has no executor or more than one, so a misconfigured worker never starts.
 */
export class MapTaskExecutorRegistry implements TaskExecutorRegistry {
  readonly #byType = new Map<TaskType, TaskExecutor>();

  constructor(executors: readonly TaskExecutor[]) {
    for (const executor of executors) {
      if (this.#byType.has(executor.type)) {
        throw new Error(`More than one executor is registered for task type ${executor.type}`);
      }
      this.#byType.set(executor.type, executor);
    }
    const missing = TASK_TYPES.filter((type) => !this.#byType.has(type));
    if (missing.length > 0)
      throw new Error(`No executor is registered for task type(s) ${missing.join(", ")}`);
  }

  get(type: TaskType): TaskExecutor {
    const executor = this.#byType.get(type);
    // Unreachable: the constructor checked every TaskType.
    if (!executor) throw new Error(`No executor is registered for task type ${type}`);
    return executor;
  }
}
