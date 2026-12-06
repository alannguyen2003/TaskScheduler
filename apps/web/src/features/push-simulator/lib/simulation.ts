import { IDEMPOTENT_REPLAYED_HEADER } from "@sta/contracts";

// Push simulation (data-model §7, research R11). Outcomes are read only from the answer, never
// assumed (FR-056), which is what makes the demonstration honest.

export type PushOutcome = "created" | "replayed" | "conflict" | "error";
export type SendMode = "sequential" | "concurrent";

export interface PushAnswer {
  /** 1-based sending order. */
  readonly index: number;
  /** `0` when no answer came back. */
  readonly httpStatus: number;
  readonly outcome: PushOutcome;
  /** Set for created and replayed answers. */
  readonly scheduleId?: string;
  readonly correlationId: string;
  readonly errorCode?: string;
}

export interface SimulationSummary {
  readonly sent: number;
  readonly created: number;
  readonly replayed: number;
  readonly conflict: number;
  readonly error: number;
  /** Distinct schedule ids among created and replayed answers. */
  readonly distinctSchedules: number;
  /** At most one created and at most one schedule named. */
  readonly guaranteeHeld: boolean;
}

export const MIN_COUNT = 1;
export const MAX_COUNT = 20;
export const DEFAULT_COUNT = 5;

/** `202` → created; `200` + `Idempotent-Replayed: true` → replayed; `409` key conflict; else error. */
export function deriveOutcome(status: number, headers: Headers | null, errorCode?: string): PushOutcome {
  if (status === 202) return "created";
  if (status === 200 && headers?.get(IDEMPOTENT_REPLAYED_HEADER) === "true") return "replayed";
  if (status === 409 && errorCode === "IDEMPOTENCY_KEY_CONFLICT") return "conflict";
  return "error";
}

export function summarize(answers: readonly PushAnswer[]): SimulationSummary {
  const count = (outcome: PushOutcome) => answers.filter((answer) => answer.outcome === outcome).length;
  const created = count("created");
  const schedules = new Set(
    answers.flatMap((answer) =>
      (answer.outcome === "created" || answer.outcome === "replayed") && answer.scheduleId !== undefined
        ? [answer.scheduleId]
        : [],
    ),
  );
  return {
    sent: answers.length,
    created,
    replayed: count("replayed"),
    conflict: count("conflict"),
    error: count("error"),
    distinctSchedules: schedules.size,
    guaranteeHeld: created <= 1 && schedules.size <= 1,
  };
}

/** The verdict line of contracts/web-ui.md §5.4. */
export function verdictOf(summary: SimulationSummary): string {
  if (!summary.guaranteeHeld) return "Idempotency NOT held";
  if (summary.created === 0 && summary.distinctSchedules === 0)
    return "Idempotency held: no schedule created";
  return "Idempotency held: one schedule for this key";
}

/** A fresh simulator key, `sim-<uuid>` (FR-055). */
export const newSimKey = () => `sim-${crypto.randomUUID()}`;

/** The count input clamped to 1–20. */
export function clampCount(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_COUNT;
  return Math.min(MAX_COUNT, Math.max(MIN_COUNT, Math.trunc(value)));
}
