import type {
  ImportedRecordRepository,
  ReplaceForAttemptInput,
  ReplaceOutcome,
  StoredImportedRow,
} from "@sta/application";
import type { JsonObject } from "@sta/domain";
import type { PrismaClient } from "./generated/client.js";

/** Rows per INSERT (research R8). */
const CHUNK_ROWS = 1000;
/** The import timeout ceiling, so Prisma's 5 s default never cuts a large import (research R8). */
const DEFAULT_TRANSACTION_TIMEOUT_MS = 300_000;
/** The second argument of `hashtextextended`: keeps these lock keys apart from any other use. */
const LOCK_SEED = 4;

export interface PrismaImportedRecordRepositoryOptions {
  readonly transactionTimeoutMs?: number;
}

/**
 * `ImportedRecordRepository` on PostgreSQL (research R8). One interactive transaction per call:
 * the run's advisory lock serialises its attempts, a higher stored attempt makes the call
 * `superseded`, then the run's rows are deleted and the new ones inserted in chunks, and the
 * signal is checked just before commit (throwing rolls everything back).
 */
export class PrismaImportedRecordRepository implements ImportedRecordRepository {
  readonly #timeoutMs: number;

  constructor(
    private readonly prisma: PrismaClient,
    options: PrismaImportedRecordRepositoryOptions = {},
  ) {
    this.#timeoutMs = options.transactionTimeoutMs ?? DEFAULT_TRANSACTION_TIMEOUT_MS;
  }

  async replaceForAttempt(input: ReplaceForAttemptInput, signal: AbortSignal): Promise<ReplaceOutcome> {
    signal.throwIfAborted();
    const { runId, attempt, rows } = input;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${runId}, ${LOCK_SEED}))`;
        const { _max } = await tx.importedRecord.aggregate({ where: { runId }, _max: { attemptNo: true } });
        if (_max.attemptNo !== null && _max.attemptNo > attempt) return "superseded";
        await tx.importedRecord.deleteMany({ where: { runId } });
        for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
          signal.throwIfAborted();
          await tx.importedRecord.createMany({
            data: rows.slice(start, start + CHUNK_ROWS).map((row) => ({
              runId,
              attemptNo: attempt,
              sourceFile: row.sourceFile,
              rowNumber: row.rowNumber,
              dataset: row.dataset,
              data: row.data,
            })),
          });
        }
        // The last moment to give up: throwing here rolls back the delete and the inserts.
        signal.throwIfAborted();
        return "stored" as const;
      },
      { timeout: this.#timeoutMs, maxWait: this.#timeoutMs },
    );
  }

  async findByRun(runId: string): Promise<StoredImportedRow[]> {
    const rows = await this.prisma.importedRecord.findMany({ where: { runId }, orderBy: { id: "asc" } });
    return rows.map((row) => ({
      sourceFile: row.sourceFile,
      rowNumber: row.rowNumber,
      dataset: row.dataset,
      data: row.data as JsonObject,
      attempt: row.attemptNo,
    }));
  }
}
