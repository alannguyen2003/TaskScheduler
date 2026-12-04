// 002 T059 — ListSchedules over the in-memory queries.
import { beforeEach, describe, expect, it } from "vitest";
import {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "../../testing/in-memory-schedule-store.js";
import { buildSchedule } from "../../testing/schedule-builders.js";
import { ListSchedules } from "./list-schedules.js";

let store: InMemoryScheduleStore;
let listSchedules: ListSchedules;

beforeEach(async () => {
  store = new InMemoryScheduleStore();
  listSchedules = new ListSchedules(new InMemoryScheduleQueries(store));
  const repository = new InMemoryScheduleRepository(store);
  for (let i = 0; i < 45; i += 1) {
    const { schedule, run } = buildSchedule({
      source: i % 3 === 0 ? "erp" : "crm",
      now: new Date(Date.UTC(2026, 11, 1, 0, i)),
    });
    await repository.insert(schedule, run);
  }
});

describe("ListSchedules", () => {
  it("AS1: answers page 2 of 20 with items 21–40 and the total 45", async () => {
    const page = await listSchedules.execute({
      filter: {},
      sort: "createdAt",
      page: { page: 2, pageSize: 20 },
    });

    expect(page).toMatchObject({ page: 2, pageSize: 20, total: 45 });
    expect(page.items).toHaveLength(20);
    expect(page.items[0]?.createdAt).toEqual(new Date(Date.UTC(2026, 11, 1, 0, 20)));
  });

  it("AS3: filters by source and counts only the matches", async () => {
    const page = await listSchedules.execute({
      filter: { source: "erp" },
      sort: "-createdAt",
      page: { page: 1, pageSize: 100 },
    });

    expect(page.total).toBe(15);
    expect(page.items.every((item) => item.source === "erp")).toBe(true);
  });

  it("answers an empty page with the right total past the end", async () => {
    const page = await listSchedules.execute({
      filter: {},
      sort: "-createdAt",
      page: { page: 99, pageSize: 20 },
    });

    expect(page).toEqual({ items: [], page: 99, pageSize: 20, total: 45 });
  });
});
