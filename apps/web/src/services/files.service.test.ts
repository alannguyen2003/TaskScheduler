// 005 T056 — research R8: uploads go out as multipart under UPLOAD_FIELD.
import { UPLOAD_FIELD } from "@sta/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { envelope, jsonResponse } from "@/test/render";
import { ApiError } from "./api-error";
import { uploadFiles } from "./files.service";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const stored = (n: number, name: string) => ({
  fileRef: `upl_${String(n).repeat(32)}`,
  originalName: name,
  sizeBytes: 12,
  mimeType: "text/csv",
});

describe("uploadFiles", () => {
  it("POSTs a multipart body with every file under UPLOAD_FIELD and no explicit Content-Type", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { files: [stored(1, "a.csv"), stored(2, "b.csv")] }));
    const files = [new File(["id\n1"], "a.csv", { type: "text/csv" }), new File(["id\n2"], "b.csv")];

    const result = await uploadFiles(files);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("/api/files");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).has("Content-Type")).toBe(false);
    const form = init?.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.getAll(UPLOAD_FIELD).map((file) => (file as File).name)).toEqual(["a.csv", "b.csv"]);
    expect(result.files.map((file) => file.originalName)).toEqual(["a.csv", "b.csv"]);
  });

  it("refuses a body that does not match UploadFilesResponseSchema", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, { files: [] }));

    await expect(uploadFiles([new File(["x"], "a.csv")])).rejects.toThrow();
  });

  it.each([
    [413, "PAYLOAD_TOO_LARGE"],
    [415, "UNSUPPORTED_FILE_TYPE"],
  ])("turns a %i into an ApiError", async (status, code) => {
    fetchMock.mockResolvedValueOnce(envelope(status, code, "refused"));

    const error = await uploadFiles([new File(["x"], "a.exe")]).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
  });
});
