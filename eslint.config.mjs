import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".twenty-reference/**",
    "evo_website/**",
    "twenty-evo-admissions-app/**",
    "output/**",
    // Separate Expo product with its own ESLint config and CI lane ("Mobile app").
    "mobile/**",
    // Immutable Claude Design export kept as documentation, not runtime code.
    "docs/design/evo-platform/prototype/**",
    // Parked UI drafts. Not imported by the Next.js app.
    "docs/drafts/**",
  ]),
]);

export default eslintConfig;
