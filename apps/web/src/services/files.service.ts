import { UPLOAD_FIELD, UploadFilesResponseSchema, type UploadFilesResponse } from "@sta/contracts";
import { request } from "./http-client";

/**
 * `POST /api/files` (research R8): every file under `UPLOAD_FIELD`, stored all-or-nothing. The
 * browser writes the multipart `Content-Type` with its boundary.
 */
export function uploadFiles(files: readonly File[]): Promise<UploadFilesResponse> {
  const form = new FormData();
  for (const file of files) form.append(UPLOAD_FIELD, file);
  return request("/api/files", UploadFilesResponseSchema, { method: "POST", body: form });
}
