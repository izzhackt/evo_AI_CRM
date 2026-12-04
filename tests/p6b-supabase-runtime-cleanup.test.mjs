import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const repoRoot = new URL("../", import.meta.url);

function source(path) {
  return readFileSync(new URL(path, repoRoot), "utf8");
}

function sourceFiles(directory) {
  return readdirSync(new URL(directory, repoRoot), { withFileTypes: true }).flatMap(
    (entry) => {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.(?:ts|tsx)$/.test(entry.name) ? [path] : [];
    },
  );
}

test("P6B leaves one Supabase-backed staff runtime and no legacy database fallback", () => {
  for (const path of [
    "src/lib/db.ts",
    "src/lib/actions.ts",
    "src/lib/queries.ts",
    "src/lib/server/canonical-crm-repository.ts",
    "src/lib/server/database.ts",
    "src/lib/server/database-config.ts",
    "src/lib/server/database-status.ts",
    "src/app/api/database/status/route.ts",
    "src/app/api/webhooks/telephony/route.ts",
    "src/app/(staff)/calls/page.tsx",
    "src/app/(staff)/chat/page.tsx",
    "src/app/(staff)/notifications/page.tsx",
    "src/app/(staff)/reports/page.tsx",
  ]) {
    assert.equal(existsSync(new URL(path, repoRoot)), false, path);
  }

  const forbiddenRuntimeReference =
    /(?:better-sqlite3|(?:@\/|\.\.\/|\.\/)lib\/(?:db|actions|queries)(?:["']|\/)|server\/(?:canonical-crm-repository|database(?:-config|-status)?)(?:["']|\/)|(?:@\/|\.\.\/|\.\/)db\/schema)/;
  for (const path of sourceFiles("src")) {
    assert.doesNotMatch(source(path), forbiddenRuntimeReference, path);
  }
});

test("P6B browser proof covers every retired staff and API route", () => {
  const browserProof = source("tests/e2e/supabase-staff-auth.spec.ts");

  for (const path of [
    "/calls",
    "/chat",
    "/notifications",
    "/reports",
    "/api/database/status",
    "/api/webhooks/telephony",
  ]) {
    assert.match(browserProof, new RegExp(path.replaceAll("/", "\\/")), path);
  }
  assert.match(browserProof, /expect\(response\?\.status\(\), path\)\.toBe\(404\)/);
  assert.match(browserProof, /expect\(response\.status\(\), path\)\.toBe\(404\)/);
});

test("P6B foundation harness clears only stale empty lock directories and never masks a live run", () => {
  const harness = source("scripts/test-runners/test-postgres-v2-foundation.sh");

  assert.match(harness, /supabase_lock_pid_file="\$supabase_lock_dir\/pid"/);
  assert.match(harness, /foundation_harness_pid_active\(\)/);
  assert.match(
    harness,
    /existing_harness_pid="\$\(tr -dc '0-9' < "\$supabase_lock_pid_file"\)"/,
  );
  assert.match(
    harness,
    /rm -f -- "\$supabase_lock_pid_file"/,
  );
  assert.match(
    harness,
    /rmdir "\$supabase_lock_dir" >\/dev\/null 2>&1 \|\| true/,
  );
  assert.match(
    harness,
    /Cannot recover the stale EVO local Supabase foundation lock at \$\{supabase_lock_dir\}/,
  );
  assert.match(harness, /printf '%s\\n' "\$\$" >"\$supabase_lock_pid_file"/);
  assert.match(
    harness,
    /Another EVO local Supabase foundation harness is already running: \$\{supabase_lock_dir\}/,
  );
});
