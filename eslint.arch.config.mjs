// Architecture syntax rules (Constitution I; contracts/architecture-rules.md; research R4).
// Run only by `pnpm lint:arch` (`eslint --no-config-lookup -c eslint.arch.config.mjs …`).
// Every message starts with the rule name in brackets, which is how failures (and the fixture
// tests in tooling/arch/arch-rules.unit.test.ts) identify the rule.
import tseslint from "typescript-eslint";

const NO_PROCESS =
  "[no-process-access] domain and application must not read `process`; inject configuration through a port (FR-015).";
const NO_CLOCK = "[no-clock-read] domain and application must not read the clock; use the Clock port.";

export default [
  {
    files: ["packages/domain/src/**/*.ts", "packages/application/src/**/*.ts"],
    languageOptions: { parser: tseslint.parser, sourceType: "module" },
    linterOptions: { reportUnusedDisableDirectives: "off" },
    rules: {
      "no-restricted-globals": ["error", { name: "process", message: NO_PROCESS }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: NO_CLOCK,
        },
        {
          // `new Date(value)` converts a value and is allowed; only the no-argument form reads the clock.
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: NO_CLOCK,
        },
      ],
      "no-restricted-properties": ["error", { object: "performance", property: "now", message: NO_CLOCK }],
    },
  },
];
