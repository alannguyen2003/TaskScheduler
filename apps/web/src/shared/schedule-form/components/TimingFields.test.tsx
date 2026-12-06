// 005 T058 — FR-033, FR-034, FR-034a, research R10: timing choice and the live cron preview.
import type { CronPreviewResponse } from "@sta/contracts";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/api-error";
import { previewCron } from "@/services/cron.service";
import { browserZone } from "@/shared/lib/time";
import { advanceTimers, flushTimers } from "@/test/render";
import { renderScheduleForm, validEmailValues } from "@/test/schedule-form-harness";
import { TimingFields } from "./TimingFields";

vi.mock("@/services/cron.service", () => ({ previewCron: vi.fn() }));
const preview = vi.mocked(previewCron);

const NOW = new Date("2027-01-04T00:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  preview.mockReset();
});

function answer(cronExpr: string, timezone: string, description: string): CronPreviewResponse {
  return {
    cronExpr,
    timezone,
    description,
    occurrences: Array.from({ length: 5 }, (_, i) =>
      new Date(NOW.getTime() + (i + 1) * 86_400_000).toISOString(),
    ),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderRecurring() {
  const view = renderScheduleForm(<TimingFields />, { values: validEmailValues(NOW) });
  fireEvent.click(screen.getByRole("radio", { name: "Recurring" }));
  await flushTimers();
  return view;
}

const typeRule = (value: string) => fireEvent.change(screen.getByLabelText("Rule"), { target: { value } });

async function submit() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
  });
  await flushTimers();
}

describe("TimingFields", () => {
  it("asks once, 400 ms after the last keystroke, and never while typing", async () => {
    preview.mockImplementation((expr, tz) =>
      Promise.resolve(answer(expr, tz, "At 08:00, Monday through Friday")),
    );
    await renderRecurring();

    for (const partial of ["0", "0 8", "0 8 * *", "0 8 * * 1", "0 8 * * 1-5"]) {
      typeRule(partial);
      await advanceTimers(100);
    }
    expect(preview).not.toHaveBeenCalled();

    await advanceTimers(300);
    expect(preview).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledWith("0 8 * * 1-5", "Asia/Ho_Chi_Minh", 5);
  });

  it("shows Calculating…, then the description and 5 times with both zones named", async () => {
    const pending = deferred<CronPreviewResponse>();
    preview.mockReturnValue(pending.promise);
    await renderRecurring();
    fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "America/New_York" } });

    typeRule("0 8 * * 1-5");
    await advanceTimers(400);
    expect(screen.getByText("Calculating…")).toBeInTheDocument();

    await act(async () =>
      pending.resolve(answer("0 8 * * 1-5", "America/New_York", "At 08:00, Monday through Friday")),
    );
    await flushTimers();

    const region = screen.getByRole("region", { name: "Preview" });
    expect(within(region).getByText("At 08:00, Monday through Friday")).toBeInTheDocument();
    expect(within(region).getAllByRole("listitem")).toHaveLength(5);
    expect(within(region).getByText(new RegExp(`Your time \\(${browserZone()}\\)`))).toBeInTheDocument();
    expect(within(region).getByText(/America\/New_York/)).toBeInTheDocument();
  });

  it("never shows an answer for a rule that has since changed (FR-034a)", async () => {
    const first = deferred<CronPreviewResponse>();
    preview.mockReturnValueOnce(first.promise);
    preview.mockImplementation((expr, tz) => Promise.resolve(answer(expr, tz, "Every 15 minutes")));
    await renderRecurring();

    typeRule("0 8 * * 1-5");
    await advanceTimers(400);
    typeRule("*/15 * * * *");
    expect(screen.getByText("Calculating…")).toBeInTheDocument();
    await advanceTimers(400);
    await act(async () =>
      first.resolve(answer("0 8 * * 1-5", "Asia/Ho_Chi_Minh", "At 08:00, Monday through Friday")),
    );
    await flushTimers();

    expect(screen.getByText("Every 15 minutes")).toBeInTheDocument();
    expect(screen.queryByText("At 08:00, Monday through Friday")).not.toBeInTheDocument();
  });

  it("explains a refused rule and blocks submission", async () => {
    preview.mockRejectedValue(
      new ApiError(400, "INVALID_CRON_EXPRESSION", "invalid", [
        { path: "cronExpr", message: "no future occurrence" },
      ]),
    );
    const { onSubmit } = await renderRecurring();

    typeRule("0 0 31 2 *");
    await advanceTimers(400);
    expect(screen.getByRole("region", { name: "Preview" })).toHaveTextContent("This rule never fires");

    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Rule")).toHaveAttribute("aria-invalid", "true");
  });

  it("says the preview is unavailable when unreachable, and still allows submission", async () => {
    preview.mockRejectedValue(new ApiError(0, "NETWORK_ERROR", "unreachable"));
    const { onSubmit } = await renderRecurring();

    typeRule("0 8 * * 1-5");
    await advanceTimers(400);
    expect(screen.getByText(/Preview unavailable/)).toBeInTheDocument();

    await submit();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSubmit.mock.calls[0]?.[0].timing).toMatchObject({ kind: "cron", cronExpr: "0 8 * * 1-5" });
  });

  it("lists Asia/Ho_Chi_Minh first and selects it by default", async () => {
    await renderRecurring();

    const select = screen.getByLabelText("Timezone");
    expect(within(select).getAllByRole("option")[0]).toHaveTextContent("Asia/Ho_Chi_Minh");
    expect(select).toHaveValue("Asia/Ho_Chi_Minh");
  });

  it("refuses a one-off time in the past", async () => {
    const { onSubmit } = renderScheduleForm(<TimingFields />, { values: validEmailValues(NOW) });

    fireEvent.change(screen.getByLabelText("Run at"), { target: { value: "2027-01-01T08:00" } });
    await submit();

    expect(screen.getByText("Choose a time in the future")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
