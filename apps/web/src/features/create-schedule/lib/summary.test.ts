// 006 T044 — the create summary (data-model §3.3, research R9).
import { describe, expect, it } from "vitest";
import { ApiError } from "@/services/api-error";
import type { CronPreviewState } from "@/shared/hooks/use-cron-preview";
import { taskTypePresentation } from "@/shared/lib/presentation";
import { formatInstant, localInputToIso } from "@/shared/lib/time";
import type { ScheduleFormValues } from "@/shared/schedule-form/form-values";
import { validEmailValues } from "@/test/schedule-form-harness";
import { summarizeForm } from "./summary";

const NOW = new Date("2027-03-04T10:00:00Z");
const IDLE: CronPreviewState = { kind: "idle" };

function cron(values: ScheduleFormValues, cronExpr = "0 8 * * 1-5"): ScheduleFormValues {
  return { ...values, timing: { ...values.timing, kind: "cron", cronExpr, timezone: "Asia/Ho_Chi_Minh" } };
}

describe("summarizeForm — type", () => {
  it("names the type and says what it does", () => {
    const summary = summarizeForm(validEmailValues(NOW), IDLE);

    expect(summary.type.name).toBe("Email");
    expect(summary.type.description).toBe(taskTypePresentation("EMAIL").description);
    expect(summary.type.icon).toBeDefined();
  });
});

describe("summarizeForm — once", () => {
  it("restates the chosen time", () => {
    const values = validEmailValues(NOW);
    const summary = summarizeForm(values, IDLE);
    const iso = localInputToIso(values.timing.localDateTime) as string;

    expect(summary.timing).toEqual({ kind: "once", text: `Once, on ${formatInstant(iso)}` });
    expect(summary.timing.kind === "once" && summary.timing.text.startsWith("Once, on ")).toBe(true);
  });

  it("asks for a time when there is none", () => {
    const values = validEmailValues(NOW);
    const summary = summarizeForm({ ...values, timing: { ...values.timing, localDateTime: "" } }, IDLE);

    expect(summary.timing).toEqual({ kind: "once", text: "Choose a date and time" });
  });
});

describe("summarizeForm — recurring", () => {
  const occurrences = [1, 2, 3, 4, 5].map((day) => `2027-03-0${day + 4}T01:00:00.000Z`);

  it("shows the description and the first three runs when the preview is ready", () => {
    const preview: CronPreviewState = {
      kind: "ready",
      preview: {
        cronExpr: "0 8 * * 1-5",
        timezone: "Asia/Ho_Chi_Minh",
        description: "At 08:00, Monday through Friday",
        occurrences,
      },
    };

    expect(summarizeForm(cron(validEmailValues(NOW)), preview).timing).toEqual({
      kind: "cron",
      rule: "0 8 * * 1-5",
      timezone: "Asia/Ho_Chi_Minh",
      status: "ready",
      description: "At 08:00, Monday through Friday",
      next: occurrences.slice(0, 3),
    });
  });

  it.each([
    [{ kind: "loading" } as CronPreviewState, "loading"],
    [
      {
        kind: "invalid",
        reason: "This rule cannot be read",
        error: new ApiError(400, "INVALID_CRON_EXPRESSION", "bad"),
      } as CronPreviewState,
      "invalid",
    ],
    [{ kind: "unavailable", error: new Error("down") } as CronPreviewState, "unavailable"],
    [IDLE, "idle"],
  ])("reports the preview state %#", (preview, status) => {
    const timing = summarizeForm(cron(validEmailValues(NOW)), preview).timing;

    expect(timing.kind === "cron" && timing.status).toBe(status);
  });
});

describe("summarizeForm — advanced", () => {
  const withAdvanced = (maxAttempts: string, timeoutMs: string) => ({
    ...validEmailValues(NOW),
    advanced: { maxAttempts, timeoutMs },
  });

  it("says the defaults apply when both are empty", () => {
    expect(summarizeForm(withAdvanced("", ""), IDLE).advanced).toBe("System defaults");
  });

  it("restates both values in plain words", () => {
    expect(summarizeForm(withAdvanced("5", "20000"), IDLE).advanced).toBe("Up to 5 attempts · 20 s timeout");
  });

  it("restates one value and the default for the other", () => {
    expect(summarizeForm(withAdvanced("5", ""), IDLE).advanced).toBe("Up to 5 attempts · default timeout");
    expect(summarizeForm(withAdvanced("", "1500"), IDLE).advanced).toBe("Default attempts · 1.5 s timeout");
  });
});

describe("summarizeForm — purity", () => {
  it("never changes the values it reads", () => {
    const values = cron(validEmailValues(NOW));
    const before = structuredClone(values);

    summarizeForm(values, { kind: "loading" });

    expect(values).toEqual(before);
  });
});
