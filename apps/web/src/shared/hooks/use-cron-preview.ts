import { useQuery } from "@tanstack/react-query";
import type { CronPreviewResponse } from "@sta/contracts";
import { ApiError } from "@/services/api-error";
import { previewCron } from "@/services/cron.service";
import { cronKeys } from "@/services/query-keys";

export type CronPreviewState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly preview: CronPreviewResponse }
  /** The system refused the rule: submission is blocked (data-model §3.4). */
  | { readonly kind: "invalid"; readonly reason: string; readonly error: ApiError }
  /** The preview could not be obtained: a notice only, submission is allowed (FR-034a). */
  | { readonly kind: "unavailable"; readonly error: unknown };

const hasFiveFields = (expr: string) => expr.trim().split(/\s+/).filter(Boolean).length === 5;

/** Plain words for a refused rule (the same reasons create answers). */
export function cronRefusalReason(error: ApiError): string {
  const detail = error.details?.find((d) => d.path === "cronExpr" || d.path === "timezone");
  if (error.code === "INVALID_CRON_EXPRESSION") {
    return detail?.message === "no future occurrence" ? "This rule never fires" : "This rule cannot be read";
  }
  if (detail?.path === "timezone") return "Choose a valid timezone";
  return detail ? `The rule ${detail.message}` : error.message;
}

const isRefusal = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  (error.code === "INVALID_CRON_EXPRESSION" || error.code === "VALIDATION_ERROR");

/**
 * The system's preview of a cron rule (research R10). The key holds the rule and zone, so an
 * answer for an older rule is never shown (FR-034a). Pass a debounced rule from forms.
 */
export function useCronPreview(input: {
  readonly cronExpr: string;
  readonly timezone: string;
  readonly enabled: boolean;
  readonly count?: number;
}): CronPreviewState {
  const count = input.count ?? 5;
  const expr = input.cronExpr.trim();
  const enabled = input.enabled && hasFiveFields(expr) && input.timezone !== "";
  const query = useQuery({
    queryKey: cronKeys.preview(expr, input.timezone, count),
    queryFn: () => previewCron(expr, input.timezone, count),
    enabled,
    // Occurrences depend on "now"; a minute-old answer is still useful while typing.
    staleTime: 60_000,
    retry: false,
  });

  if (!enabled) return { kind: "idle" };
  if (query.data !== undefined && !query.isError) return { kind: "ready", preview: query.data };
  if (query.isError) {
    return isRefusal(query.error)
      ? { kind: "invalid", reason: cronRefusalReason(query.error), error: query.error }
      : { kind: "unavailable", error: query.error };
  }
  return { kind: "loading" };
}
