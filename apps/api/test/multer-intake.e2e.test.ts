// 004 T078 — the multer spike, kept: pins how Nest's FilesInterceptor (multer 2, busboy) behaves
// for the upload endpoint (research R12), on a throwaway app with its own controller.
import "reflect-metadata";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Catch,
  Controller,
  HttpException,
  Post,
  UploadedFiles,
  UseInterceptors,
  type ArgumentsHost,
  type ExceptionFilter,
  type INestApplication,
} from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import type { Response } from "express";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dest = mkdtempSync(join(tmpdir(), "sta-multer-spike-"));
const latin1Dest = mkdtempSync(join(tmpdir(), "sta-multer-spike-latin1-"));

interface ReceivedFile {
  readonly originalname: string;
  readonly filename: string;
  readonly mimetype: string;
  readonly size: number;
}

const limits = { fileSize: 10, files: 2 };

@Controller()
class SpikeController {
  @Post("utf8")
  @UseInterceptors(FilesInterceptor("files", 2, { dest, limits, defParamCharset: "utf8" }))
  utf8(@UploadedFiles() files: ReceivedFile[] | undefined) {
    return (files ?? []).map(({ originalname, mimetype, size }) => ({ originalname, mimetype, size }));
  }

  @Post("default")
  @UseInterceptors(FilesInterceptor("files", 2, { dest: latin1Dest, limits }))
  latin1(@UploadedFiles() files: ReceivedFile[] | undefined) {
    return (files ?? []).map(({ originalname }) => ({ originalname }));
  }
}

/** Shows what reached the filter: the exception type, its status and its cause's code. */
@Catch()
class ShowFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const cause =
      exception instanceof HttpException ? (exception.cause as { code?: unknown } | undefined) : undefined;
    host
      .switchToHttp()
      .getResponse<Response>()
      .status(299)
      .json({
        type: (exception as Error).constructor.name,
        status: exception instanceof HttpException ? exception.getStatus() : null,
        causeCode: cause?.code ?? null,
        causeIsError: cause instanceof Error,
        message: (exception as Error).message,
      });
  }
}

let app: INestApplication;
let server: Parameters<typeof request>[0];

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ controllers: [SpikeController] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.useGlobalFilters(new ShowFilter());
  await app.init();
  server = app.getHttpServer() as Parameters<typeof request>[0];
});

afterAll(async () => {
  await app?.close();
  rmSync(dest, { recursive: true, force: true });
  rmSync(latin1Dest, { recursive: true, force: true });
});

const tempFiles = () => readdirSync(dest).length;

describe("multer through FilesInterceptor", () => {
  it("defParamCharset utf8: a UTF-8 file name arrives intact; the default (latin1) mangles it", async () => {
    const name = "khách-hàng.csv";

    const utf8 = await request(server)
      .post("/utf8")
      .attach("files", Buffer.from("a"), { filename: name, contentType: "text/csv" });
    const latin1 = await request(server).post("/default").attach("files", Buffer.from("a"), name);

    expect(utf8.status).toBe(201);
    expect(utf8.body).toEqual([{ originalname: name, mimetype: "text/csv", size: 1 }]);
    expect(latin1.body).not.toEqual([{ originalname: name }]);
  });

  it("too large → a 413 PayloadTooLargeException with cause.code LIMIT_FILE_SIZE; temp files removed", async () => {
    const before = tempFiles();

    const response = await request(server)
      .post("/utf8")
      .attach("files", Buffer.from("a"), "first.csv")
      .attach("files", Buffer.from("0123456789abc"), "big.csv");

    expect(response.body).toMatchObject({
      type: "PayloadTooLargeException",
      status: 413,
      causeCode: "LIMIT_FILE_SIZE",
    });
    expect(tempFiles()).toBe(before);
  });

  it("too many files → a 400 with cause.code LIMIT_FILE_COUNT; temp files removed", async () => {
    const before = tempFiles();

    const response = await request(server)
      .post("/utf8")
      .attach("files", Buffer.from("a"), "a.csv")
      .attach("files", Buffer.from("b"), "b.csv")
      .attach("files", Buffer.from("c"), "c.csv");

    expect(response.body).toMatchObject({
      type: "BadRequestException",
      status: 400,
      causeCode: "LIMIT_FILE_COUNT",
    });
    expect(tempFiles()).toBe(before);
  });

  it("a file under another field → a 400 with cause.code LIMIT_UNEXPECTED_FILE, and a message naming the field", async () => {
    const before = tempFiles();

    const response = await request(server)
      .post("/utf8")
      .attach("files", Buffer.from("a"), "a.csv")
      .attach("S3CRET_FIELD", Buffer.from("b"), "b.csv");

    expect(response.body).toMatchObject({ status: 400, causeCode: "LIMIT_UNEXPECTED_FILE" });
    // The message echoes the field name, so the exception filter must replace it.
    expect((response.body as { message: string }).message).toContain("S3CRET_FIELD");
    expect(tempFiles()).toBe(before);
  });

  it("malformed multipart (busboy) → a 400 whose cause is an Error without a code", async () => {
    const truncated = await request(server)
      .post("/utf8")
      .set("content-type", "multipart/form-data; boundary=zzz")
      .send('--zzz\r\nContent-Disposition: form-data; name="files"; filename="a.csv"\r\n\r\nabc');
    const noBoundary = await request(server)
      .post("/utf8")
      .set("content-type", "multipart/form-data")
      .send("abc");

    for (const response of [truncated, noBoundary])
      expect(response.body).toMatchObject({
        type: "BadRequestException",
        status: 400,
        causeCode: null,
        causeIsError: true,
      });
  });

  it("text fields only, or a request that is not multipart → no files reach the handler", async () => {
    const fieldsOnly = await request(server).post("/utf8").field("note", "hello");
    const json = await request(server).post("/utf8").send({ files: [] });

    expect(fieldsOnly.body).toEqual([]);
    expect(json.body).toEqual([]);
  });
});
