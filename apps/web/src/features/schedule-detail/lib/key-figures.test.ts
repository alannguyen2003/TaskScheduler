// 006 T056 — detail key figures (data-model §3.4, research R10).
import { describe, expect, it } from "vitest";
import { detail, runSummary, uuid } from "@/test/fixtures";
import { keyFigures } from "./key-figures";

const NOW = new Date("2027-03-04T10:00:00Z");
const inMs = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

describe("keyFigures", () => {
  it("shows the next run relative to now, with its exact instant", () => {
    const iso = inMs(5 * 60_000);
    expect(keyFigures(detail({ nextRunAt: iso }), 0, NOW).nextRun).toEqual({ text: "in 5 min", iso });
  });

  it("says when there is no upcoming run", () => {
    expect(keyFigures(detail({ nextRunAt: null }), 0, NOW).nextRun).toEqual({ text: "No upcoming run" });
  });

  it("shows the latest run's status, or that there is none", () => {
    const failed = detail({ latestRuns: [runSummary({ status: "failed" })] });
    expect(keyFigures(failed, 1, NOW).lastRun).toEqual({ status: "failed" });
    expect(keyFigures(detail({ latestRuns: [] }), 0, NOW).lastRun).toEqual({ text: "No run yet" });
  });

  it("counts runs, singular and plural, and waits for the count", () => {
    expect(keyFigures(detail(), 1, NOW).runs).toEqual({ text: "1 run" });
    expect(keyFigures(detail(), 12, NOW).runs).toEqual({ text: "12 runs" });
    expect(keyFigures(detail(), undefined, NOW).runs).toEqual({ loading: true });
  });

  it("restates the retry policy in one line", () => {
    expect(keyFigures(detail({ maxAttempts: 5, timeoutMs: 20_000 }), 0, NOW).retry).toEqual({
      text: "5 attempts · 20 s timeout",
    });
  });

  it("never repeats a definition row's text", () => {
    const schedule = detail({ id: uuid(9), maxAttempts: 5, timeoutMs: 20_000, nextRunAt: inMs(60_000) });
    const texts = Object.values(keyFigures(schedule, 3, NOW)).flatMap((figure) =>
      "text" in figure ? [figure.text] : [],
    );

    for (const forbidden of ["5", "20 000 ms", uuid(9)]) expect(texts).not.toContain(forbidden);
  });
});
