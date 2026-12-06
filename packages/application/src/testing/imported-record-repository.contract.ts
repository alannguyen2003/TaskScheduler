import type {
  ImportedRecordRepository,
  ImportedRow,
  StoredImportedRow,
} from "../ports/imported-record-repository.js";
import type { TestApi } from "./test-api.js";

export interface ImportedRecordRepositoryHarness {
  readonly make: () => ImportedRecordRepository | Promise<ImportedRecordRepository>;
  /** The id of a new run rows can be stored for (a real `task_runs` row for a database). */
  readonly newRun: () => Promise<string>;
}

function rows(sourceFile: string, count: number, dataset: string | null = "customers"): ImportedRow[] {
  return Array.from({ length: count }, (_, index) => ({
    sourceFile,
    rowNumber: index + 1,
    dataset,
    data: {
      name: `${sourceFile} row ${index + 1}`,
      amount: index,
      nested: { ok: true, list: [1, "two", null] },
    },
  }));
}

const stored = (attempt: number, list: readonly ImportedRow[]): StoredImportedRow[] =>
  list.map((row) => ({ ...row, attempt }));

const signal = (): AbortSignal => new AbortController().signal;

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error ?? new Error("rejected with nothing");
  }
}

/** specs/004-task-handlers/contracts/ports.md#importedrecordrepository (R1–R5, research R8). */
export function describeImportedRecordRepositoryContract(
  t: TestApi,
  label: string,
  harness: ImportedRecordRepositoryHarness,
): void {
  t.describe(`ImportedRecordRepository contract: ${label}`, () => {
    t.it("R1: after stored, findByRun returns exactly the rows, all with the attempt", async () => {
      const repository = await harness.make();
      const runId = await harness.newRun();
      const written = [
        ...rows("upl_00000000000000000000000000000001", 3),
        ...rows("imports/orders.json", 2, null),
      ];

      t.expect(await repository.replaceForAttempt({ runId, attempt: 1, rows: written }, signal())).toBe(
        "stored",
      );

      t.expect(await repository.findByRun(runId)).toEqual(stored(1, written));
    });

    t.it("R1: storing no rows is allowed, and another run's rows are separate", async () => {
      const repository = await harness.make();
      const [empty, other] = [await harness.newRun(), await harness.newRun()];

      await repository.replaceForAttempt({ runId: other, attempt: 1, rows: rows("a.csv", 2) }, signal());
      t.expect(await repository.replaceForAttempt({ runId: empty, attempt: 1, rows: [] }, signal())).toBe(
        "stored",
      );

      t.expect(await repository.findByRun(empty)).toEqual([]);
      t.expect(await repository.findByRun(other)).toHaveLength(2);
    });

    t.it("R2: a higher attempt replaces every earlier row; the same attempt replaces too", async () => {
      const repository = await harness.make();
      const runId = await harness.newRun();
      await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("a.csv", 4) }, signal());

      t.expect(
        await repository.replaceForAttempt({ runId, attempt: 2, rows: rows("b.csv", 2) }, signal()),
      ).toBe("stored");
      t.expect(await repository.findByRun(runId)).toEqual(stored(2, rows("b.csv", 2)));

      t.expect(
        await repository.replaceForAttempt({ runId, attempt: 2, rows: rows("c.csv", 1) }, signal()),
      ).toBe("stored");
      t.expect(await repository.findByRun(runId)).toEqual(stored(2, rows("c.csv", 1)));
    });

    t.it("R3: a lower attempt after a higher one is superseded and changes nothing", async () => {
      const repository = await harness.make();
      const runId = await harness.newRun();
      await repository.replaceForAttempt({ runId, attempt: 3, rows: rows("late.csv", 2) }, signal());

      t.expect(
        await repository.replaceForAttempt({ runId, attempt: 2, rows: rows("early.csv", 5) }, signal()),
      ).toBe("superseded");

      t.expect(await repository.findByRun(runId)).toEqual(stored(3, rows("late.csv", 2)));
    });

    t.it("R4: two concurrent calls for one run leave the rows of exactly one call", async () => {
      const repository = await harness.make();
      const runId = await harness.newRun();
      const x = rows("x.csv", 50);
      const y = rows("y.csv", 50);

      const outcomes = await Promise.all([
        repository.replaceForAttempt({ runId, attempt: 1, rows: x }, signal()),
        repository.replaceForAttempt({ runId, attempt: 1, rows: y }, signal()),
      ]);

      t.expect(outcomes).toEqual(["stored", "stored"]);
      const result = await repository.findByRun(runId);
      const sources = new Set(result.map((row) => row.sourceFile));
      t.expect(sources.size).toBe(1);
      t.expect(result).toEqual(stored(1, sources.has("x.csv") ? x : y));
    });

    t.it(
      "R5: a signal aborted when the call is made rejects with its reason and changes nothing",
      async () => {
        const repository = await harness.make();
        const runId = await harness.newRun();
        await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("kept.csv", 2) }, signal());
        const controller = new AbortController();
        const reason = new Error("attempt timed out");
        controller.abort(reason);

        t.expect(
          await rejectionOf(
            repository.replaceForAttempt({ runId, attempt: 2, rows: rows("new.csv", 3) }, controller.signal),
          ),
        ).toBe(reason);

        t.expect(await repository.findByRun(runId)).toEqual(stored(1, rows("kept.csv", 2)));
      },
    );

    t.it("R5: a signal aborted while the rows are being written rejects and changes nothing", async () => {
      const repository = await harness.make();
      const runId = await harness.newRun();
      await repository.replaceForAttempt({ runId, attempt: 1, rows: rows("kept.csv", 2) }, signal());
      const controller = new AbortController();
      const reason = new Error("attempt timed out");

      const writing = rejectionOf(
        repository.replaceForAttempt({ runId, attempt: 2, rows: rows("big.csv", 3000) }, controller.signal),
      );
      controller.abort(reason);

      t.expect(await writing).toBe(reason);
      t.expect(await repository.findByRun(runId)).toEqual(stored(1, rows("kept.csv", 2)));
    });
  });
}
