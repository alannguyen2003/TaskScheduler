import { LOCAL_MAIL_HOSTS, type ConfigSchema } from "./schema.js";

export interface ConfigIssue {
  readonly variable: string;
  readonly reason: string;
}

/** Thrown when one or more variables are missing or invalid. Lists every problem (FR-012). */
export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(`Invalid configuration: ${issues.map((issue) => issue.variable).join(", ")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** Empty or blank values count as absent, so defaults apply and "required" is reported. */
function present(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

/**
 * Validates `env` against `schema` and returns a frozen, typed config. Variables the schema does
 * not define are ignored. Never includes a received value in an error (FR-013).
 */
export function loadConfig<TConfig>(schema: ConfigSchema<TConfig>, env: Env): TConfig {
  const issues: ConfigIssue[] = [];
  const config: Record<string, unknown> = {};

  for (const [variable, spec] of Object.entries(schema.variables)) {
    const result = spec.schema.safeParse(present(env[variable]));
    if (result.success) {
      config[spec.key] = result.data;
    } else {
      issues.push({ variable, reason: result.error.issues[0]?.message ?? "is invalid" });
    }
  }

  // Cross-field rule, checked on the raw values so it is reported together with field errors.
  const engine = present(env.SCHEDULER_ENGINE) ?? "bullmq";
  const redisReported = issues.some((issue) => issue.variable === "REDIS_URL");
  if ("REDIS_URL" in schema.variables && engine === "bullmq" && !present(env.REDIS_URL) && !redisReported) {
    issues.push({ variable: "REDIS_URL", reason: "required when SCHEDULER_ENGINE=bullmq" });
  }

  // FR-032: outside production, mail may only go to a local catcher. An invalid NODE_ENV counts as
  // not production, so a typo can never open the guard.
  const smtpHost = present(env.SMTP_HOST);
  const production = present(env.NODE_ENV) === "production";
  const smtpReported = issues.some((issue) => issue.variable === "SMTP_HOST");
  if (
    "SMTP_HOST" in schema.variables &&
    smtpHost !== undefined &&
    !production &&
    !smtpReported &&
    !LOCAL_MAIL_HOSTS.includes(smtpHost.toLowerCase())
  ) {
    issues.push({
      variable: "SMTP_HOST",
      reason: `must be a local mail host outside production (${LOCAL_MAIL_HOSTS.join(", ")})`,
    });
  }

  if (issues.length > 0) throw new ConfigError(issues);
  return Object.freeze(config) as TConfig;
}
