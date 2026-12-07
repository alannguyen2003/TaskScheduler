// 006 T035 — filter chips and the "More filters" count (data-model §3.1).
import { describe, expect, it } from "vitest";
import { filterChips, moreFiltersCount } from "./filter-chips";
import { DEFAULT_LIST_PARAMS, type ListParams } from "./list-params";

const params = (overrides: Partial<ListParams>): ListParams => ({ ...DEFAULT_LIST_PARAMS, ...overrides });

describe("filterChips", () => {
  it("has no chip for the default view", () => {
    expect(filterChips(DEFAULT_LIST_PARAMS)).toEqual([]);
  });

  it("names a status chip and how to clear it", () => {
    expect(filterChips(params({ status: "paused" }))).toEqual([
      { key: "status", label: "Status", value: "Paused", clear: { status: undefined } },
    ]);
  });

  it("shows type, last run and source in plain words", () => {
    expect(filterChips(params({ type: "EMAIL" }))[0]).toMatchObject({ label: "Type", value: "Email" });
    expect(filterChips(params({ lastRunStatus: "failed" }))[0]).toMatchObject({
      label: "Last run",
      value: "Failed",
    });
    expect(filterChips(params({ source: "erp" }))[0]).toMatchObject({ label: "Source", value: "erp" });
  });

  it("shows a non-default sort and page size, cleared back to the defaults", () => {
    expect(filterChips(params({ sort: "nextRunAt" }))).toEqual([
      { key: "sort", label: "Sort", value: "Next run, soonest", clear: { sort: "-createdAt" } },
    ]);
    expect(filterChips(params({ pageSize: 50 }))).toEqual([
      { key: "pageSize", label: "Page size", value: "50", clear: { pageSize: 20 } },
    ]);
  });

  it("orders chips status, type, last run, source, sort, page size", () => {
    const chips = filterChips(
      params({
        pageSize: 50,
        sort: "nextRunAt",
        source: "erp",
        lastRunStatus: "failed",
        type: "EMAIL",
        status: "active",
      }),
    );
    expect(chips.map((chip) => chip.key)).toEqual([
      "status",
      "type",
      "lastRunStatus",
      "source",
      "sort",
      "pageSize",
    ]);
  });
});

describe("moreFiltersCount", () => {
  it("counts only the values inside More filters", () => {
    expect(moreFiltersCount(DEFAULT_LIST_PARAMS)).toBe(0);
    expect(moreFiltersCount(params({ source: "erp" }))).toBe(0);
    expect(moreFiltersCount(params({ status: "paused" }))).toBe(0);
    expect(moreFiltersCount(params({ type: "EMAIL" }))).toBe(1);
    expect(moreFiltersCount(params({ lastRunStatus: "failed" }))).toBe(1);
    expect(moreFiltersCount(params({ sort: "nextRunAt" }))).toBe(1);
    expect(moreFiltersCount(params({ pageSize: 50 }))).toBe(1);
    expect(moreFiltersCount(params({ type: "EMAIL", pageSize: 50 }))).toBe(2);
  });
});
