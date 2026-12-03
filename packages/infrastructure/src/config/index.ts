// `@sta/infrastructure/config`: configuration only (zod + Node built-ins). Entry points validate
// their configuration through this lightweight subpath before loading anything else, so a bad
// configuration fails fast (US4) without first loading Prisma, Redis or pino.
export { ConfigError, loadConfig, type ConfigIssue } from "./load-config.js";
export { formatConfigError, type FormattedConfigError } from "./format-config-error.js";
export {
  apiSchema,
  workerSchema,
  type ApiConfig,
  type BaseConfig,
  type ConfigSchema,
  type WorkerConfig,
} from "./schema.js";
