import type { JsonObject } from "@sta/domain";
import type {
  ImportedRecordRepository,
  ReplaceForAttemptInput,
  ReplaceOutcome,
  StoredImportedRow,
} from "../ports/imported-record-repository.js";

interface StoredRun {
  readonly attempt: number;
  readonly rows: readonly StoredImportedRow[];
}

const copyOf = (data: JsonObject): JsonObject => JSON.parse(JSON.stringify(data)) as JsonObject;

/**
 * `ImportedRecordRepository` in memory, with the Prisma adapter's rules (research R8): calls for
 * one run are serialised, a lower attempt than the stored one is `superseded`, and the signal is
 * checked just before the rows replace the old ones.
 */
export class InMemoryImportedRecords implements ImportedRecordRepository {
  readonly #runs = new Map<string, StoredRun>();
  readonly #locks = new Map<string, Promise<void>>();
  /** Every call, in order, for assertions. */
  readonly calls: ReplaceForAttemptInput[] = [];
  /** Make the next call reject (e.g. a database fault). */
  failNext: Error | undefined;

  async replaceForAttempt(input: ReplaceForAttemptInput, signal: AbortSignal): Promise<ReplaceOutcome> {
    signal.throwIfAborted();
    this.calls.push(input);
    const failure = this.failNext;
    this.failNext = undefined;
    if (failure !== undefined) throw failure;
    const previous = this.#locks.get(input.runId) ?? Promise.resolve();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    this.#locks.set(
      input.runId,
      previous.then(() => held),
    );
    await previous;
    try {
      const current = this.#runs.get(input.runId);
      if (current !== undefined && current.attempt > input.attempt) return "superseded";
      const rows = input.rows.map((row) => ({ ...row, data: copyOf(row.data), attempt: input.attempt }));
      // The write takes a moment, as a database insert would; an abort meanwhile rolls it back.
      await new Promise((resolve) => setTimeout(resolve, 0));
      signal.throwIfAborted();
      this.#runs.set(input.runId, { attempt: input.attempt, rows });
      return "stored";
    } finally {
      release();
    }
  }

  findByRun(runId: string): Promise<StoredImportedRow[]> {
    const rows = this.#runs.get(runId)?.rows ?? [];
    return Promise.resolve(rows.map((row) => ({ ...row, data: copyOf(row.data) })));
  }
}
