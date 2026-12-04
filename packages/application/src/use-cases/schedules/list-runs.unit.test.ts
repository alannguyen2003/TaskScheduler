// 002 T059 — ListRuns.
import { ScheduleNotFoundError } from "@sta/domain";
import { describe, expect, it } from "vitest";
import {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "../../testing/in-memory-schedule-store.js";
import { buildRunProps, buildSchedule, nextTestId } from "../../testing/schedule-builders.js";
import { ListRuns } from "./list-runs.js";

describe("ListRuns", () => {
  it("AS7: pages runs newest first, each with its (empty) attempts", async () => {
    const store = new InMemoryScheduleStore();
    const { schedule, run } = buildSchedule({ firstDueAt: new Date("2026-12-10T00:00:00.000Z") });
    await new InMemoryScheduleRepository(store).insert(schedule, run);
    store.seedRun(buildRunProps(schedule.id, new Date("2026-12-01T00:00:00.000Z"), "cancelled"));

    const page = await new ListRuns(new InMemoryScheduleQueries(store)).execute({
      scheduleId: schedule.id,
      page: { page: 1, pageSize: 1 },
    });

    expect(page).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    expect(page.items.map((r) => [r.id, r.attempts])).toEqual([[run.id, []]]);
  });

  it("AS8: refuses an unknown schedule with SCHEDULE_NOT_FOUND", async () => {
    const listRuns = new ListRuns(new InMemoryScheduleQueries(new InMemoryScheduleStore()));

    await expect(
      listRuns.execute({ scheduleId: nextTestId(), page: { page: 1, pageSize: 20 } }),
    ).rejects.toThrow(ScheduleNotFoundError);
  });
});
