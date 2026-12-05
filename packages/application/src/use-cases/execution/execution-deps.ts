import type { ExecutionPolicy } from "@sta/domain";
import type { Clock } from "../../ports/clock.js";
import type { CorrelationContext } from "../../ports/correlation-context.js";
import type { CronCalculator } from "../../ports/cron-calculator.js";
import type { IdGenerator } from "../../ports/id-generator.js";
import type { Logger } from "../../ports/logger.js";
import type { Random } from "../../ports/random.js";
import type { ScheduleRepository } from "../../ports/schedule-repository.js";
import type { EngineName, SchedulerPort } from "../../ports/scheduler.js";
import type { TaskExecutorRegistry } from "../../ports/task-executor.js";

/** The ports the execution use cases need, wired by the worker's composition root (003). */
export interface ExecutionDeps {
  readonly repository: ScheduleRepository;
  /** The producer half of the engine: hands off retries and next occurrences. */
  readonly scheduler: SchedulerPort;
  readonly executors: TaskExecutorRegistry;
  readonly cron: CronCalculator;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly random: Random;
  readonly logger: Logger;
  readonly correlation: CorrelationContext;
}

export interface ExecutionOptions {
  /** Built once from the worker's configuration (data-model §1.3). */
  readonly policy: ExecutionPolicy;
  /** The configured `SCHEDULER_ENGINE`, carried on every log record (contracts/logging.md). */
  readonly engine: EngineName;
}
