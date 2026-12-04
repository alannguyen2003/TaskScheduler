// 002 T059 — GetSchedule.
import { ScheduleNotFoundError } from "@sta/domain";
import { describe, expect, it } from "vitest";
import {
  InMemoryScheduleQueries,
  InMemoryScheduleRepository,
  InMemoryScheduleStore,
} from "../../testing/in-memory-schedule-store.js";
import { buildSchedule, nextTestId, SAMPLE_PAYLOADS } from "../../testing/schedule-builders.js";
import { GetSchedule } from "./get-schedule.js";

describe("GetSchedule", () => {
  it("AS6: answers the summary, the payload and the latest runs", async () => {
    const store = new InMemoryScheduleStore();
    const { schedule, run } = buildSchedule({ type: "EMAIL" });
    await new InMemoryScheduleRepository(store).insert(schedule, run);

    const detail = await new GetSchedule(new InMemoryScheduleQueries(store)).execute({ id: schedule.id });

    expect(detail.id).toBe(schedule.id);
    expect(detail.payload).toEqual(SAMPLE_PAYLOADS.EMAIL);
    expect(detail.latestRuns.map((r) => r.id)).toEqual([run.id]);
  });

  it("AS8: refuses an unknown id with SCHEDULE_NOT_FOUND", async () => {
    const getSchedule = new GetSchedule(new InMemoryScheduleQueries(new InMemoryScheduleStore()));

    await expect(getSchedule.execute({ id: nextTestId() })).rejects.toThrow(ScheduleNotFoundError);
  });
});
