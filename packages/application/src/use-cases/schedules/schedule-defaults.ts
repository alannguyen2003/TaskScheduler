import type { TaskType } from "@sta/domain";

/**
 * System defaults resolved and stored when a schedule is created (FR-004, research R11). Built
 * once in the composition root from configuration; use cases never read the environment.
 */
export interface ScheduleDefaults {
  /** IANA timezone for cron schedules that omit one. */
  readonly timezone: string;
  readonly maxAttempts: number;
  readonly timeoutMsByType: Readonly<Record<TaskType, number>>;
  /** Upper bound of `FILE_IMPORT.files`. */
  readonly maxImportFiles: number;
}
