import eslint from "@eslint/js";
import globals from "globals";
import svelte from "eslint-plugin-svelte";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: ["dist/", "node_modules/", ".astro/", ".svelte-kit/", "src/scripts/", "tests/", "tests-core/"],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  ...svelte.configs["flat/recommended"],
  ...svelte.configs["flat/prettier"],
  {
    files: ["**/*.svelte", "**/*.svelte.ts", "**/*.svelte.js"],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
      },
    },
  },
  {
    // The core layer, the stores and the UI / feature layers consume untyped Atlas-derived JSON, so
    // `any` is the honest boundary type until later phases thread `schemas.ts` through every caller.
    files: [
      "src/lib/core/**/*.ts",
      "src/lib/stores/**/*.ts",
      "src/lib/ui/**/*.{ts,svelte}",
      "src/lib/features/**/*.{ts,svelte}",
    ],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      // The heavy numeric solver keeps the legacy `@ts-nocheck` opt-out, now requiring a reason.
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-nocheck": "allow-with-description" }],
    },
  },
  {
    // The data store keeps plain Map/Set indexes and signals changes with an explicit `dataVersion`
    // counter, so those collections are deliberately non-reactive.
    files: ["src/lib/stores/**/*.ts"],
    rules: { "svelte/prefer-svelte-reactivity": "off" },
  },
  {
    files: ["src/**/*.{ts,js,svelte}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      semi: ["error", "always"],
      "no-unused-vars": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "prefer-const": "warn",
      "no-var": "error",
    },
  },
);
