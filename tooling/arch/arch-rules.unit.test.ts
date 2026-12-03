// Proves every architecture rule (SC-002; contracts/architecture-rules.md; research R4):
// each fixture trips exactly its own rule, the real repository trips none, and every configured
// rule has a fixture.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cruise, type ICruiseOptions, type ICruiseResult } from "dependency-cruiser";
import extractDepcruiseOptions from "dependency-cruiser/config-utl/extract-depcruise-options";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const fixturesDir = path.join(here, "fixtures");
const depcruiseConfig = path.join(repoRoot, ".dependency-cruiser.cjs");
const eslintArchConfig = path.join(repoRoot, "eslint.arch.config.mjs");
const tsConfigFile = path.join(here, "tsconfig.arch.json");

interface Expected {
  readonly tool: "depcruise" | "eslint";
  readonly rule: string;
}

const fixtures = readdirSync(fixturesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const dir = path.join(fixturesDir, entry.name);
    const expected = JSON.parse(readFileSync(path.join(dir, "expected.json"), "utf8")) as Expected;
    return { name: entry.name, dir, expected };
  });

/** Every file under `dir`, repository-style relative path → absolute path. */
function filesUnder(dir: string, prefix = ""): { rel: string; abs: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(abs, rel);
    return rel.endsWith(".ts") ? [{ rel, abs }] : [];
  });
}

let depcruiseOptions: ICruiseOptions;
let tsConfig: ReturnType<typeof extractTSConfig>;

async function cruiseFrom(baseDir: string, roots: string[]): Promise<string[]> {
  const options: ICruiseOptions = {
    ...depcruiseOptions,
    baseDir,
    tsConfig: { fileName: tsConfigFile },
  };
  const { output } = await cruise(roots, options, {}, { tsConfig });
  const result = output as ICruiseResult;
  return result.summary.violations.map((violation) => violation.rule.name);
}

const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: eslintArchConfig });

/** Lints fixture files as if they sat at their mirrored path in the repository. */
async function lintAsRepoFiles(dir: string): Promise<{ rules: string[]; lines: Map<string, number[]> }> {
  const rules: string[] = [];
  const lines = new Map<string, number[]>();
  for (const { rel, abs } of filesUnder(dir)) {
    const [result] = await eslint.lintText(readFileSync(abs, "utf8"), {
      filePath: path.join(repoRoot, rel),
    });
    const messages = result?.messages ?? [];
    lines.set(
      rel,
      messages.map((message) => message.line),
    );
    for (const message of messages) {
      rules.push(/\[([a-z-]+)\]/.exec(message.message)?.[1] ?? `unexpected: ${message.message}`);
    }
  }
  return { rules, lines };
}

beforeAll(async () => {
  depcruiseOptions = await extractDepcruiseOptions(depcruiseConfig);
  tsConfig = extractTSConfig(tsConfigFile);
});

describe("architecture rules (US3, SC-002)", { timeout: 60_000 }, () => {
  it.each(fixtures)("fixture $name trips exactly its own rule", async ({ dir, expected }) => {
    let violated: string[];
    if (expected.tool === "depcruise") {
      const roots = ["packages", "apps"].filter((root) => existsSync(path.join(dir, root)));
      violated = await cruiseFrom(dir, roots);
    } else {
      violated = (await lintAsRepoFiles(dir)).rules;
    }
    expect(violated.length).toBeGreaterThan(0);
    expect(new Set(violated)).toEqual(new Set([expected.rule]));
    if (expected.tool === "depcruise") {
      // Fixtures contain only forbidden imports, so each one must be reported. This catches an
      // edge that silently disappears (e.g. an over-broad `exclude`, or an over-broad allow-list).
      const imports = filesUnder(dir).flatMap(({ abs }) => [
        ...readFileSync(abs, "utf8").matchAll(/^import\s[^;]*?from\s+"[^"]+"/gm),
      ]);
      // A cycle is reported once, however many edges it has.
      expect(violated).toHaveLength(expected.rule === "no-circular" ? 1 : imports.length);
    }
  });

  it("allows `new Date(value)`: the conversion line in the no-clock-read fixture is clean", async () => {
    const dir = path.join(fixturesDir, "no-clock-read");
    const rel = "packages/application/src/x.ts";
    const source = readFileSync(path.join(dir, rel), "utf8").split("\n");
    const conversionLine = source.findIndex((line) => line.includes("new Date(value)")) + 1;
    expect(conversionLine).toBeGreaterThan(0);

    const { lines } = await lintAsRepoFiles(dir);
    expect(lines.get(rel)).not.toContain(conversionLine);
    expect(lines.get(rel)).toHaveLength(2); // Date.now() and new Date()
  });

  it("the real repository has no import violations", async () => {
    expect(await cruiseFrom(repoRoot, ["packages", "apps", "tooling"])).toEqual([]);
  });

  it("the real repository has no syntax violations", async () => {
    const results = await eslint.lintFiles(["packages/domain/src", "packages/application/src"]);
    const messages = results.flatMap((result) =>
      result.messages.map(
        (message) => `${path.relative(repoRoot, result.filePath)}:${message.line} ${message.message}`,
      ),
    );
    expect(messages).toEqual([]);
  });

  it("every configured rule has exactly one fixture, and every fixture a rule", async () => {
    const depcruiseRules = (depcruiseOptions.ruleSet?.forbidden ?? []).map((rule) => rule.name);
    const { default: eslintConfig } = (await import(pathToFileURL(eslintArchConfig).href)) as {
      default: unknown;
    };
    const eslintRules = [...JSON.stringify(eslintConfig).matchAll(/\[([a-z-]+)\]/g)].map((match) => match[1]);

    const configured = new Set([...depcruiseRules, ...eslintRules]);
    expect(configured).toEqual(new Set(fixtures.map((fixture) => fixture.name)));
    for (const fixture of fixtures) {
      expect(fixture.expected.rule, `expected.json of ${fixture.name}`).toBe(fixture.name);
      expect(fixture.expected.tool).toBe(depcruiseRules.includes(fixture.name) ? "depcruise" : "eslint");
    }
  });
});
