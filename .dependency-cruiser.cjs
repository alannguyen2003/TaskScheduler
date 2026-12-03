// Architecture import rules (Constitution I; contracts/architecture-rules.md; research R4).
// Every rule is proven by a fixture under tooling/arch/fixtures/<rule-name>/ (arch-rules.unit.test.ts).
//
// The external and layer rules are path-based allow-lists: an import the resolver cannot resolve
// keeps its bare name as its path, so npm, core and unresolvable imports are all caught. Each pair
// of rules for one layer is disjoint, so a violation trips exactly one rule.

/** Any workspace file (resolved path). */
const WORKSPACE = "^(packages|apps)/";
/** Test files may additionally import the test runner (contract: "Exception"). */
const TEST_FILE = "\\.test\\.tsx?$";
// Matches both the hoisted path and pnpm's real path (node_modules/.pnpm/<id>/node_modules/vitest/).
// No nested quantifiers: dependency-cruiser rejects regexes it considers unsafe.
const TEST_RUNNER = "(^|/)node_modules/vitest/|^vitest$";

/**
 * A "no external imports" rule for one layer, split into production files and test files
 * (which may also import vitest). Both entries share one name: one rule, one fixture.
 */
const noExternal = (name, layer, comment, allowed = []) => {
  const allow = [WORKSPACE, ...allowed].join("|");
  return [
    {
      name,
      comment,
      severity: "error",
      from: { path: `^packages/${layer}/`, pathNot: TEST_FILE },
      to: { pathNot: allow },
    },
    {
      name,
      comment,
      severity: "error",
      from: { path: `^packages/${layer}/.*${TEST_FILE}` },
      to: { pathNot: `${allow}|${TEST_RUNNER}` },
    },
  ];
};

module.exports = {
  forbidden: [
    // --- domain: depends on nothing ---------------------------------------------------------
    ...noExternal(
      "domain-no-external",
      "domain",
      "domain imports no npm package and no Node core module (US3-AS2).",
    ),
    {
      name: "domain-only-self",
      comment: "domain imports no other workspace package or app (US3-AS2).",
      severity: "error",
      from: { path: "^packages/domain/" },
      to: { path: WORKSPACE, pathNot: "^packages/domain/" },
    },

    // --- application: depends on domain only ------------------------------------------------
    {
      name: "application-only-domain",
      comment: "application imports only domain among workspace packages; never an app (US3-AS3).",
      severity: "error",
      from: { path: "^packages/application/" },
      to: { path: WORKSPACE, pathNot: "^packages/(domain|application)/" },
    },
    ...noExternal(
      "application-no-external",
      "application",
      "application imports no npm package and no Node core module (US3-AS3).",
    ),

    // --- infrastructure: implements application ports, never knows apps or HTTP contracts ---
    {
      name: "infrastructure-no-apps",
      comment: "infrastructure never imports an app (US3-AS4).",
      severity: "error",
      from: { path: "^packages/infrastructure/" },
      to: { path: "^apps/|^@sta/(api|worker|web)(/|$)" },
    },
    {
      name: "infrastructure-no-contracts",
      comment: "infrastructure never imports the HTTP contracts package (US3-AS4).",
      severity: "error",
      from: { path: "^packages/infrastructure/" },
      to: { path: "^packages/contracts/|^@sta/contracts(/|$)" },
    },

    // --- contracts: a leaf shared by backend and web ----------------------------------------
    {
      name: "contracts-no-backend",
      comment: "contracts imports no other workspace package or app (US3-AS5).",
      severity: "error",
      from: { path: "^packages/contracts/" },
      to: { path: WORKSPACE, pathNot: "^packages/contracts/" },
    },
    ...noExternal(
      "contracts-only-zod",
      "contracts",
      "contracts imports no npm package other than zod and no Node core module (US3-AS5).",
      ["(^|/)node_modules/zod/"],
    ),

    // --- apps -------------------------------------------------------------------------------
    {
      name: "web-only-contracts",
      comment: "the web app reaches the backend only through HTTP and @sta/contracts (US3-AS5).",
      severity: "error",
      from: { path: "^apps/web/" },
      to: {
        path: "^(packages/(domain|application|infrastructure)|apps/(api|worker))/|^@sta/(domain|application|infrastructure|api|worker)(/|$)",
      },
    },
    {
      name: "apps-not-web",
      comment: "api and worker never import the web app (US3, isolation).",
      severity: "error",
      from: { path: "^apps/(api|worker)/" },
      to: { path: "^apps/web/|^@sta/web(/|$)" },
    },

    // --- everywhere -------------------------------------------------------------------------
    {
      name: "no-circular",
      comment: "no dependency cycles (US3-AS6).",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // tsconfig.base.json plus the web app's `@/` path alias (see that file).
    tsConfig: { fileName: "tooling/arch/tsconfig.arch.json" },
    // Type-only imports are dependencies too: a domain type importing infrastructure is a violation.
    tsPreCompilationDeps: true,
    preserveSymlinks: false,
    // Generated code is a dependency target (edges into it are still checked) but is not cruised.
    doNotFollow: { path: "node_modules|^packages/[^/]+/src/persistence/prisma/generated/" },
    // Anchored to workspace paths: an unanchored "/dist/" would also drop edges to npm packages
    // whose entry point lives in dist/ (e.g. vitest, @nestjs/common), hiding violations.
    exclude: { path: "^tooling/arch/fixtures/|^(packages|apps)/[^/]+/dist/" },
    enhancedResolveOptions: {
      // `@sta/source` resolves workspace packages to their TypeScript source (research R1, R4).
      conditionNames: ["@sta/source", "require", "import", "node", "default"],
      exportsFields: ["exports"],
      mainFields: ["module", "main", "types"],
    },
  },
};
