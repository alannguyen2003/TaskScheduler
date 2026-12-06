import {
  CORRELATION_ID_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  RunViewPageSchema,
  ScheduleDetailSchema,
  ScheduleSummaryPageSchema,
  ScheduleSummarySchema,
  type ListSchedulesQuery,
  type RunViewPage,
  type ScheduleDetail,
  type ScheduleSummary,
  type ScheduleSummaryPage,
  type TaskType,
} from "@sta/contracts";
import { deriveOutcome, type PushAnswer } from "@/features/push-simulator/lib/simulation";
import { ApiError } from "./api-error";
import { request, requestWithMeta } from "./http-client";

const BASE = "/api/schedules";

/** The list query string, leaving out absent values and the server defaults. */
export function scheduleListQuery(params: ListSchedulesQuery): URLSearchParams {
  const query = new URLSearchParams();
  if (params.status !== undefined) query.set("status", params.status);
  if (params.type !== undefined) query.set("type", params.type);
  if (params.lastRunStatus !== undefined) query.set("lastRunStatus", params.lastRunStatus);
  if (params.source !== undefined) query.set("source", params.source);
  if (params.sort !== "-createdAt") query.set("sort", params.sort);
  if (params.page !== 1) query.set("page", String(params.page));
  if (params.pageSize !== 20) query.set("pageSize", String(params.pageSize));
  return query;
}

const withQuery = (path: string, query: URLSearchParams) => {
  const text = query.toString();
  return text === "" ? path : `${path}?${text}`;
};

/** `GET /api/schedules` (US1). */
export function listSchedules(params: ListSchedulesQuery): Promise<ScheduleSummaryPage> {
  return request(withQuery(BASE, scheduleListQuery(params)), ScheduleSummaryPageSchema);
}

const schedulePath = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

/** The detail screen shows runs 20 at a time (spec Assumptions). */
export const RUNS_PAGE_SIZE = 20;

/** `GET /api/schedules/:id` (US2). */
export function getSchedule(id: string): Promise<ScheduleDetail> {
  return request(schedulePath(id), ScheduleDetailSchema);
}

/** `GET /api/schedules/:id/runs?page=&pageSize=20`. */
export function listRuns(id: string, page: number): Promise<RunViewPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(RUNS_PAGE_SIZE) });
  return request(withQuery(`${schedulePath(id)}/runs`, query), RunViewPageSchema);
}

export type LifecycleAction = "pause" | "resume" | "cancel";

function lifecycle(id: string, action: LifecycleAction): Promise<ScheduleSummary> {
  return request(`${schedulePath(id)}/${action}`, ScheduleSummarySchema, { method: "PATCH" });
}

export const pauseSchedule = (id: string) => lifecycle(id, "pause");
export const resumeSchedule = (id: string) => lifecycle(id, "resume");
export const cancelSchedule = (id: string) => lifecycle(id, "cancel");

/**
 * A create or push body as it travels: `scheduleAt` is an ISO string. The server validates it with
 * the contracts request schemas, as the form already did (research R6).
 */
export interface ScheduleRequestBody {
  readonly type: TaskType;
  readonly payload: Record<string, unknown>;
  readonly scheduleAt?: string;
  readonly cronExpr?: string;
  readonly timezone?: string;
  readonly maxAttempts?: number;
  readonly timeoutMs?: number;
}

export interface CreateResult {
  readonly schedule: ScheduleSummary;
  /** `true` when the key named an existing schedule (`200` + `Idempotent-Replayed: true`). */
  readonly replayed: boolean;
}

/** `POST /api/schedules` with the form's idempotency key (research R7). */
export async function createSchedule(
  body: ScheduleRequestBody,
  idempotencyKey: string,
): Promise<CreateResult> {
  const answer = await requestWithMeta(BASE, ScheduleSummarySchema, {
    method: "POST",
    json: body,
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
  });
  return {
    schedule: answer.body,
    replayed: answer.headers.get(IDEMPOTENT_REPLAYED_HEADER) === "true",
  };
}

/** A push body: the create body plus the caller's key and source. */
export interface PushRequestBody extends ScheduleRequestBody {
  readonly idempotencyKey: string;
  readonly source: string;
}

/**
 * `POST /api/schedules/push` once (research R11). Never throws for an answer, or for no answer:
 * every result becomes a `PushAnswer`, with the outcome read only from that answer (FR-056).
 */
export async function pushOnce(body: PushRequestBody, index: number): Promise<PushAnswer> {
  try {
    const answer = await requestWithMeta(`${BASE}/push`, ScheduleSummarySchema, {
      method: "POST",
      json: body,
    });
    const outcome = deriveOutcome(answer.status, answer.headers);
    return {
      index,
      httpStatus: answer.status,
      outcome,
      ...(outcome === "created" || outcome === "replayed" ? { scheduleId: answer.body.id } : {}),
      correlationId: answer.headers.get(CORRELATION_ID_HEADER) ?? "",
    };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        index,
        httpStatus: error.status,
        outcome: deriveOutcome(error.status, null, error.code),
        correlationId: error.correlationId ?? "",
        errorCode: error.code,
      };
    }
    // A 2xx body that does not match the contract: still an answer to show, never a crash.
    return { index, httpStatus: 0, outcome: "error", correlationId: "", errorCode: "UNKNOWN_ERROR" };
  }
}
