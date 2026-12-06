// 004 T081 — US4 upload intake end to end (FR-013–FR-016, SC-008, contracts/http-files.md H1–H4):
// POST /api/files on the real module, a throwaway PostgreSQL and a temp upload area.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorEnvelopeSchema, UploadFilesResponseSchema } from "@sta/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "./support/create-test-app.js";
import { startE2eDatabase, type E2eDatabase } from "./support/postgres.js";

const MAX_UPLOAD_MB = 1;
const MB = 1024 * 1024;
const uploadsDir = mkdtempSync(join(tmpdir(), "sta-files-upload-"));
const incomingDir = join(uploadsDir, ".incoming");

let db: E2eDatabase;
let testApp: TestApp;

const customers = Buffer.from("id,name\n1,Ann\n2,Bob\n");
const orders = Buffer.from('[{"id":1},{"id":2}]');
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Every file in the upload area and in `.incoming`, plus the table's row count. */
async function snapshot() {
  return {
    committed: readdirSync(uploadsDir)
      .filter((name) => name !== ".incoming")
      .sort(),
    incoming: readdirSync(incomingDir).sort(),
    rows: await db.prisma.uploadedFile.count(),
  };
}

function upload() {
  return testApp.http.post("/api/files");
}

function expectError(res: { status: number; body: unknown }, status: number, code: string) {
  expect(res.status).toBe(status);
  const envelope = ErrorEnvelopeSchema.parse(res.body);
  expect(envelope.error.code).toBe(code);
  return envelope.error;
}

beforeAll(async () => {
  // startApi creates `.incoming`; the test app does not run it.
  mkdirSync(incomingDir, { recursive: true });
  db = await startE2eDatabase();
  testApp = await createTestApp({
    config: { databaseUrl: db.databaseUrl, uploadsDir, maxUploadMb: MAX_UPLOAD_MB, maxImportFiles: 20 },
  });
});

beforeEach(async () => {
  await db.truncateSchedules();
});

afterAll(async () => {
  await testApp?.close();
  await db?.stop();
  rmSync(uploadsDir, { recursive: true, force: true });
});

describe("POST /api/files: accepted", () => {
  it("2 valid files → 201; each is stored under its reference with a row, in upload order", async () => {
    const res = await upload()
      .attach("files", customers, { filename: "customers.csv", contentType: "text/csv" })
      .attach("files", orders, { filename: "orders.json", contentType: "application/octet-stream" });

    expect(res.status).toBe(201);
    const body = UploadFilesResponseSchema.parse(res.body);
    expect(
      body.files.map(({ originalName, sizeBytes, mimeType }) => ({ originalName, sizeBytes, mimeType })),
    ).toEqual([
      { originalName: "customers.csv", sizeBytes: customers.length, mimeType: "text/csv" },
      { originalName: "orders.json", sizeBytes: orders.length, mimeType: "application/json" },
    ]);

    const [first, second] = body.files.map((file) => file.fileRef);
    expect(first).not.toBe(second);
    // H2: the stored name is the reference, never derived from the original name.
    for (const ref of [first, second]) {
      expect(ref).not.toMatch(/customers|orders|csv|json/);
    }
    expect(readFileSync(join(uploadsDir, first!))).toEqual(customers);
    expect(readFileSync(join(uploadsDir, second!))).toEqual(orders);

    const rows = await db.prisma.uploadedFile.findMany({ orderBy: { originalName: "asc" } });
    expect(
      rows.map(({ id, originalName, sizeBytes, mimeType, sha256: hash }) => ({
        id,
        originalName,
        sizeBytes,
        mimeType,
        hash,
      })),
    ).toEqual([
      {
        id: first,
        originalName: "customers.csv",
        sizeBytes: customers.length,
        mimeType: "text/csv",
        hash: sha256(customers),
      },
      {
        id: second,
        originalName: "orders.json",
        sizeBytes: orders.length,
        mimeType: "application/json",
        hash: sha256(orders),
      },
    ]);
    expect(readdirSync(incomingDir)).toEqual([]);
  });

  it("a UTF-8 file name is stored and echoed intact", async () => {
    const res = await upload().attach("files", customers, {
      filename: "khách-hàng.csv",
      contentType: "text/csv",
    });

    expect(res.status).toBe(201);
    expect(UploadFilesResponseSchema.parse(res.body).files[0]?.originalName).toBe("khách-hàng.csv");
  });
});

describe("POST /api/files: refused, nothing stored (H1)", () => {
  async function expectNothingStored(send: () => Promise<{ status: number; body: unknown }>) {
    const before = await snapshot();
    const res = await send();
    expect(await snapshot()).toEqual(before);
    // Messages never echo an original file name.
    expect(JSON.stringify(res.body)).not.toContain("S3CRET");
    return res;
  }

  it("a file over MAX_UPLOAD_MB → 413 PAYLOAD_TOO_LARGE", async () => {
    const res = await expectNothingStored(() =>
      upload()
        .attach("files", customers, "S3CRET-ok.csv")
        .attach("files", Buffer.alloc(MAX_UPLOAD_MB * MB + 1, 0x61), "S3CRET-big.csv"),
    );

    const error = expectError(res, 413, "PAYLOAD_TOO_LARGE");
    expect(error.details).toEqual([
      { path: "files", message: `each file must be at most ${MAX_UPLOAD_MB} MB` },
    ]);
  });

  it("a .exe → 415 UNSUPPORTED_FILE_TYPE naming the file by position", async () => {
    const res = await expectNothingStored(() =>
      upload()
        .attach("files", customers, "S3CRET-ok.csv")
        .attach("files", Buffer.from("MZ"), "S3CRET-tool.exe"),
    );

    const error = expectError(res, 415, "UNSUPPORTED_FILE_TYPE");
    expect(error.details).toEqual([
      { path: "files[1]", message: "extension must be one of .csv, .json, .txt" },
    ]);
  });

  it("a declared type that contradicts the extension → 415 UNSUPPORTED_FILE_TYPE", async () => {
    const res = await expectNothingStored(() =>
      upload().attach("files", customers, { filename: "S3CRET-data.csv", contentType: "image/png" }),
    );

    const error = expectError(res, 415, "UNSUPPORTED_FILE_TYPE");
    expect(error.details).toEqual([
      { path: "files[0]", message: "declared type does not match the extension" },
    ]);
  });

  it("no files (multipart with only a text field) → 400 VALIDATION_ERROR", async () => {
    const res = await expectNothingStored(() => upload().field("note", "S3CRET"));

    const error = expectError(res, 400, "VALIDATION_ERROR");
    expect(error.details).toEqual([{ path: "files", message: "must have 1 to 20 files" }]);
  });

  it("a request that is not multipart → 400 VALIDATION_ERROR", async () => {
    const res = await expectNothingStored(() => upload().send({ files: ["S3CRET"] }));

    const error = expectError(res, 400, "VALIDATION_ERROR");
    expect(error.details).toEqual([{ path: "files", message: "must have 1 to 20 files" }]);
  });

  it("21 files → 400 VALIDATION_ERROR", async () => {
    const res = await expectNothingStored(() => {
      let req = upload();
      for (let i = 0; i < 21; i += 1) req = req.attach("files", customers, `S3CRET-${i}.csv`);
      return req;
    });

    const error = expectError(res, 400, "VALIDATION_ERROR");
    expect(error.details).toEqual([{ path: "files", message: "must have 1 to 20 files" }]);
  });

  it("a file under another field → 400 VALIDATION_ERROR with a fixed message", async () => {
    const res = await expectNothingStored(() =>
      upload().attach("files", customers, "ok.csv").attach("S3CRET_FIELD", customers, "other.csv"),
    );

    const error = expectError(res, 400, "VALIDATION_ERROR");
    expect(error.message).toBe("Malformed upload");
    expect(error.details).toEqual([{ path: "files", message: 'files must be sent in the "files" field' }]);
  });
});
