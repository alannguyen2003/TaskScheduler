import type { EngineName } from "../../ports/scheduler.js";
import type { Clock } from "../../ports/clock.js";
import type { CorrelationContext } from "../../ports/correlation-context.js";
import type { CronCalculator } from "../../ports/cron-calculator.js";
import type { Hasher } from "../../ports/hasher.js";
import type { IdGenerator } from "../../ports/id-generator.js";
import type { Logger } from "../../ports/logger.js";
import type { ScheduleQueries } from "../../ports/schedule-queries.js";
import type { ScheduleRepository } from "../../ports/schedule-repository.js";
import type { SchedulerPort } from "../../ports/scheduler.js";
import type { ScheduleDefaults } from "./schedule-defaults.js";

/** The ports the schedule write use cases need, wired by the composition root. */
export interface ScheduleDeps {
  readonly repository: ScheduleRepository;
  readonly queries: ScheduleQueries;
  readonly scheduler: SchedulerPort;
  readonly cron: CronCalculator;
  readonly hasher: Hasher;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly logger: Logger;
  readonly correlation: CorrelationContext;
}

export interface ScheduleUseCaseOptions {
  readonly defaults: ScheduleDefaults;
  /** The configured `SCHEDULER_ENGINE`, carried on every log record (contracts/logging.md). */
  readonly engine: EngineName;
}
