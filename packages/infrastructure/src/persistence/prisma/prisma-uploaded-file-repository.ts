import type { UploadedFileRecord, UploadedFileRepository } from "@sta/application";
import type { PrismaClient, UploadedFile as UploadedFileRow } from "./generated/client.js";

function fromRow(row: UploadedFileRow): UploadedFileRecord {
  return {
    fileRef: row.id,
    originalName: row.originalName,
    sizeBytes: row.sizeBytes,
    mimeType: row.mimeType,
    sha256: row.sha256,
    uploadedAt: row.createdAt,
  };
}

/** `UploadedFileRepository` on PostgreSQL (data-model §3.1). Rows are never updated (FR-017). */
export class PrismaUploadedFileRepository implements UploadedFileRepository {
  constructor(private readonly prisma: PrismaClient) {}

  /** One INSERT statement, so a duplicate reference anywhere in the batch writes nothing. */
  async insertMany(files: readonly UploadedFileRecord[]): Promise<void> {
    await this.prisma.uploadedFile.createMany({
      data: files.map((file) => ({
        id: file.fileRef,
        originalName: file.originalName,
        sizeBytes: file.sizeBytes,
        mimeType: file.mimeType,
        sha256: file.sha256,
        createdAt: file.uploadedAt,
      })),
    });
  }

  async findByRef(fileRef: string): Promise<UploadedFileRecord | null> {
    const row = await this.prisma.uploadedFile.findUnique({ where: { id: fileRef } });
    return row === null ? null : fromRow(row);
  }
}
