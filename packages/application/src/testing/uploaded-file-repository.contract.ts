import type { UploadedFileRecord, UploadedFileRepository } from "../ports/uploaded-file-repository.js";
import type { TestApi } from "./test-api.js";

export interface UploadedFileRepositoryHarness {
  /** A repository over an empty store. */
  readonly make: () => UploadedFileRepository | Promise<UploadedFileRepository>;
}

const ref = (n: number): string => `upl_${n.toString(16).padStart(32, "0")}`;

function record(n: number, overrides: Partial<UploadedFileRecord> = {}): UploadedFileRecord {
  return {
    fileRef: ref(n),
    originalName: `khách-hàng-${n}.csv`,
    sizeBytes: 100 + n,
    mimeType: "text/csv",
    sha256: n.toString(16).padStart(64, "a"),
    uploadedAt: new Date(Date.UTC(2026, 11, 5, 1, 2, 3, n)),
    ...overrides,
  };
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error ?? new Error("rejected with nothing");
  }
}

/** specs/004-task-handlers/contracts/ports.md#uploadedfilerepository. */
export function describeUploadedFileRepositoryContract(
  t: TestApi,
  label: string,
  harness: UploadedFileRepositoryHarness,
): void {
  t.describe(`UploadedFileRepository contract: ${label}`, () => {
    t.it("round trip: insertMany then findByRef returns each record as written", async () => {
      const repository = await harness.make();
      const files = [record(1), record(2, { mimeType: "application/json", sizeBytes: 0 })];

      await repository.insertMany(files);

      t.expect(await repository.findByRef(ref(1))).toEqual(files[0]);
      t.expect(await repository.findByRef(ref(2))).toEqual(files[1]);
    });

    t.it("returns null for an unknown reference", async () => {
      const repository = await harness.make();
      await repository.insertMany([record(3)]);

      t.expect(await repository.findByRef(ref(4))).toBe(null);
    });

    t.it("all or nothing: a batch with an already stored reference writes no row", async () => {
      const repository = await harness.make();
      await repository.insertMany([record(5)]);

      t.expect(
        await rejectionOf(repository.insertMany([record(6), record(5, { originalName: "other.csv" })])),
      ).toBeDefined();

      t.expect(await repository.findByRef(ref(6))).toBe(null);
      t.expect(await repository.findByRef(ref(5))).toEqual(record(5));
    });

    t.it("all or nothing: a batch that repeats a reference writes no row", async () => {
      const repository = await harness.make();

      t.expect(await rejectionOf(repository.insertMany([record(7), record(8), record(7)]))).toBeDefined();

      t.expect(await repository.findByRef(ref(7))).toBe(null);
      t.expect(await repository.findByRef(ref(8))).toBe(null);
    });
  });
}
