import { z } from "zod";
import { FILE_REF_PATTERN } from "./schedules/payloads.js";

// `POST /api/files` (specs/004-task-handlers/contracts/http-files.md).

/** The multipart field that carries the files. */
export const UPLOAD_FIELD = "files";

/** Extensions an upload may have, compared case-insensitively. */
export const ALLOWED_UPLOAD_EXTENSIONS = [".csv", ".json", ".txt"] as const;

export const UploadedFileSchema = z.strictObject({
  /** The reference `FILE_IMPORT.files[].fileRef` accepts. */
  fileRef: z
    .string()
    .regex(FILE_REF_PATTERN, { error: "must be upl_ followed by 32 lowercase hex characters" }),
  /** Normalised: no control characters, NFC, at most 255 characters. Echoed only. */
  originalName: z.string().min(1).max(255),
  sizeBytes: z.int().min(0),
  /** The canonical type for the extension, not the declared one. */
  mimeType: z.enum(["text/csv", "application/json", "text/plain"]),
});
export type UploadedFile = z.infer<typeof UploadedFileSchema>;

/** `201` body: the stored files, in upload order. */
export const UploadFilesResponseSchema = z.strictObject({
  files: z.array(UploadedFileSchema).min(1),
});
export type UploadFilesResponse = z.infer<typeof UploadFilesResponseSchema>;
