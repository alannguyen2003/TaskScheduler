// `@sta/infrastructure/config`: configuration only (zod + Node built-ins). Entry points validate
// their configuration through this lightweight subpath before loading anything else, so a bad
// configuration fails fast (US4) without first loading Prisma, Redis or pino.
export { ConfigError, loadConfig, type ConfigIssue } from "./load-config.js";
export { formatConfigError, type FormattedConfigError } from "./format-config-error.js";
// 004: startup directory checks, run by the entry points right after loadConfig (node:fs only).
export { checkDirectories, type DirectoryEntry } from "../files/check-directories.js";
export {
  apiSchema,
  workerSchema,
  type ApiConfig,
  type BaseConfig,
  type ConfigSchema,
  type WorkerConfig,
} from "./schema.js";
