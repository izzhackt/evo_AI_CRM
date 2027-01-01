import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const CONTRACT_PATHS = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "CONTEXT.md",
  ".github/CODEOWNERS",
  // The PR template carries the «Приложение:» line that the «Mobile parity» check reads (AGENTS.md, 25.11.2026).
  ".github/pull_request_template.md",
  "docs/EVO_LAUNCH_PLAN.md",
  "docs/PLAN_CHANGES.md",
  "deploy/fast-app-release.md",
  "deploy/production-release.md",
]);

const CONTRACT_PREFIXES = ["docs/adr/", "docs/design/v3/", ".github/workflows/"];
const MIGRATION_BOUNDARY_PATHS = new Set([
  "scripts/test-runners/test-postgres-authorization.sh",
  "scripts/test-runners/migration-baseline.mjs",
]);
// Code that an end-of-chain database check compares with the migrations (the document catalog, migration 406): a change to it runs
// the migration boundary AND every ordinary code check, so it is never a lightweight path.
const MIGRATION_BOUNDARY_CODE_PATHS = new Set([
  "src/lib/portal/document-catalog.ts",
  "scripts/checks/check-document-catalog-sql.mjs",
  // «Аналитик» против экранов (director_reconciliation): сама сверка и расчёты чисел инструментов и экранов.
  "scripts/checks/director-reconciliation.mjs",
  "scripts/checks/director-reconciliation/rows.mjs",
  "scripts/checks/director-reconciliation/seed.sql",
  "src/lib/server/ai-agents/mcp-tools.ts",
  "src/lib/ai-agents/sales-report.ts",
  "src/lib/ai-agents/admissions-report.ts",
  "src/lib/ai-agents/report-labels.ts",
  "src/lib/admissions-pipeline-steps.ts",
  "src/lib/platform-sales-register-contract.ts",
  "src/lib/sales-evo-rate.ts",
  "src/lib/sales-excel-summary.ts",
  "src/lib/sales-register-view.ts",
  "src/lib/sales-report-totals.ts",
  "src/lib/ai-agents/contract.ts",
  // Числа экранов: этапы и колонки досок, их «Неразобранное», сроки задач, валюты.
  "src/components/staff/pipeline-next/pipeline-stage-view.ts",
  "src/components/staff/queue/due-bucket.ts",
  "src/lib/money-currencies.ts",
  "src/lib/platform-admissions-pipeline-contract.ts",
  "src/lib/platform-organization-time.ts",
  "src/lib/platform-sales-contract.ts",
  "src/lib/platform-task-deadline.ts",
  "src/lib/sales-pipeline-steps.ts",
  "src/lib/study-countries.json",
  "src/lib/study-countries.ts",
  "src/lib/v3/pipeline-stage-ticks.ts",
  "src/lib/v3/sales-board-funnel.ts",
  "src/lib/v3/sales-stage.ts",
  "src/lib/v3/sales-unsorted.ts",
]);
const MIGRATION_BOUNDARY_CODE_PREFIXES = ["src/content/pipelines/"];
const MIGRATION_BOUNDARY_PREFIXES = ["supabase/migrations/", "supabase/tests/"];
const PROSE_EXTENSIONS = new Set([".md", ".mdx", ".txt", ".rst", ".adoc"]);
const DOCUMENT_ASSET_EXTENSIONS = new Set([
  ...PROSE_EXTENSIONS,
  ".docx",
  ".jpeg",
  ".jpg",
  ".pdf",
  ".png",
  ".pptx",
  ".svg",
  ".webp",
]);
// Reviewed proof receipts are documentation; arbitrary JSON remains unknown.
// Versioned portal content drafts (professions, lessons) are editorial
// documentation until a seed-generator slice turns them into migrations.
const CONTENT_DRAFT_PREFIX = "docs/design/portal/content/";
const CONTENT_DRAFT_EXTENSIONS = new Set([".json", ".md"]);
const DOCUMENT_ASSET_PATHS = new Set([
  "docs/evidence/public-student-onboarding-local-2026-09-18.json",
  "docs/qa/student-public-onboarding-177-local-2026-09-18.json",
]);
// Retired on 2026-11-02 (code kept under the tag archive/lead-agent-and-inbox-2026-11-02).
// Only removal of what is left under these roots is accepted; adding or editing
// anything there stays unknown and receives the strongest gates. The shared edge
// proxy config moved to deploy/edge/, which the "deploy/" prefix already covers.
// The SwiftUI client ios/ was retired on 2026-12-03 (replaced by the Expo app in mobile/, ADR 0038).
const RETIRED_ROOT_PREFIXES = ["agent-lead2-inbox/", "evo-lead-agent/", "ios/", "presentations/", "specs/"];
// Root Playwright configs moved to config/playwright/ on 2026-11-02; only their removal is accepted.
const RETIRED_ROOT_PATTERN = /^playwright\..+\.config\.ts$/u;
// Single retired files outside known prefixes; only their removal is accepted.
// The npm-audit allowlist lost its only caller in #821 and was removed on 2026-12-03.
const RETIRED_FILE_PATHS = new Set(["config/npm-audit-allowlist.json"]);
const KNOWN_CODE_PATHS = new Set([
  ".dockerignore",
  ".env.example",
  ".eslintignore",
  ".gitattributes",
  ".gitignore",
  ".nvmrc",
  "Dockerfile",
  "assets/fonts/NotoSans-Regular.ttf",
  "assets/fonts/OFL.txt",
  "assets/fonts/README.md",
  "assets/templates/student-profile.docx",
  // Конфигурация shadcn CLI («Новый вид»): читает только CLI при `shadcn add`, сборка её не использует.
  "components.json",
  "docker-compose.prod.yml",
  "eslint.config.mjs",
  "next.config.ts",
  "package-lock.json",
  "package.json",
  "playwright.config.ts",
  "postcss.config.mjs",
  "tsconfig.json",
]);
const KNOWN_CODE_PREFIXES = [
  "app/",
  // Playwright configs other than the root playwright.config.ts (the tool default).
  "config/playwright/",
  "deploy/",
  "docs/schemas/",
  "e2e/",
  "public/",
  "scripts/",
  "src/",
  "supabase/",
  "tests/",
];
// Expo-приложение (ADR 0038) проверяет собственное задание `mobile` (`npm run check` в mobile/).
// Его пути не требуют ни lint, ни production build веба, и не считаются неизвестными.
const MOBILE_PREFIX = "mobile/";
// Общая поверхность веба, которую приложение импортирует через алиас @web/* (mobile/tsconfig.json,
// mobile/metro.config.js; допустимые импорты стережёт mobile/scripts/check-shared-imports.mjs).
// Серверный код (src/lib/server/) приложению недоступен.
const MOBILE_SHARED_PREFIXES = ["src/lib/", "src/content/", "src/components/portal/"];
const MOBILE_SHARED_EXCLUDED_PREFIXES = ["src/lib/server/"];
const BUILD_PATHS = new Set([
  "assets/fonts/NotoSans-Regular.ttf",
  "assets/fonts/OFL.txt",
  "assets/fonts/README.md",
  "assets/templates/student-profile.docx",
  "next.config.ts",
  "package-lock.json",
  "package.json",
  "postcss.config.mjs",
  "tsconfig.json",
  ".nvmrc",
]);
const BUILD_PREFIXES = ["app/", "docs/schemas/", "public/", "src/"];

function validatePath(path) {
  const segments = path.split("/");
  if (
    !path
    || path.startsWith("/")
    || segments.includes(".")
    || segments.includes("..")
    || path.includes("\\")
    || /[\u0000-\u001f\u007f]/u.test(path)
  ) {
    throw new Error(`Unsafe changed path: ${JSON.stringify(path)}`);
  }
  return path;
}

export function parseNameStatus(buffer) {
  const fields = buffer.toString("utf8").split("\0");
  if (fields.at(-1) === "") fields.pop();
  const entries = [];
  for (let index = 0; index < fields.length; ) {
    const status = fields[index++];
    if (!/^(?:[ACDMRTUXB]|R\d{1,3}|C\d{1,3})$/u.test(status)) {
      throw new Error(`Unsupported git name-status value: ${JSON.stringify(status)}`);
    }
    if (/^[RC]\d{1,3}$/u.test(status)) {
      if (index + 1 >= fields.length) throw new Error(`Truncated ${status} name-status record`);
      entries.push({ status, paths: [validatePath(fields[index++]), validatePath(fields[index++])] });
    } else {
      if (index >= fields.length) throw new Error(`Truncated ${status} name-status record`);
      entries.push({ status, paths: [validatePath(fields[index++])] });
    }
  }
  return entries;
}

function hasPrefix(path, prefixes) {
  return prefixes.some((prefix) => path.startsWith(prefix));
}

function extensionOf(path) {
  const filename = path.slice(path.lastIndexOf("/") + 1);
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot).toLowerCase() : "";
}

function isContractPath(path) {
  return CONTRACT_PATHS.has(path) || hasPrefix(path, CONTRACT_PREFIXES);
}

/** Код, который сверяют с базой: идёт и в проверку миграций, и во все обычные проверки кода. */
function isMigrationBoundaryCodePath(path) {
  return MIGRATION_BOUNDARY_CODE_PATHS.has(path) || hasPrefix(path, MIGRATION_BOUNDARY_CODE_PREFIXES);
}

function isMigrationBoundaryPath(path) {
  return MIGRATION_BOUNDARY_PATHS.has(path) || isMigrationBoundaryCodePath(path)
    || hasPrefix(path, MIGRATION_BOUNDARY_PREFIXES);
}

function isOrdinaryProsePath(path) {
  const extension = extensionOf(path);
  const isRootProse = !path.includes("/") && PROSE_EXTENSIONS.has(extension);
  const isDocumentationAsset = path.startsWith("docs/") && DOCUMENT_ASSET_EXTENSIONS.has(extension);
  const isContentDraft = path.startsWith(CONTENT_DRAFT_PREFIX)
    && CONTENT_DRAFT_EXTENSIONS.has(extension);
  return (isRootProse || isDocumentationAsset || isContentDraft || DOCUMENT_ASSET_PATHS.has(path)) && !isContractPath(path);
}

function isMobilePath(path) {
  return path.startsWith(MOBILE_PREFIX);
}

function isMobileSharedPath(path) {
  return hasPrefix(path, MOBILE_SHARED_PREFIXES) && !hasPrefix(path, MOBILE_SHARED_EXCLUDED_PREFIXES);
}

function isKnownCodePath(path) {
  return KNOWN_CODE_PATHS.has(path)
    || hasPrefix(path, KNOWN_CODE_PREFIXES);
}

function requiresProductionBuild(path) {
  return BUILD_PATHS.has(path) || hasPrefix(path, BUILD_PREFIXES);
}

export function classifyChangedEntries(entries) {
  const paths = [...new Set(entries.flatMap((entry) => entry.paths))];
  const contractPaths = paths.filter(isContractPath);
  const migrationBoundaryPaths = paths.filter(isMigrationBoundaryPath);
  const ordinaryProsePaths = paths.filter(isOrdinaryProsePath);
  const mobilePaths = paths.filter(isMobilePath);
  const mobileSharedPaths = paths.filter(isMobileSharedPath);
  const knownLightweight = new Set([
    ...mobilePaths,
    ...contractPaths,
    ...migrationBoundaryPaths.filter((path) => !isMigrationBoundaryCodePath(path)),
    ...ordinaryProsePaths,
  ]);
  const strongPaths = paths.filter((path) => !knownLightweight.has(path));
  // A deletion, or the old side of a rename, under a retired root is accepted.
  const retiredRemovalPaths = new Set(entries
    .filter((entry) => entry.status === "D" || /^R\d/u.test(entry.status))
    .map((entry) => entry.paths[0])
    .filter((path) => RETIRED_ROOT_PREFIXES.some((prefix) => path.startsWith(prefix))
      || RETIRED_ROOT_PATTERN.test(path)
      || RETIRED_FILE_PATHS.has(path)));
  const rootCodePaths = strongPaths.filter((path) => !retiredRemovalPaths.has(path));
  const unknownPaths = strongPaths.filter((path) => !isKnownCodePath(path) && !retiredRemovalPaths.has(path));
  const codeRequired = strongPaths.length > 0;
  const buildRequired = strongPaths.some(requiresProductionBuild) || unknownPaths.length > 0;

  return {
    has_changes: paths.length > 0,
    ordinary_docs: paths.length > 0 && ordinaryProsePaths.length === paths.length,
    contracts: contractPaths.length > 0,
    migration_boundary: migrationBoundaryPaths.length > 0,
    code: codeRequired,
    lint: rootCodePaths.length > 0,
    build: buildRequired,
    mobile: mobilePaths.length > 0 || mobileSharedPaths.length > 0,
    unknown: paths.length === 0 || unknownPaths.length > 0,
    paths,
    ordinary_prose_paths: ordinaryProsePaths,
    contract_paths: contractPaths,
    migration_boundary_paths: migrationBoundaryPaths,
    mobile_paths: mobilePaths,
    strong_paths: strongPaths,
    unknown_paths: unknownPaths,
  };
}

export function classifyNameStatus(buffer) {
  return classifyChangedEntries(parseNameStatus(buffer));
}

function gitNameStatus(base, head) {
  const result = spawnSync("git", ["diff", "--name-status", "-z", `${base}...${head}`], {
    encoding: null,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`git diff --name-status failed with status ${result.status}`);
  }
  return result.stdout;
}

function parseArguments(argv) {
  const options = { stdin: false, base: null, head: null, githubOutput: null };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--stdin") options.stdin = true;
    else if (argument === "--base") options.base = argv[++index] ?? null;
    else if (argument === "--head") options.head = argv[++index] ?? null;
    else if (argument === "--github-output") options.githubOutput = argv[++index] ?? null;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  const usingGitRange = Boolean(options.base && options.head);
  if (options.stdin === usingGitRange) {
    throw new Error("Choose exactly one input: --stdin or both --base and --head");
  }
  if ((options.base && !options.head) || (!options.base && options.head)) {
    throw new Error("Both --base and --head are required");
  }
  return options;
}

function isMainModule() {
  return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  try {
    const options = parseArguments(process.argv.slice(2));
    const input = options.stdin ? readFileSync(0) : gitNameStatus(options.base, options.head);
    const classification = classifyNameStatus(input);
    if (options.githubOutput) {
      const output = Object.entries(classification)
        .filter(([, value]) => typeof value === "boolean")
        .map(([key, value]) => `${key}=${value}`)
        .join("\n");
      appendFileSync(options.githubOutput, `${output}\n`, "utf8");
    }
    process.stdout.write(`${JSON.stringify(classification)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
