// T073 — `.env.example` lists exactly the variables the schemas read (contracts/configuration.md).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { apiSchema, workerSchema } from "./schema.js";

const envExample = fileURLToPath(new URL("../../../../.env.example", import.meta.url));

/** Read by docker-compose.yml only, never by a service schema (contracts/configuration.md). */
const COMPOSE_ONLY = ["POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB"];

function keysOf(contents: string): string[] {
  return contents
    .split(/\r?\n/)
    .map((line) => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
    .filter((key): key is string => key !== undefined);
}

describe(".env.example (FR-014)", () => {
  const documented = keysOf(readFileSync(envExample, "utf8"));
  const expected = new Set([
    ...Object.keys(apiSchema.variables),
    ...Object.keys(workerSchema.variables),
    ...COMPOSE_ONLY,
  ]);

  it("documents every schema variable", () => {
    const missing = [...expected].filter((key) => !documented.includes(key));
    expect(missing, "variables missing from .env.example").toEqual([]);
  });

  it("documents nothing the schemas do not read", () => {
    const unknown = documented.filter((key) => !expected.has(key));
    expect(unknown, "variables in .env.example that no schema reads").toEqual([]);
  });

  it("lists each variable once", () => {
    expect(documented).toHaveLength(new Set(documented).size);
  });
});
