// 005 T017 — data-model §4, research R5: each address parameter checked on its own.
import { describe, expect, it } from "vitest";
import { DEFAULT_LIST_PARAMS, parseListParams, toSearchParams, withFilter } from "./list-params";

const parse = (query: string) => parseListParams(new URLSearchParams(query));

describe("parseListParams", () => {
  it("gives the defaults for an empty address", () => {
    expect(parse("")).toEqual(DEFAULT_LIST_PARAMS);
    expect(DEFAULT_LIST_PARAMS).toEqual({ sort: "-createdAt", page: 1, pageSize: 20 });
  });

  it("parses each parameter on its own", () => {
    expect(
      parse("status=paused&type=EMAIL&lastRunStatus=failed&source=erp&sort=nextRunAt&page=3&pageSize=50"),
    ).toEqual({
      status: "paused",
      type: "EMAIL",
      lastRunStatus: "failed",
      source: "erp",
      sort: "nextRunAt",
      page: 3,
      pageSize: 50,
    });
  });

  it("drops an invalid value and keeps the valid ones", () => {
    expect(parse("status=bogus&type=EMAIL&page=0&sort=up&source=a b&lastRunStatus=x")).toEqual({
      ...DEFAULT_LIST_PARAMS,
      type: "EMAIL",
    });
    expect(parse("page=2.5").page).toBe(1);
    expect(parse("page=-1").page).toBe(1);
  });

  it("accepts only page sizes 10, 20, 50 and 100", () => {
    expect(parse("pageSize=10").pageSize).toBe(10);
    expect(parse("pageSize=100").pageSize).toBe(100);
    expect(parse("pageSize=30").pageSize).toBe(20);
    expect(parse("pageSize=1000").pageSize).toBe(20);
  });
});

describe("toSearchParams", () => {
  it("leaves defaults out", () => {
    expect(toSearchParams(DEFAULT_LIST_PARAMS).toString()).toBe("");
  });

  it("writes every non-default value", () => {
    const query = toSearchParams({ ...DEFAULT_LIST_PARAMS, status: "active", page: 2, sort: "nextRunAt" });

    expect(Object.fromEntries(query)).toEqual({ status: "active", sort: "nextRunAt", page: "2" });
  });

  it("round-trips through parseListParams", () => {
    const params = {
      status: "paused",
      type: "FILE_READ",
      sort: "-nextRunAt",
      page: 4,
      pageSize: 10,
    } as const;

    expect(parseListParams(toSearchParams(params))).toEqual(params);
  });
});

describe("withFilter", () => {
  it("applies the change and goes back to page 1", () => {
    expect(withFilter({ ...DEFAULT_LIST_PARAMS, page: 3 }, { status: "paused" })).toEqual({
      ...DEFAULT_LIST_PARAMS,
      status: "paused",
      page: 1,
    });
  });

  it("removes a filter set to undefined", () => {
    const next = withFilter({ ...DEFAULT_LIST_PARAMS, type: "EMAIL", page: 2 }, { type: undefined });

    expect(next).toEqual(DEFAULT_LIST_PARAMS);
    expect("type" in next).toBe(false);
  });
});
