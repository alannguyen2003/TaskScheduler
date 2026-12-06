import { join } from "node:path";
import { Module, type DynamicModule } from "@nestjs/common";
import { MulterModule } from "@nestjs/platform-express";
import {
  CLOCK,
  FILE_REF_GENERATOR,
  LOGGER,
  UPLOAD_STORE,
  UPLOADED_FILE_REPOSITORY,
  UploadFiles,
  type Clock,
  type FileRefGenerator,
  type Logger,
  type UploadedFileRepository,
  type UploadStore,
} from "@sta/application";
import {
  CryptoFileRefGenerator,
  INCOMING_DIR,
  LocalUploadStore,
  PrismaUploadedFileRepository,
  type ApiConfig,
  type PrismaClient,
} from "@sta/infrastructure";
import { FilesController } from "../files/files.controller.js";
import { PRISMA_CLIENT } from "./persistence.module.js";

const MB = 1024 * 1024;

/**
 * Upload intake (004 US4, research R12): multer writes parts to `<UPLOADS_DIR>/.incoming` under
 * the configured limits, and `UploadFiles` commits them under new references with their rows.
 */
@Module({})
export class FilesModule {
  static forRoot(config: ApiConfig): DynamicModule {
    const maxBytes = config.maxUploadMb * MB;
    return {
      module: FilesModule,
      imports: [
        MulterModule.registerAsync({
          useFactory: () => ({
            dest: join(config.uploadsDir, INCOMING_DIR),
            limits: { fileSize: maxBytes, files: config.maxImportFiles },
            // busboy decodes file names as latin1 by default (T078 spike).
            defParamCharset: "utf8",
          }),
        }),
      ],
      controllers: [FilesController],
      providers: [
        { provide: UPLOAD_STORE, useFactory: () => new LocalUploadStore({ uploadsDir: config.uploadsDir }) },
        {
          provide: UPLOADED_FILE_REPOSITORY,
          inject: [PRISMA_CLIENT],
          useFactory: (prisma: PrismaClient) => new PrismaUploadedFileRepository(prisma),
        },
        { provide: FILE_REF_GENERATOR, useFactory: () => new CryptoFileRefGenerator() },
        {
          provide: UploadFiles,
          inject: [UPLOAD_STORE, UPLOADED_FILE_REPOSITORY, FILE_REF_GENERATOR, CLOCK, LOGGER],
          useFactory: (
            uploads: UploadStore,
            files: UploadedFileRepository,
            refs: FileRefGenerator,
            clock: Clock,
            logger: Logger,
          ) =>
            new UploadFiles(
              { uploads, files, refs, clock, logger },
              { maxFiles: config.maxImportFiles, maxBytes },
            ),
        },
      ],
    };
  }
}
