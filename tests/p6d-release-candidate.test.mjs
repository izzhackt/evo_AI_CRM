import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const activeReleaseFiles = [
  ".github/workflows/evo-platform-ci.yml",
  ".github/workflows/evo-fast-pr-checks.yml",
  ".github/workflows/evo-fast-release.yml",
  "package.json",
  "scripts/release/evo-fast-release.sh",
  "scripts/release/fast-release-ci-gate.mjs",
  "scripts/checks/validate-runtime-hardening.mjs",
  "deploy/README.md",
  "deploy/production-release.md",
  "deploy/runtime-hardening.md",
];

const executableLegacy =
  /(?:agent-lead2-inbox|evo-lead-agent|manual-send-worker|backup-sqlite|EVO_DB_PATH|EVO_BACKUP_DIR|EVO_AGENT_|p8(?:u|v|d|b|c|:))/iu;

test("active release authority has no executable legacy topology", async () => {
  for (const path of activeReleaseFiles) {
    let value = await read(path);
    const executableLines = value
      .split(/\r?\n/u)
      .filter((line) => executableLegacy.test(line))
      .filter((line) => !/(?:must not|never|no longer|not |forbid|retir|histor|frozen|absence|zero|exclude|removed|supersed|legacy)/iu.test(line));
    assert.deepEqual(executableLines, [], `${path} retains executable legacy references`);
  }
});

test("obsolete P8 programs are absent from active script and test directories", async () => {
  for (const directory of ["scripts", "tests"]) {
    const entries = await readdir(new URL(`${directory}/`, root), { recursive: true });
    assert.deepEqual(
      entries.filter((entry) => /(?:^|\/)(?:test-)?p8(?:u|v|d|b|c|-)/iu.test(entry)),
      [],
      `${directory} retains obsolete P8 executable programs`,
    );
  }
});

test("the active package exposes one P6D proof and no P8 release entrypoint", async () => {
  const packageJson = JSON.parse(await read("package.json"));
  assert.equal(
    packageJson.scripts["test:p6d:orbstack"],
    "EVO_NODE_BIN=/opt/homebrew/opt/node@22/bin/node EVO_P6D_CANDIDATE_PROOF=1 bash scripts/test-runners/test-postgres-v2-foundation.sh",
  );
  assert.match(packageJson.scripts["test:p6d"], /p6d-release-candidate\.test\.mjs/u);
  assert.deepEqual(
    Object.keys(packageJson.scripts).filter((name) => /^p8|^test:p8/u.test(name)),
    [],
  );
  assert.doesNotMatch(JSON.stringify(packageJson.scripts), /tests\/lead-agent-|scripts\/p8|tests\/p8/u);
});

test("CI and the exact-SHA gate require only the current root successor", async () => {
  const workflow = await read(".github/workflows/evo-platform-ci.yml");
  const fastPr = await read(".github/workflows/evo-fast-pr-checks.yml");
  const gate = await read("scripts/release/fast-release-ci-gate.mjs");
  assert.match(workflow, /^  workflow_dispatch:$/mu);
  assert.match(workflow, /proof_revision:\n        description: Exact current main commit SHA to prove\./u);
  assert.doesNotMatch(workflow, /^  pull_request:|^  push:/mu);
  assert.match(workflow, /^  main_admission:\n    name: Current main admission$/mu);
  assert.match(workflow, /exact\("EVO_EVENT_NAME", "workflow_dispatch"\)/u);
  assert.match(workflow, /exact\("EVO_REF", "refs\/heads\/main"\)/u);
  assert.match(workflow, /EVO_PROOF_REVISION: \$\{\{ inputs\.proof_revision \}\}/u);
  assert.match(workflow, /exact\("EVO_PROOF_REVISION", env\.EVO_SHA\)/u);
  assert.match(workflow, /exact\("EVO_WORKFLOW_SHA", env\.EVO_SHA\)/u);
  assert.match(workflow, /git\/ref\/heads\/main/u);
  assert.match(workflow, /^  crm:\n    name: Main CRM$/mu);
  assert.match(workflow, /^  crm:\n    name: Main CRM\n    needs: main_admission\n    runs-on: ubuntu-latest\n    timeout-minutes: 5$/mu);
  assert.match(workflow, /bash -n scripts\/release\/evo-fast-release\.sh/u);
  assert.match(workflow, /node --check scripts\/release\/evo-production-browser-smoke\.mjs/u);
  assert.match(workflow, /node --check scripts\/release\/fast-release-ledger-gate\.mjs/u);
  assert.match(workflow, /name: Check scoped release source contracts\n        run: >-\n          node --test/u);
  assert.match(workflow, /--test-name-pattern='\^\(CI and the exact-SHA gate require only the current root successor\|active platform CI executes only the root successor product\|workflow binds exact green main to one runner-built immutable release\)\$'/u);
  assert.match(workflow, /tests\/p6d-release-candidate\.test\.mjs\n          tests\/fast-release-control\.test\.mjs/u);
  assert.doesNotMatch(workflow, /crm_node_static|crm_browser|dependency_audit|test:ci:node|test:database:|npm run (?:lint|build|typecheck|test:security|test:unit)|npm (?:ci|install|audit)|playwright install|check-npm-audit-allowlist/u);
  assert.doesNotMatch(workflow, /continue-on-error|always\(\)|secrets\./u);
  assert.doesNotMatch(workflow, /name: EVO Inbox|name: EVO Lead Agent|working-directory: (?:agent-lead2-inbox|evo-lead-agent)|Prepare P8/u);
  assert.match(fastPr, /^  pull_request:$/mu);
  assert.doesNotMatch(fastPr, /^\s+paths(?:-ignore)?:/mu);
  assert.doesNotMatch(fastPr, /^  push:|^  workflow_dispatch:/mu);
  assert.match(fastPr, /^  changed-range:\n    name: Changed range$/mu);
  assert.match(fastPr, /^  fast-checks:\n    name: Fast checks$/mu);
  assert.match(fastPr, /git diff --check origin\/main\.\.\.HEAD/u);
  assert.match(fastPr, /format_base_sha=\$\(git merge-base "\$BASE_SHA" "\$HEAD_SHA"\)/u);
  assert.match(fastPr, /format_head_sha=\$\(git rev-parse "\$HEAD_SHA"\)/u);
  assert.match(fastPr, /node scripts\/checks\/classify-pr-changes\.mjs --base "\$format_base_sha" --head "\$format_head_sha" --github-output "\$GITHUB_OUTPUT"/u);
  for (const output of ["has_changes", "ordinary_docs", "contracts", "migration_boundary", "code", "lint", "build", "mobile", "unknown"]) {
    assert.match(fastPr, new RegExp(`${output}: \\$\\{\\{ steps\\.classify\\.outputs\\.${output} \\}\\}`, "u"));
  }
  assert.doesNotMatch(fastPr, /^  classification_guard:/mu);
  assert.match(fastPr, /^  fast-checks:[\s\S]*test "\$HAS_CHANGES" = "true"/mu);
  assert.match(fastPr, /^  fast-checks:[\s\S]*test "\$UNKNOWN" = "false"/mu);
  assert.match(fastPr, /^  contracts:\n    name: Release contracts$/mu);
  assert.match(fastPr, /if: \$\{\{ needs\.changed-range\.outputs\.contracts == 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}/u);
  assert.match(fastPr, /name: Test release contracts\n        run: npm run verify -- --only contracts/u);
  assert.match(fastPr, /^  lint:\n    name: Lint$/mu);
  assert.match(fastPr, /if: \$\{\{ needs\.changed-range\.outputs\.lint == 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}/u);
  assert.match(fastPr, /name: Lint\n        run: npm run verify -- --only lint/u);
  assert.match(fastPr, /^  build:\n    name: Build$/mu);
  assert.match(fastPr, /if: \$\{\{ needs\.changed-range\.outputs\.build == 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}/u);
  assert.match(fastPr, /name: Build with TypeScript authority\n        run: npm run verify -- --only build/u);
  assert.match(fastPr, /^  mobile:\n    name: Mobile app$/mu);
  assert.match(fastPr, /if: \$\{\{ needs\.changed-range\.outputs\.mobile == 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}/u);
  assert.match(fastPr, /working-directory: mobile\n        run: npm ci/u);
  assert.match(fastPr, /name: Check the mobile app\n        run: npm run verify -- --only mobile/u);
  assert.match(fastPr, /^  migration_boundary:\n    name: Migration boundary$/mu);
  assert.match(fastPr, /if: \$\{\{ needs\.changed-range\.outputs\.migration_boundary == 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}/u);
  assert.match(fastPr, /run: npm run test:database:migration-boundaries/u);
  assert.match(fastPr, /needs:\n      - changed-range\n      - typecheck\n      - tests\n      - preview\n      - contracts\n      - lint\n      - build\n      - mobile\n      - migration_boundary/u);
  // Fast and strict CI (PLAN_CHANGES 22.11.2026, superseding the light checks of #821): every change that is not
  // ordinary docs runs the types and the whole Node test manifest in four parts, all through the one command `npm run verify`.
  assert.match(fastPr, /^  typecheck:\n    name: Types\n    needs: changed-range\n    if: \$\{\{ needs\.changed-range\.outputs\.has_changes == 'true' && needs\.changed-range\.outputs\.ordinary_docs != 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}$/mu);
  assert.match(fastPr, /name: Check types\n        run: npm run verify -- --only typecheck/u);
  assert.match(fastPr, /^  tests:\n    name: Tests \(\$\{\{ matrix\.shard \}\}\/4\)\n    needs: changed-range\n    if: \$\{\{ needs\.changed-range\.outputs\.has_changes == 'true' && needs\.changed-range\.outputs\.ordinary_docs != 'true' && needs\.changed-range\.outputs\.unknown != 'true' \}\}$/mu);
  assert.match(fastPr, /strategy:\n      fail-fast: false\n      matrix:\n        shard: \[1, 2, 3, 4\]/u);
  assert.match(fastPr, /run: npm run verify -- --only tests --shard \$\{\{ matrix\.shard \}\}\/4/u);
  assert.doesNotMatch(fastPr, /run: npm run (?:typecheck|lint|build|test:fast-release|test:ci:node)$/mu);
  // node_modules comes from a cache keyed by the lockfile and Node; only a miss runs `npm ci`.
  assert.equal((fastPr.match(/uses: actions\/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6\.1\.0\n        with:\n          path: node_modules\n          key: node-modules-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\('\.nvmrc', 'package-lock\.json', 'package\.json'\) \}\}/gu) ?? []).length, 6);
  assert.equal((fastPr.match(/if: \$\{\{ steps\.deps\.outputs\.cache-hit != 'true' \}\}\n        run: npm ci/gu) ?? []).length, 6);
  // Inspect command invocations, not source paths such as supabase/migrations/.
  assert.doesNotMatch(fastPr, /(?:^|[\n;&|]|\brun:)\s*(?:(?:npx|pnpm\s+(?:exec|dlx)|yarn\s+(?:exec|dlx)|npm\s+exec(?:\s+--)?)\s+)?(?:playwright|supabase)(?:@[^\s/]+)?(?:\s|$)/imu);
  assert.doesNotMatch(fastPr, /(?:^|[\n;&|]|\brun:)\s*(?:npm|pnpm|yarn)\s+(?:run\s+)?test:(?:database:local|security|unit)(?:\b|:)/imu);
  assert.match(gate, /"Main CRM"/u);
  assert.doesNotMatch(gate, /"EVO Inbox"|"EVO Lead Agent"/u);
});

test("P6D proof accepts only process-provided real local Supabase authority", async () => {
  const harness = await read("scripts/test-runners/test-p6d-release-candidate-orbstack.mjs");
  const foundation = await read("scripts/test-runners/test-postgres-v2-foundation.sh");
  assert.match(foundation, /node_bin="\$\{EVO_NODE_BIN:-\}"/u);
  assert.match(foundation, /node_bin="\$\(command -v node \|\| true\)"/u);
  assert.match(
    foundation,
    /Node 22 binary is required via EVO_NODE_BIN or PATH/u,
  );
  for (const name of [
    "EVO_P6D_SUPABASE_API_URL",
    "EVO_P6D_SUPABASE_PUBLISHABLE_KEY",
    "EVO_P6D_SUPABASE_SECRET_KEY",
    "EVO_P6D_ORGANIZATION_ID",
    "EVO_P6D_ADMIN_EMAIL",
    "EVO_P6D_ADMIN_PASSWORD",
  ]) {
    assert.match(harness, new RegExp(name, "u"));
    assert.match(foundation, new RegExp(name, "u"));
  }
  assert.doesNotMatch(harness, /abcdefghijklmnopqrst\.supabase\.co|sb_publishable_.*randomBytes|sb_secret_.*randomBytes/u);
  assert.match(harness, /linux\/amd64/u);
  assert.match(harness, /org\.opencontainers\.image\.revision/u);
  assert.match(harness, /NODE_EXTRA_CA_CERTS/u);
  assert.match(harness, /supabase\.evoadmissions\.com/u);
  assert.match(harness, /\.listen\(443,'127\.0\.0\.1'\)/u);
  assert.doesNotMatch(harness, /NODE_ENV: "development"/u);
  assert.match(harness, /evo_p6d_\$\{suffix\}_waha_sessions/u);
  assert.match(harness, /evo_p6d_\$\{suffix\}_clamav_signatures/u);
  assert.match(harness, /\["app", "clamav", "waha"\]/u);
  assert.match(harness, /createNetwork\(privateNetwork, \{ internal: true \}\)/u);
  assert.match(harness, /createNetwork\(webNetwork, \{ internal: false \}\)/u);
  assert.match(harness, /Auth|Postgres|Storage/u);
  assert.match(harness, /chromium/u);
  assert.match(harness, /response\.status,\s*503/u);
  assert.match(harness, /components\?\.supabase\?\.status/u);
  assert.match(harness, /components\?\.audit_append\?\.status/u);
  assert.match(harness, /recordCandidateProviderBoundary\(revision\)/u);
  assert.match(harness, /record_messaging_integration_health_event/u);
  assert.match(harness, /p_readiness: "unconfigured"/u);
  assert.match(harness, /p_evidence_kind: "configuration_check"/u);
  assert.match(harness, /readiness\?\.signals\?\.\[`\$\{provider\}_evidence_kind`\]/u);
  assert.doesNotMatch(harness, /\[200, 503\]\.includes/u);
  assert.match(foundation, /EVO_P6D_CANDIDATE_PROOF/u);
});

test("the P6D contract preserves V3 frontend ownership", async () => {
  const changedPaths = await read("docs/EVO_LAUNCH_PLAN.md");
  assert.match(changedPaths, /It does not edit `src\/lib\/v3\/\*`/u);
});
