import { z } from "zod";

// Value sets shared by the HTTP schemas and the web app. The domain declares the same sets;
// apps/api's presenters and parser are where the two meet (contracts never imports domain).

export const TaskType = z.enum(["FILE_READ", "FILE_IMPORT", "FORM_FILL", "EMAIL"]);
export type TaskType = z.infer<typeof TaskType>;

export const ScheduleStatus = z.enum(["active", "paused", "cancelled", "completed"]);
export type ScheduleStatus = z.infer<typeof ScheduleStatus>;

export const RunStatus = z.enum(["pending", "running", "retrying", "success", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const CancelReason = z.enum(["USER_CANCELLED", "PAUSED", "OVERLAP_SKIPPED", "MISFIRE_SKIPPED"]);
export type CancelReason = z.infer<typeof CancelReason>;

export const AttemptOutcome = z.enum(["running", "success", "failed", "timeout", "stalled"]);
export type AttemptOutcome = z.infer<typeof AttemptOutcome>;
