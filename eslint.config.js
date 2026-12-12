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
    // The core layer consumes untyped Atlas-derived JSON, so `any` is the honest boundary type
    // until Phase 1+ threads `schemas.ts` through every caller.
    files: ["src/lib/core/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      // The heavy numeric solver keeps the legacy `@ts-nocheck` opt-out, now requiring a reason.
      "@typescript-eslint/ban-ts-comment": ["error", { "ts-nocheck": "allow-with-description" }],
    },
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
