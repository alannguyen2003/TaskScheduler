import type { TaskType } from "@sta/domain";

export type DraftTiming =
  { readonly scheduleAt: Date } | { readonly cronExpr: string; readonly timezone?: string | undefined };

/**
 * A create or push request after the api parsed it with the contracts schema (data-model §2.2).
 * `scheduleAt` is already a UTC `Date`; `payload` has its contracts defaults applied.
 */
export interface ScheduleDraft {
  readonly type: TaskType;
  readonly payload: unknown;
  readonly timing: DraftTiming;
  readonly maxAttempts?: number | undefined;
  readonly timeoutMs?: number | undefined;
}
