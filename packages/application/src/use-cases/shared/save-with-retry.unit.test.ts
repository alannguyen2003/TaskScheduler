import { Schedule, ScheduleChange } from "@sta/domain";
import { describe, expect, it } from "vitest";
import {
  ConcurrentModificationError,
  type SaveResult,
  type ScheduleRepository,
} from "../../ports/schedule-repository.js";
import { buildSchedule } from "../../testing/schedule-builders.js";
import { saveWithRetry } from "./save-with-retry.js";

const now = new Date("2026-12-04T10:30:00.000Z");

/** A repository whose `save` loses the race a set number of times, recording every call. */
function racingRepository(losses: number) {
  const saves: { version: number; expectedVersion: number }[] = [];
  let lost = 0;
  const repository: Pick<ScheduleRepository, "save"> = {
    save(schedule, _change, expectedVersion): Promise<SaveResult> {
      saves.push({ version: schedule.version, expectedVersion });
      if (lost < losses) {
        lost += 1;
        return Promise.reject(new ConcurrentModificationError(schedule.id));
      }
      return Promise.resolve({ skippedRunIds: ["skipped-run"] });
    },
  };
  return { repository, saves };
}

function loader() {
  const { schedule } = buildSchedule();
  const props = schedule.snapshot();
  let loads = 0;
  return {
    get loads() {
      return loads;
    },
    load: () => {
      loads += 1;
      return Promise.resolve(Schedule.rehydrate(props, []) as Schedule | null);
    },
  };
}

/** A decision that pauses the schedule: a non-empty change. */
const pause = (schedule: Schedule) => ({ kind: "paused" as const, change: schedule.pause(now) });

describe("saveWithRetry (003 research R3)", () => {
  it("saves the decision in round 1, conditional on the loaded version", async () => {
    const { repository, saves } = racingRepository(0);
    const source = loader();

    const outcome = await saveWithRetry({ repository, load: source.load, decide: pause });

    expect(outcome).toMatchObject({
      saved: true,
      decision: { kind: "paused" },
      skippedRunIds: ["skipped-run"],
    });
    expect(outcome?.schedule.status).toBe("paused");
    expect(saves).toEqual([{ version: 1, expectedVersion: 0 }]);
    expect(source.loads).toBe(1);
  });

  it("reloads and decides again after a ConcurrentModificationError", async () => {
    const { repository, saves } = racingRepository(2);
    const source = loader();
    const retried: number[] = [];

    const outcome = await saveWithRetry({
      repository,
      load: source.load,
      decide: pause,
      onRetry: (round) => retried.push(round),
    });

    expect(outcome?.saved).toBe(true);
    expect(saves).toHaveLength(3);
    expect(source.loads).toBe(3);
    expect(retried).toEqual([1, 2]);
  });

  it("throws after 3 lost rounds", async () => {
    const { repository, saves } = racingRepository(3);
    const source = loader();

    await expect(saveWithRetry({ repository, load: source.load, decide: pause })).rejects.toThrow(
      ConcurrentModificationError,
    );
    expect(saves).toHaveLength(3);
  });

  it("does not save an empty change and returns the decision", async () => {
    const { repository, saves } = racingRepository(0);
    const source = loader();

    const outcome = await saveWithRetry({
      repository,
      load: source.load,
      decide: () => ({ kind: "skip" as const, change: ScheduleChange.of({}) }),
    });

    expect(outcome).toMatchObject({ saved: false, decision: { kind: "skip" }, skippedRunIds: [] });
    expect(saves).toEqual([]);
  });

  it("returns null when the aggregate is gone, without deciding", async () => {
    const { repository } = racingRepository(0);
    let decided = false;

    const outcome = await saveWithRetry({
      repository,
      load: () => Promise.resolve(null),
      decide: (schedule) => {
        decided = true;
        return pause(schedule);
      },
    });

    expect(outcome).toBeNull();
    expect(decided).toBe(false);
  });

  it("lets errors other than a lost race through at once", async () => {
    const source = loader();
    const repository: Pick<ScheduleRepository, "save"> = {
      save: () => Promise.reject(new Error("db down")),
    };

    await expect(saveWithRetry({ repository, load: source.load, decide: pause })).rejects.toThrow("db down");
    expect(source.loads).toBe(1);
  });
});
