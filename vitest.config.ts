// Test projects by level, selected by file suffix (research R14).
import swc from "unplugin-swc";
import { defaultServerConditions } from "vite";
import { defineConfig, type TestProjectInlineConfiguration } from "vitest/config";

// Resolve workspace packages to their TypeScript source, as the dev runner does (research R1).
const conditions = ["@sta/source", ...defaultServerConditions];

// SWC emits the decorator metadata that Nest dependency injection needs (esbuild/oxc cannot).
const swcPlugin = () =>
  swc.vite({
    module: { type: "es6" },
    jsc: {
      target: "es2023",
      parser: { syntax: "typescript", decorators: true },
      transform: { legacyDecorator: true, decoratorMetadata: true },
    },
  });

const exclude = ["**/node_modules/**", "**/dist/**", "tooling/arch/fixtures/**"];

// Each integration/e2e file starts its own PostgreSQL/Redis containers, and the outage tests stop
// and start them. With one file per core, Docker gets slow enough that a restarted container is
// unreachable for a minute; a few files at a time keeps container timings realistic (003 T100).
// Vitest runs such projects as their own group, after the in-process ones.
const CONTAINER_FILES_IN_PARALLEL = 4;
const containerGroup = { maxWorkers: CONTAINER_FILES_IN_PARALLEL, sequence: { groupOrder: 1 } };

const nodeProject = (
  name: string,
  include: string[],
  extra: {
    testTimeout?: number;
    hookTimeout?: number;
    maxWorkers?: number;
    sequence?: { groupOrder: number };
  } = {},
): TestProjectInlineConfiguration => ({
  plugins: [swcPlugin()],
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { name, include, exclude, environment: "node", ...extra },
});

export default defineConfig({
  test: {
    projects: [
      nodeProject("unit", ["**/*.unit.test.ts"]),
      nodeProject("contract", ["**/*.contract.test.ts"]),
      nodeProject("integration", ["**/*.int.test.ts"], {
        testTimeout: 120_000,
        hookTimeout: 180_000,
        ...containerGroup,
      }),
      nodeProject("e2e", ["apps/*/test/**/*.e2e.test.ts"], {
        testTimeout: 120_000,
        hookTimeout: 180_000,
        ...containerGroup,
      }),
      {
        extends: "./apps/web/vite.config.ts",
        test: {
          name: "web",
          include: ["apps/web/src/**/*.test.{ts,tsx}"],
          exclude,
          environment: "jsdom",
          setupFiles: ["apps/web/src/test/setup.ts"],
        },
      },
    ],
  },
});
