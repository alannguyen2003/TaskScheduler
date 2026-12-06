import { Global, Module, type DynamicModule } from "@nestjs/common";
import {
  FILE_STORE,
  IMPORT_PARSER,
  IMPORTED_RECORD_REPOSITORY,
  MAILER,
  UPLOADED_FILE_REPOSITORY,
} from "@sta/application";
import {
  CsvJsonImportParser,
  LocalFileStore,
  NodemailerMailer,
  PrismaImportedRecordRepository,
  PrismaUploadedFileRepository,
  type PrismaClient,
  type WorkerConfig,
} from "@sta/infrastructure";
import { PRISMA_CLIENT } from "./persistence.module.js";

/**
 * The read side of the two file areas (004 research R5): one sandboxed `LocalFileStore` over
 * `FILES_BASE_DIR` and `UPLOADS_DIR`, shared by the file executors. Both directories were checked
 * at startup (main.ts), and the store touches the disk only when a run reads a file.
 *
 * It also provides the worker's other outside resource, the `Mailer` (research R11): Nodemailer
 * over `SMTP_HOST`/`SMTP_PORT`, which the config rule keeps local outside production (FR-032).
 * It connects only when a run sends a message.
 *
 * And what FILE_IMPORT needs besides the file store (research R7, R8): the upload metadata, the
 * imported-row store and the CSV/JSON parser.
 */
@Global()
@Module({})
export class FilesModule {
  static forRoot(config: WorkerConfig): DynamicModule {
    return {
      module: FilesModule,
      providers: [
        {
          provide: FILE_STORE,
          useFactory: () =>
            new LocalFileStore({ filesDir: config.filesBaseDir, uploadsDir: config.uploadsDir }),
        },
        {
          provide: MAILER,
          useFactory: () =>
            new NodemailerMailer({ host: config.smtpHost, port: config.smtpPort, from: config.smtpFrom }),
        },
        {
          provide: UPLOADED_FILE_REPOSITORY,
          inject: [PRISMA_CLIENT],
          useFactory: (prisma: PrismaClient) => new PrismaUploadedFileRepository(prisma),
        },
        {
          provide: IMPORTED_RECORD_REPOSITORY,
          inject: [PRISMA_CLIENT],
          useFactory: (prisma: PrismaClient) => new PrismaImportedRecordRepository(prisma),
        },
        { provide: IMPORT_PARSER, useFactory: () => new CsvJsonImportParser() },
      ],
      exports: [FILE_STORE, MAILER, UPLOADED_FILE_REPOSITORY, IMPORTED_RECORD_REPOSITORY, IMPORT_PARSER],
    };
  }
}
