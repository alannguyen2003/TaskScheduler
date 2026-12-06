// Composition root entry point. The only worker module (with healthcheck.ts) that reads process.env.
import "reflect-metadata";
import { readFileSync, writeSync } from "node:fs";
import {
  checkDirectories,
  ConfigError,
  formatConfigError,
  loadConfig,
  workerSchema,
  type WorkerConfig,
} from "@sta/infrastructure/config";

/** `EX_CONFIG` from sysexits.h: the configuration is invalid; nothing was started. */
const EX_CONFIG = 78;

/** Invalid configuration or a missing file area → every issue on stderr, exit 78, before any Nest object exists (US4). */
function loadConfigOrExit(): WorkerConfig {
  try {
    const config = loadConfig(workerSchema, process.env);
    // 004 research R13: the read area and the upload area must exist; the worker only reads them.
    const issues = checkDirectories([
      { variable: "FILES_BASE_DIR", path: config.filesBaseDir },
      { variable: "UPLOADS_DIR", path: config.uploadsDir },
    ]);
    if (issues.length > 0) throw new ConfigError(issues);
    return config;
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    const { record, text } = formatConfigError("worker", error);
    // Synchronous write: process.exit() must not cut the output short (stderr pipes are async on Windows).
    writeSync(2, `${record}\n${text}\n`);
    process.exit(EX_CONFIG);
  }
}

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

// Validation runs before Nest and the worker modules are even loaded, so failing fast stays fast.
const config = loadConfigOrExit();
const { createWorkerContext, startWorker } = await import("./bootstrap.js");
const app = await createWorkerContext(config);
await startWorker(app, config, { version });
