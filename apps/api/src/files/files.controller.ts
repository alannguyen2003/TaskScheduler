import { Controller, Inject, Post, UploadedFiles, UseInterceptors } from "@nestjs/common";
import { FilesInterceptor } from "@nestjs/platform-express";
import { ApiBody, ApiConsumes, ApiResponse, ApiTags } from "@nestjs/swagger";
import { UploadFiles, type IncomingUpload, type UploadFilesOutput } from "@sta/application";
import {
  ALLOWED_UPLOAD_EXTENSIONS,
  UPLOAD_FIELD,
  UploadedFileSchema,
  type UploadedFile,
  type UploadFilesResponse,
} from "@sta/contracts";
import { API_PREFIX } from "../http/api-prefix.js";
import { schemaRef } from "../http/openapi-schemas.js";

/**
 * What multer's disk storage hands over for one file. A structural type, so the api does not
 * depend on `multer` or `@types/multer` directly (research R12).
 */
interface ReceivedFile {
  /** The temp file's name inside `<UPLOADS_DIR>/.incoming`. */
  readonly filename: string;
  readonly originalname: string;
  readonly mimetype: string;
  readonly size: number;
}

function toIncoming(file: ReceivedFile): IncomingUpload {
  return {
    tempId: file.filename,
    originalName: file.originalname,
    declaredType: file.mimetype,
    sizeBytes: file.size,
  };
}

const extensions = ALLOWED_UPLOAD_EXTENSIONS.join(", ");

/**
 * The upload rules only accept the three allowed extensions, so any other type is a bug: a plain
 * Error, answered as 500 and logged, never a client error.
 */
function uploadMediaType(value: string): UploadedFile["mimeType"] {
  const known = UploadedFileSchema.shape.mimeType.options.find((type) => type === value);
  if (known === undefined) throw new Error("accepted upload has an unexpected media type");
  return known;
}

function present(output: UploadFilesOutput): UploadFilesResponse {
  return { files: output.files.map((file) => ({ ...file, mimeType: uploadMediaType(file.mimeType) })) };
}

/**
 * `POST /api/files` (004 contracts/http-files.md). multer stores the parts in `.incoming` under
 * the module's limits; the use case checks them all, then commits every file or none.
 */
@ApiTags("files")
@Controller(`${API_PREFIX}/files`)
export class FilesController {
  constructor(@Inject(UploadFiles) private readonly uploadFiles: UploadFiles) {}

  /** The file count and size limits come from `MulterModule` (FilesModule), set from config. */
  @Post()
  @UseInterceptors(FilesInterceptor(UPLOAD_FIELD))
  @ApiConsumes("multipart/form-data")
  @ApiBody({ schema: schemaRef("UploadFilesRequest") })
  @ApiResponse({
    status: 201,
    description: "Stored; each file has a reference FILE_IMPORT accepts, in upload order.",
    schema: schemaRef("UploadFilesResponse"),
  })
  @ApiResponse({
    status: 400,
    description:
      "VALIDATION_ERROR: no files, too many files (MAX_IMPORT_FILES), a file under another field, or malformed multipart. Nothing is stored.",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({
    status: 413,
    description: "PAYLOAD_TOO_LARGE: a file is over MAX_UPLOAD_MB. Nothing is stored.",
    schema: schemaRef("ErrorEnvelope"),
  })
  @ApiResponse({
    status: 415,
    description: `UNSUPPORTED_FILE_TYPE: an extension other than ${extensions}, or a declared type that contradicts it. Nothing is stored.`,
    schema: schemaRef("ErrorEnvelope"),
  })
  async upload(@UploadedFiles() files: ReceivedFile[] | undefined): Promise<UploadFilesResponse> {
    // A request that is not multipart reaches here with no files; the use case refuses it.
    return present(await this.uploadFiles.execute({ files: (files ?? []).map(toIncoming) }));
  }
}
