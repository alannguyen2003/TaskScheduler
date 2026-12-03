import type { ConfigError } from "./load-config.js";

export interface FormattedConfigError {
  /** One fatal JSON record, single line, for log collectors. */
  readonly record: string;
  /** The same issues as a human-readable block, one line per variable. */
  readonly text: string;
}

/**
 * Renders a `ConfigError` for stderr before the service exits 78 (data-model §1). Built only from
 * variable names and fixed reasons, never from received values (FR-013).
 */
export function formatConfigError(service: string, error: ConfigError): FormattedConfigError {
  const issues = error.issues.map(({ variable, reason }) => ({ variable, reason }));
  const record = JSON.stringify({
    level: "fatal",
    event: "config.invalid",
    service,
    issues,
    msg: "Invalid configuration",
  });
  const text = [
    `Invalid configuration for service "${service}":`,
    ...issues.map(({ variable, reason }) => `  - ${variable}: ${reason}`),
  ].join("\n");
  return { record, text };
}
