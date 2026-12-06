// 005 T027 — contracts/http-cron-preview.md: the preview query and answer.
import { describe, expect, it } from "vitest";
import { CronPreviewQuerySchema, CronPreviewResponseSchema } from "./cron-preview.js";

const paths = (input: unknown) => {
  const result = CronPreviewQuerySchema.safeParse(input);
  // Distinct paths: an empty rule fails both the length and the field-count rule, as on create.
  return result.success ? [] : [...new Set(result.error.issues.map((issue) => issue.path.join(".")))];
};

describe("CronPreviewQuerySchema", () => {
  it("requires cronExpr with exactly 5 fields", () => {
    expect(paths({})).toEqual(["cronExpr"]);
    expect(paths({ cronExpr: "" })).toEqual(["cronExpr"]);
    expect(paths({ cronExpr: "0 8 * *" })).toEqual(["cronExpr"]);
    expect(paths({ cronExpr: "0 8 * * 1-5 *" })).toEqual(["cronExpr"]);
    expect(paths({ cronExpr: "x".repeat(101) })).toContain("cronExpr");
    expect(paths({ cronExpr: "0 8 * * 1-5" })).toEqual([]);
  });

  it("accepts an optional IANA timezone and refuses others", () => {
    expect(CronPreviewQuerySchema.parse({ cronExpr: "0 8 * * *" }).timezone).toBeUndefined();
    expect(CronPreviewQuerySchema.parse({ cronExpr: "0 8 * * *", timezone: "Europe/Berlin" }).timezone).toBe(
      "Europe/Berlin",
    );
    const result = CronPreviewQuerySchema.safeParse({ cronExpr: "0 8 * * *", timezone: "Mars/Base" });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ["timezone"],
      message: "must be an IANA timezone name",
    });
  });

  it("coerces count from the query string, 1–10, default 5", () => {
    expect(CronPreviewQuerySchema.parse({ cronExpr: "0 8 * * *" }).count).toBe(5);
    expect(CronPreviewQuerySchema.parse({ cronExpr: "0 8 * * *", count: "10" }).count).toBe(10);
    expect(paths({ cronExpr: "0 8 * * *", count: "0" })).toEqual(["count"]);
    expect(paths({ cronExpr: "0 8 * * *", count: "11" })).toEqual(["count"]);
    expect(paths({ cronExpr: "0 8 * * *", count: "2.5" })).toEqual(["count"]);
    expect(paths({ cronExpr: "0 8 * * *", count: "abc" })).toEqual(["count"]);
  });

  it("refuses unknown keys", () => {
    expect(paths({ cronExpr: "0 8 * * *", tz: "UTC" })).toEqual([""]);
  });
});

describe("CronPreviewResponseSchema", () => {
  it("accepts the documented example", () => {
    expect(
      CronPreviewResponseSchema.parse({
        cronExpr: "0 8 * * 1-5",
        timezone: "Asia/Ho_Chi_Minh",
        description: "At 08:00, Monday through Friday",
        occurrences: [
          "2026-12-07T01:00:00.000Z",
          "2026-12-08T01:00:00.000Z",
          "2026-12-09T01:00:00.000Z",
          "2026-12-10T01:00:00.000Z",
          "2026-12-11T01:00:00.000Z",
        ],
      }).occurrences,
    ).toHaveLength(5);
  });

  it("refuses a local time and an empty description", () => {
    const base = { cronExpr: "0 8 * * *", timezone: "UTC", description: "x", occurrences: [] };
    expect(
      CronPreviewResponseSchema.safeParse({ ...base, occurrences: ["2026-12-07T01:00:00"] }).success,
    ).toBe(false);
    expect(CronPreviewResponseSchema.safeParse({ ...base, description: "" }).success).toBe(false);
  });
});
