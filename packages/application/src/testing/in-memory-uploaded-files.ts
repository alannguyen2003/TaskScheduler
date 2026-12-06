import type { UploadedFileRecord, UploadedFileRepository } from "../ports/uploaded-file-repository.js";

/** `UploadedFileRepository` in memory, all or nothing like a single insert statement. */
export class InMemoryUploadedFiles implements UploadedFileRepository {
  readonly #rows = new Map<string, UploadedFileRecord>();
  /** Make the next `insertMany` reject (e.g. to test the upload rollback). */
  failNextInsert: Error | undefined;

  insertMany(files: readonly UploadedFileRecord[]): Promise<void> {
    const failure = this.failNextInsert;
    this.failNextInsert = undefined;
    if (failure !== undefined) return Promise.reject(failure);
    const refs = new Set<string>();
    for (const file of files) {
      if (this.#rows.has(file.fileRef) || refs.has(file.fileRef))
        return Promise.reject(new Error("duplicate file reference"));
      refs.add(file.fileRef);
    }
    for (const file of files)
      this.#rows.set(file.fileRef, { ...file, uploadedAt: new Date(file.uploadedAt.getTime()) });
    return Promise.resolve();
  }

  findByRef(fileRef: string): Promise<UploadedFileRecord | null> {
    const row = this.#rows.get(fileRef);
    return Promise.resolve(
      row === undefined ? null : { ...row, uploadedAt: new Date(row.uploadedAt.getTime()) },
    );
  }

  /** Every stored row, in insertion order. */
  all(): UploadedFileRecord[] {
    return [...this.#rows.values()];
  }
}
