// 004 T064 — PrismaUploadedFileRepository passes the shared contract on PostgreSQL.
import { describeUploadedFileRepositoryContract } from "@sta/application/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaUploadedFileRepository } from "./prisma-uploaded-file-repository.js";
import { startTestDatabase, type TestDatabase } from "./test-database.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await startTestDatabase();
});

afterAll(async () => {
  await db?.stop();
});

describeUploadedFileRepositoryContract({ describe, it, expect }, "PrismaUploadedFileRepository", {
  make: async () => {
    await db.truncate();
    return new PrismaUploadedFileRepository(db.prisma);
  },
});
