// General lint (research R15). Architecture rules live in eslint.arch.config.mjs + .dependency-cruiser.cjs.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/generated/**",
      "tooling/arch/fixtures/**",
      ".specify/**",
      ".claude/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": "allow-with-description",
          minimumDescriptionLength: 10,
        },
      ],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
    },
  },
  {
    // Type-aware rules for the backend (packages + api + worker).
    files: [
      "packages/*/src/**/*.ts",
      "packages/*/prisma/**/*.ts",
      "apps/api/{src,test}/**/*.ts",
      "apps/worker/{src,test}/**/*.ts",
    ],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      // Nest DI needs runtime class references for decorator metadata, so value imports
      // used only as types must stay value imports in decorated classes.
      "@typescript-eslint/consistent-type-imports": "off",
    },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      // Test doubles often need loose shapes; still no `any`.
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    languageOptions: { globals: { ...globals.browser } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // 005 research R12, SC-012: schedule content is rendered as text only.
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "FR-009: schedule content must be rendered as text; dangerouslySetInnerHTML is banned.",
        },
        {
          selector: "JSXAttribute[name.name='srcDoc']",
          message: "FR-009: schedule content must never be shown as a live page; srcDoc is banned.",
        },
      ],
    },
  },
);
