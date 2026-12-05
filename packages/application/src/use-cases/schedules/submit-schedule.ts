import {
  canonicalJson,
  ExecutionSettings,
  IdempotencyKey,
  IdempotencyKeyConflictError,
  InvalidCronExpressionError,
  InvalidPayloadError,
  RequestFingerprint,
  Schedule,
  ScheduleInPastError,
  SourceName,
  TaskPayload,
  Timing,
  type JsonObject,
} from "@sta/domain";
import { IdempotencyKeyTakenError } from "../../ports/schedule-repository.js";
import { toSummary, type ScheduleSummary } from "../../read-models/schedule-views.js";
import { currentCorrelationId, handOff } from "../shared/handoff.js";
import type { ScheduleDeps, ScheduleUseCaseOptions } from "./schedule-deps.js";
import type { DraftTiming, ScheduleDraft } from "./schedule-draft.js";

export type EntryPoint = "create" | "push";

export interface SubmitInput {
  readonly entryPoint: EntryPoint;
  readonly idempotencyKey?: string | undefined;
  readonly source?: string | undefined;
  /**
   * The request as submitted, for the fingerprint (research R3): the whole create body, or the
   * push body without `idempotencyKey`.
   */
  readonly rawRequest: JsonObject;
  /** Parses the request with the contracts schema. Called only when the key is new (FR-021). */
  readonly parseDraft: () => ScheduleDraft;
}

export interface SubmitResult {
  readonly outcome: "created" | "replayed";
  readonly schedule: ScheduleSummary;
}

/**
 * The shared core of `CreateSchedule` and `PushSchedule` (research R3):
 * 1. a keyed request is first looked up: same fingerprint → replay, else conflict;
 * 2. only then is the request parsed and checked (payload, defaults, cron, time);
 * 3. the schedule and its first run are inserted in one transaction; a lost key race reloads
 *    and answers as in 1;
 * 4. after commit the run is handed to the scheduler, best effort.
 */
export class ScheduleSubmission {
  constructor(
    private readonly deps: ScheduleDeps,
    private readonly options: ScheduleUseCaseOptions,
  ) {}

  async submit(input: SubmitInput): Promise<SubmitResult> {
    const key = input.idempotencyKey;
    const fingerprint =
      key === undefined
        ? undefined
        : RequestFingerprint.of(this.deps.hasher.sha256(canonicalJson(input.rawRequest)));

    if (key !== undefined && fingerprint !== undefined) {
      const existing = await this.deps.repository.findByIdempotencyKey(key);
      if (existing) return this.replayOrConflict(existing, fingerprint, input.entryPoint);
    }

    const draft = input.parseDraft();
    const { defaults } = this.options;
    const payload = TaskPayload.of(draft.type, draft.payload, { maxImportFiles: defaults.maxImportFiles });
    const settings = ExecutionSettings.of(
      draft.maxAttempts ?? defaults.maxAttempts,
      draft.timeoutMs ?? defaults.timeoutMsByType[draft.type],
    );
    const now = this.deps.clock.now();
    const { timing, firstDueAt } = this.resolveTiming(draft.timing, now);
    const correlationId = currentCorrelationId(this.deps);

    const { schedule, change } = Schedule.create({
      id: this.deps.ids.next(),
      runId: this.deps.ids.next(),
      payload,
      timing,
      settings,
      idempotency:
        key !== undefined && fingerprint !== undefined ? { key: IdempotencyKey.of(key), fingerprint } : null,
      source: input.source !== undefined ? SourceName.of(input.source) : null,
      originCorrelationId: correlationId,
      firstDueAt,
      now,
    });
    const [run] = change.newRuns;
    if (!run) throw new Error("Schedule.create produced no run");

    try {
      await this.deps.repository.insert(schedule, run);
    } catch (error) {
      if (!(error instanceof IdempotencyKeyTakenError) || fingerprint === undefined) throw error;
      // Lost the race for a new key (FR-022): the winner's transaction committed; answer as a
      // replay or a conflict, exactly as if this request had arrived second.
      const winner = await this.deps.repository.findByIdempotencyKey(error.key);
      if (!winner) throw error;
      return this.replayOrConflict(winner, fingerprint, input.entryPoint);
    }

    this.deps.logger.info("schedule.created", {
      scheduleId: schedule.id,
      runId: run.id,
      attempt: run.nextAttemptNo,
      engine: this.options.engine,
      type: schedule.type,
      timingKind: timing.kind,
      entryPoint: input.entryPoint,
      ...(schedule.source !== null ? { source: schedule.source } : {}),
      firstDueAt: firstDueAt.toISOString(),
    });
    await handOff(change.toHandOff, {
      deps: this.deps,
      options: this.options,
      scheduleId: schedule.id,
      correlationId,
    });
    return { outcome: "created", schedule: await this.summaryOf(schedule.id) };
  }

  /** Time- and cron-dependent checks: after the key lookup, so a replay never hits them (FR-021). */
  private resolveTiming(draft: DraftTiming, now: Date): { timing: Timing; firstDueAt: Date } {
    if ("scheduleAt" in draft) {
      const timing = Timing.once(draft.scheduleAt);
      if (draft.scheduleAt.getTime() <= now.getTime()) throw new ScheduleInPastError(now);
      return { timing, firstDueAt: draft.scheduleAt };
    }

    const timezone = draft.timezone ?? this.options.defaults.timezone;
    const timing = Timing.cron(draft.cronExpr, timezone);
    if (timing.kind !== "cron") throw new Error("unreachable");
    switch (this.deps.cron.check(timing.expr, timezone)) {
      case "syntax":
        throw new InvalidCronExpressionError("syntax");
      case "no_future_occurrence":
        throw new InvalidCronExpressionError("no future occurrence");
      case "timezone":
        throw new InvalidPayloadError([{ path: "timezone", message: "must be an IANA timezone name" }]);
      case null:
        break;
    }
    const firstDueAt = this.deps.cron.nextAfter(timing.expr, timezone, now);
    if (firstDueAt === null) throw new InvalidCronExpressionError("no future occurrence");
    return { timing, firstDueAt };
  }

  private async replayOrConflict(
    existing: Schedule,
    fingerprint: RequestFingerprint,
    entryPoint: EntryPoint,
  ): Promise<SubmitResult> {
    if (existing.idempotency?.fingerprint === fingerprint) {
      this.deps.logger.info("schedule.replayed", {
        scheduleId: existing.id,
        engine: this.options.engine,
        entryPoint,
        status: existing.status,
      });
      return { outcome: "replayed", schedule: await this.summaryOf(existing.id) };
    }
    this.deps.logger.warn("schedule.idempotency_conflict", {
      scheduleId: existing.id,
      engine: this.options.engine,
      entryPoint,
    });
    throw new IdempotencyKeyConflictError();
  }

  private async summaryOf(scheduleId: string): Promise<ScheduleSummary> {
    const detail = await this.deps.queries.detail(scheduleId);
    if (!detail) throw new Error(`Schedule ${scheduleId} vanished after it was written`);
    return toSummary(detail);
  }
}
