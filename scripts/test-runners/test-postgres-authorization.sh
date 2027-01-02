#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
deadline_runner="$repo_root/scripts/test-runners/run-command-with-deadline.mjs"
container_name="evo-platform-authz-$RANDOM-$$"
postgres_image="$("$repo_root/scripts/local-dev/resolve-postgres-test-image.sh")"
test_database="evo_platform_authorization"
health_timeout_seconds="${EVO_POSTGRES_HEALTH_TIMEOUT_SECONDS:-300}"
p2b_drift_log="$(mktemp -t evo-p2b-owner-drift.XXXXXX)"
p2h_acl_mutation_log="$(mktemp -t evo-p2h-acl-mutation.XXXXXX)"
p2h_policy_mutation_log="$(mktemp -t evo-p2h-policy-mutation.XXXXXX)"
p2h_download_order_mutation_log="$(
  mktemp -t evo-p2h-download-order-mutation.XXXXXX
)"
p2h_review_order_mutation_log="$(
  mktemp -t evo-p2h-review-order-mutation.XXXXXX
)"
p6c_concurrency_setup_log="$(mktemp -t evo-p6c-concurrency-setup.XXXXXX)"
p6c_concurrency_worker_a_log="$(mktemp -t evo-p6c-concurrency-a.XXXXXX)"
p6c_concurrency_worker_b_log="$(mktemp -t evo-p6c-concurrency-b.XXXXXX)"
p6c_concurrency_assert_log="$(mktemp -t evo-p6c-concurrency-assert.XXXXXX)"
p6c_concurrency_worker_a_pid=""
p6d_concurrency_worker_a_log="$(mktemp -t evo-p6d-concurrency-a.XXXXXX)"
p6d_concurrency_worker_b_log="$(mktemp -t evo-p6d-concurrency-b.XXXXXX)"
p6d_concurrency_assert_log="$(mktemp -t evo-p6d-concurrency-assert.XXXXXX)"
p6d_concurrency_worker_a_pid=""
p8r4_cutover_guard_log="$(mktemp -t evo-p8r4-cutover-guard.XXXXXX)"
p7aj_journal_contract_log="$(mktemp -t evo-p7aj-journal-contract.XXXXXX)"
ai_agent_p2_stale_rerun_log="$(mktemp -t evo-ai-agent-p2-stale-rerun.XXXXXX)"
ai_agent_p3_stale_rerun_log="$(mktemp -t evo-ai-agent-p3-stale-rerun.XXXXXX)"
ai_agent_p4_stale_rerun_log="$(mktemp -t evo-ai-agent-p4-stale-rerun.XXXXXX)"
u2_concurrency_worker_a_log="$(mktemp -t evo-u2-concurrency-a.XXXXXX)"
u2_concurrency_worker_b_log="$(mktemp -t evo-u2-concurrency-b.XXXXXX)"
u2_concurrency_assert_log="$(mktemp -t evo-u2-concurrency-assert.XXXXXX)"
u2_concurrency_worker_a_pid=""
u6c_concurrency_setup_log="$(mktemp -t evo-u6c-concurrency-setup.XXXXXX)"
u6c_concurrency_worker_a_log="$(mktemp -t evo-u6c-concurrency-a.XXXXXX)"
u6c_concurrency_worker_b_log="$(mktemp -t evo-u6c-concurrency-b.XXXXXX)"
u6c_concurrency_assert_log="$(mktemp -t evo-u6c-concurrency-assert.XXXXXX)"
u6c_concurrency_worker_a_pid=""
p113c_concurrency_setup_log="$(mktemp -t evo-p113c-concurrency-setup.XXXXXX)"
p113c_concurrency_worker_a_log="$(mktemp -t evo-p113c-concurrency-a.XXXXXX)"
p113c_concurrency_worker_b_log="$(mktemp -t evo-p113c-concurrency-b.XXXXXX)"
p113c_concurrency_assert_log="$(mktemp -t evo-p113c-concurrency-assert.XXXXXX)"
p113c_concurrency_worker_a_pid=""
e5c_concurrency_setup_log="$(mktemp -t evo-e5c-concurrency-setup.XXXXXX)"
e5c_concurrency_worker_a_log="$(mktemp -t evo-e5c-concurrency-a.XXXXXX)"
e5c_concurrency_worker_b_log="$(mktemp -t evo-e5c-concurrency-b.XXXXXX)"
e5c_concurrency_assert_log="$(mktemp -t evo-e5c-concurrency-assert.XXXXXX)"
e5c_concurrency_worker_a_pid=""
p135_worker_pid=""
a137_worker_pid=""

cleanup() {
  if [[ -n "$a137_worker_pid" ]]; then
    kill "$a137_worker_pid" >/dev/null 2>&1 || true
    wait "$a137_worker_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$p135_worker_pid" ]]; then
    kill "$p135_worker_pid" >/dev/null 2>&1 || true
    wait "$p135_worker_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$p6c_concurrency_worker_a_pid" ]]; then
    kill "$p6c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$p6c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$p6d_concurrency_worker_a_pid" ]]; then
    kill "$p6d_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$p6d_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$u2_concurrency_worker_a_pid" ]]; then
    kill "$u2_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$u2_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$u6c_concurrency_worker_a_pid" ]]; then
    kill "$u6c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$u6c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$p113c_concurrency_worker_a_pid" ]]; then
    kill "$p113c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$p113c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  if [[ -n "$e5c_concurrency_worker_a_pid" ]]; then
    kill "$e5c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
    wait "$e5c_concurrency_worker_a_pid" >/dev/null 2>&1 || true
  fi
  node "$deadline_runner" 30000 docker rm -f "$container_name" \
    >/dev/null 2>&1 || true
  rm -f -- \
    "$p2b_drift_log" \
    "$p2h_acl_mutation_log" \
    "$p2h_policy_mutation_log" \
    "$p2h_download_order_mutation_log" \
    "$p2h_review_order_mutation_log" \
    "$p6c_concurrency_setup_log" \
    "$p6c_concurrency_worker_a_log" \
    "$p6c_concurrency_worker_b_log" \
    "$p6c_concurrency_assert_log" \
    "$p6d_concurrency_worker_a_log" \
    "$p6d_concurrency_worker_b_log" \
    "$p6d_concurrency_assert_log" \
    "$p8r4_cutover_guard_log" \
    "$p7aj_journal_contract_log" \
    "$ai_agent_p2_stale_rerun_log" \
    "$ai_agent_p3_stale_rerun_log" \
    "$ai_agent_p4_stale_rerun_log" \
    "$u2_concurrency_worker_a_log" \
    "$u2_concurrency_worker_b_log" \
    "$u2_concurrency_assert_log" \
    "$u6c_concurrency_setup_log" \
    "$u6c_concurrency_worker_a_log" \
    "$u6c_concurrency_worker_b_log" \
    "$u6c_concurrency_assert_log" \
    "$p113c_concurrency_setup_log" \
    "$p113c_concurrency_worker_a_log" \
    "$p113c_concurrency_worker_b_log" \
    "$p113c_concurrency_assert_log" \
    "$e5c_concurrency_setup_log" \
    "$e5c_concurrency_worker_a_log" \
    "$e5c_concurrency_worker_b_log" \
    "$e5c_concurrency_assert_log"
}
trap cleanup EXIT

# Runs supabase/tests/platform_permission_once.sql (migration 310) and insists on its marker: the exit
# code of psql alone would pass a file that stopped early (a stray \q) without proving anything.
# $1 is extra psql arguments ("" for the full suite, "-v pw_sets_only=1" for the end-of-chain run).
run_permission_once_suite() {
  local suite_log
  suite_log="$(docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 $1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -f /workspace/supabase/tests/platform_permission_once.sql </dev/null)"
  printf '%s\n' "$suite_log"
  if ! grep -q 'PW310_PERMISSION_ONCE_SUITE_PASSED' <<<"$suite_log"; then
    echo "platform_permission_once.sql did not reach its PASSED marker ($1)" >&2
    return 1
  fi
}

if [[ ! "$health_timeout_seconds" =~ ^[0-9]+$ ]] \
  || (( health_timeout_seconds < 60 || health_timeout_seconds > 600 )); then
  echo "EVO_POSTGRES_HEALTH_TIMEOUT_SECONDS must be an integer from 60 to 600" >&2
  exit 1
fi

# Boundary mode (docs/PLAN_CHANGES.md, 22.11.2026). Default `full` is the whole chain, exactly as before.
#   EVO_MIGRATION_BOUNDARY_MODE=auto  restore the saved baseline from EVO_MIGRATION_BASELINE_DIR when the planner
#                                     (scripts/test-runners/migration-baseline.mjs) proves the change is additions only;
#                                     otherwise fall back to the whole chain and say why in the log;
#   EVO_MIGRATION_BOUNDARY_MODE=save  whole chain, then save the database after the last migration (before the
#                                     end-of-chain checks) into EVO_MIGRATION_BASELINE_DIR, with a manifest at the end.
boundary_mode="${EVO_MIGRATION_BOUNDARY_MODE:-full}"
baseline_dir="${EVO_MIGRATION_BASELINE_DIR:-}"
baseline_planner="$repo_root/scripts/test-runners/migration-baseline.mjs"
baseline_archive_name="data.tar.zst"
postgres_data_dir="/var/lib/postgresql/data"
chain_mode="full"
fast_migrations=()

case "$boundary_mode" in
  full)
    echo "MIGRATION_BOUNDARY_MODE=full reason=\"default: whole migration chain\""
    ;;
  save)
    if [[ -z "$baseline_dir" ]] || ! command -v zstd >/dev/null 2>&1; then
      echo "EVO_MIGRATION_BOUNDARY_MODE=save needs EVO_MIGRATION_BASELINE_DIR and zstd" >&2
      exit 1
    fi
    node "$baseline_planner" precheck-save --repo "$repo_root"
    mkdir -p "$baseline_dir"
    rm -f -- "$baseline_dir/baseline.json" "$baseline_dir/$baseline_archive_name"
    echo "MIGRATION_BOUNDARY_MODE=full reason=\"saving a baseline after the whole chain\""
    ;;
  auto)
    # The decision is made by the planner of the BASELINE's source commit (main), never by the planner of the change
    # under test, so a PR cannot edit the rules it is judged by. No readable baseline or no such planner: whole chain.
    # This protects against ACCIDENTS and planner bugs, not against a hostile PR: such a PR could still replace this
    # preamble or the workflow. That case is covered by code review and branch protection, not by this script.
    trusted_planner=""
    plan_output=""
    plan_reason=""
    # A missing manifest is the ordinary cache miss: under `set -e` a failing read must not end the run silently.
    baseline_source_rev=""
    if [[ -n "$baseline_dir" && -f "$baseline_dir/baseline.json" ]]; then
      baseline_source_rev="$(sed -n 's/.*"sourceRev": *"\([0-9a-f]\{40\}\)".*/\1/p' "$baseline_dir/baseline.json" 2>/dev/null)" \
        || baseline_source_rev=""
      baseline_source_rev="${baseline_source_rev%%$'\n'*}"
    fi
    if [[ -n "$baseline_source_rev" ]]; then
      trusted_planner_dir="$(mktemp -d -t evo-trusted-planner.XXXXXX)"
      if git -C "$repo_root" show "$baseline_source_rev:scripts/test-runners/migration-baseline.mjs" \
        >"$trusted_planner_dir/migration-baseline.mjs" 2>/dev/null; then
        trusted_planner="$trusted_planner_dir/migration-baseline.mjs"
      fi
    fi
    if [[ -z "$trusted_planner" ]]; then
      plan_reason="no baseline, or its trusted planner is not in this clone"
    elif plan_output="$(node "$trusted_planner" plan --repo "$repo_root" --baseline-dir "$baseline_dir" --image "$postgres_image")"; then
      while IFS= read -r plan_line; do
        case "$plan_line" in
          "MODE "*) chain_mode="${plan_line#MODE }" ;;
          "REASON "*) plan_reason="${plan_line#REASON }" ;;
          "NEW "*) fast_migrations+=("${plan_line#NEW }") ;;
        esac
      done <<<"$plan_output"
    elif [[ -n "$trusted_planner" ]]; then
      chain_mode="full"
      plan_reason="the planner itself failed"
    fi
    rm -rf -- "${trusted_planner_dir:-/nonexistent-evo-dir}"
    if [[ "$chain_mode" == "fast" ]] && ! command -v zstd >/dev/null 2>&1; then
      chain_mode="full"
      plan_reason="zstd is unavailable to unpack the baseline"
    fi
    if [[ "$chain_mode" != "fast" ]]; then
      chain_mode="full"
      fast_migrations=()
    fi
    echo "MIGRATION_BOUNDARY_MODE=$chain_mode reason=\"${plan_reason:-the planner printed no decision}\" new_migrations=${#fast_migrations[@]}"
    ;;
  *)
    echo "EVO_MIGRATION_BOUNDARY_MODE must be full, auto or save" >&2
    exit 1
    ;;
esac

# Fast mode applies only the planner's new migrations on top of the restored baseline; the loop below skips the rest.
fast_applied=0
is_fast_migration() {
  local candidate
  (( ${#fast_migrations[@]} > 0 )) || return 1
  for candidate in "${fast_migrations[@]}"; do
    [[ "$candidate" == "$1" ]] && return 0
  done
  return 1
}

wait_for_postgres_healthy() {
  health_status=""
  health_deadline=$((SECONDS + health_timeout_seconds))
  while (( SECONDS < health_deadline )); do
    if health_status="$(
      node "$deadline_runner" 15000 docker inspect \
        --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}' \
        "$container_name" 2>/dev/null
    )"; then
      :
    else
      health_status="docker_unavailable"
    fi
    [[ "$health_status" == "healthy" ]] && break
    sleep 1
  done

  if [[ "$health_status" != "healthy" ]]; then
    echo \
      "Pinned Supabase Postgres container did not become healthy within ${health_timeout_seconds}s (last status: ${health_status:-unknown})" \
      >&2
    node "$deadline_runner" 15000 docker logs --tail 120 "$container_name" \
      >&2 || true
    exit 1
  fi
}

container_run_args=(
  --name "$container_name"
  --network none
  --env POSTGRES_PASSWORD=postgres
  --mount "type=bind,src=$repo_root,dst=/workspace,readonly"
  "$postgres_image"
)
if [[ "$chain_mode" == "fast" ]]; then
  # Restore the saved data directory into a fresh container of the same image, then start it.
  node "$deadline_runner" 120000 docker create "${container_run_args[@]}" >/dev/null
  zstd -dc -q -- "$baseline_dir/$baseline_archive_name" \
    | docker cp - "$container_name:$(dirname "$postgres_data_dir")"
  node "$deadline_runner" 120000 docker start "$container_name" >/dev/null
else
  node "$deadline_runner" 120000 docker run --detach "${container_run_args[@]}" >/dev/null
fi

wait_for_postgres_healthy

docker exec "$container_name" \
  pg_isready -h 127.0.0.1 -U postgres -d postgres >/dev/null
postgres_image_id="$(
  docker inspect --format '{{.Image}}' "$container_name"
)"
if [[ "$chain_mode" == "full" ]]; then
  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "postgres" \
    -c "CREATE DATABASE ${test_database} TEMPLATE template0;"
  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -c "COMMENT ON DATABASE ${test_database} IS 'EVO disposable authorization and queue contract test';"
  docker exec \
    --env PGPASSWORD=postgres \
    "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U supabase_admin -d "$test_database" \
    -c "GRANT anon, authenticated, service_role, supabase_auth_admin, supabase_admin TO postgres;"
  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -f /workspace/supabase/tests/bootstrap_supabase.sql

  # Prove migration 040 fails closed instead of adopting a browser-owned object
  # from a pre-existing namespace. The ordinary migration loop then proves that
  # empty owner drift is safely normalized and remains idempotent.
  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -c "SET ROLE authenticated; CREATE TABLE platform.p2b_untrusted_owner_probe (id integer); RESET ROLE;"

  if docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -f /workspace/supabase/migrations/040_platform_namespaces_and_secret_containment.sql \
    >"$p2b_drift_log" 2>&1; then
    echo "migration 040 unexpectedly adopted a browser-owned schema object" >&2
    exit 1
  fi

  if ! grep -Fq \
    "Platform schema owner drift contains non-postgres objects" \
    "$p2b_drift_log"; then
    echo "migration 040 failed for the wrong owner-drift reason" >&2
    sed -n '1,80p' "$p2b_drift_log" >&2
    exit 1
  fi

  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -c "DROP TABLE platform.p2b_untrusted_owner_probe;"
fi

while IFS= read -r migration; do
  # Fast mode: the restored baseline already holds every earlier migration and the checks that ran with it.
  if [[ "$chain_mode" == "fast" ]]; then
    is_fast_migration "$migration" || continue
    fast_applied=$((fast_applied + 1))
  fi
  # Migration 423 widens the live WhatsApp media bucket by audio/mp4. Production already holds that bucket (config.toml made it
  # with the 062 set), so the chain seeds it exactly that way first; the suite then proves the bucket was widened.
  if [[ "$(basename "$migration")" == *_platform_wazzup_media.sql ]]; then
    docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('platform-whatsapp-media', 'platform-whatsapp-media', FALSE, 52428800,
  ARRAY['application/octet-stream', 'application/pdf', 'image/gif', 'image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/ogg',
    'audio/wav', 'video/mp4'])
ON CONFLICT (id) DO NOTHING;
SQL
  fi
  # Migration 429 reopens the Wazzup replies 325 hid as automatic. The chain first seeds a synthetic chat with such replies
  # (committed), exactly as production held them; the 429 suite then proves they were projected.
  if [[ "$(basename "$migration")" == *_platform_wazzup_show_all_echoes.sql ]]; then
    docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_show_all_echoes_pre429.sql </dev/null
  fi
  # Preserve one migration-060-compatible direct-chat identity just before
  # 085. Its short numeric identifier is intentionally outside U3's supported
  # E.164-sized range, so the forward migration must leave it untouched rather
  # than aborting the whole upgrade.
  if [[ "$(basename "$migration")" == 085_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_receive_only_sales_pre085.sql
  fi

  # P8R4 must refuse a cutover while earlier synthetic acceptance fixtures
  # still contain queued work on a non-target WAHA session. Prove the guard
  # first, then normalize only those disposable fixture identities so the
  # exact target migration and its current-boundary suite can run.
  if [[ "$(basename "$migration")" == 080_* ]]; then
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$p8r4_cutover_guard_log" 2>&1; then
      echo "migration 080 unexpectedly accepted non-target queued manual work" >&2
      exit 1
    fi
    if ! grep -Fq \
      "Live manual-send work uses a non-target WAHA session" \
      "$p8r4_cutover_guard_log"; then
      echo "migration 080 failed for the wrong cutover-guard reason" >&2
      sed -n '1,120p' "$p8r4_cutover_guard_log" >&2
      exit 1
    fi

    docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
SET session_replication_role = replica;
UPDATE platform.communication_conversations AS conversation
SET waha_session_name = 'evo-inbox'
WHERE conversation.waha_session_name LIKE 'evo-inbox-synthetic-%'
  AND EXISTS (
    SELECT 1
    FROM platform_private.durable_work_items AS item
    JOIN platform.manual_send_authorizations AS authorization_row
      ON authorization_row.organization_id = item.organization_id
     AND authorization_row.id = item.manual_send_authorization_id
    WHERE item.kind = 'manual_whatsapp_send'
      AND item.state IN ('queued', 'leased', 'retry_wait')
      AND authorization_row.organization_id = conversation.organization_id
      AND authorization_row.conversation_id = conversation.id
  );
SET session_replication_role = origin;
SQL
  fi

  # Seed one exact historical crm_primary health/observation tuple before
  # migration 082. The post-migration acceptance proves it is not renamed,
  # deleted or exposed as current health, then the harness removes the fixture.
  if [[ "$(basename "$migration")" == 082_* ]]; then
    docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
SET session_replication_role = replica;
INSERT INTO platform.organizations (id, name)
VALUES (
  '82000000-0000-4000-8000-000000000900',
  'P8R6 historical session fixture'
);

INSERT INTO platform_private.provider_webhook_events (
  id, organization_id, provider, provider_account_ref,
  provider_conversation_ref, provider_event_variant_ref,
  provider_request_id, waha_session_name, payload_id, event_type,
  provider_occurred_at, verification_status, raw_payload,
  verification_headers, verification_evidence_ref, payload_sha256,
  received_at, request_id
) VALUES (
  '82000000-0000-4000-8000-000000000901',
  '82000000-0000-4000-8000-000000000900',
  'waha', 'waha:crm_primary', NULL, NULL,
  'p8r6-historical-crm-status', 'crm_primary',
  'p8r6-historical-crm-status', 'session.status',
  '2026-08-22 09:00:00+06', 'verified',
  '{"event":"session.status","session":"crm_primary","payload":{"name":"crm_primary","status":"LEGACY_WORKING"}}',
  '{"hmac_verified":true}', 'synthetic:p8r6:historical-crm',
  repeat('82', 32), '2026-08-22 09:00:01+06',
  '82000000-0000-4000-8000-000000000903'
);

INSERT INTO platform_private.waha_session_observations (
  id, organization_id, source_webhook_event_id, waha_session_name,
  status, observed_at, request_id, created_at
) VALUES (
  '82000000-0000-4000-8000-000000000902',
  '82000000-0000-4000-8000-000000000900',
  '82000000-0000-4000-8000-000000000901',
  'crm_primary', 'LEGACY_WORKING', '2026-08-22 09:00:00+06',
  '82000000-0000-4000-8000-000000000904',
  '2026-08-22 09:00:02+06'
);

INSERT INTO platform.waha_session_health (
  organization_id, waha_session_name, status, observed_at
) VALUES (
  '82000000-0000-4000-8000-000000000900',
  'crm_primary', 'LEGACY_WORKING', '2026-08-22 09:00:00+06'
);
SET session_replication_role = origin;
SQL
  fi

  # Seed one durable U3-era stage immediately before 086. The post-migration
  # U4 suite proves the only allowed legacy normalization and its system audit.
  if [[ "$(basename "$migration")" == 086_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u4_seed_pre086=1 \
      -f /workspace/supabase/tests/platform_sales_workflow_rls.sql
  fi

  # Seed one immutable evo-inbox status event/observation at the migration-101
  # boundary. Migration 102 must preserve that evidence, remove it from current
  # health and reject every attempt to reactivate it.
  if [[ "$(basename "$migration")" == 102_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_crm_primary_waha_authority_pre102.sql
  fi

  # Seed one historical no-scanner clean document immediately before 115.
  # Migration 115 must demote it to error and append an explicit event; it may
  # never synthesize or infer a clean proof for legacy data.
  if [[ "$(basename "$migration")" == 115_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_malware_scanning_pre115.sql
  fi

  # Pin the 189 contract-file defect immediately before 256: the canonical
  # body is in place and the route's service-role call fails on
  # audit_events_action_check without leaving a row. The same suite proves the
  # repair after 256 below.
  if [[ "$(basename "$migration")" == 256_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p256_pre=1 \
      -f /workspace/supabase/tests/platform_case_contract_file_audit_action.sql
  fi

  # Pin the website intake defect immediately before 262: the 240 body is in
  # place and a valid enquiry, called by the service role as the website
  # route does, fails with 42702 on the ambiguous normalized_phone and leaves
  # no row. The same suite proves the repair after 262 below.
  if [[ "$(basename "$migration")" == 262_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p262_pre=1 \
      -f /workspace/supabase/tests/platform_website_lead_intake_fix.sql
  fi

  # «Один список стран» (282, PLAN_CHANGES 16.10.2026). Matched by name, not
  # number, so a renumbering at merge keeps the hook. Immediately BEFORE it:
  # the suite pins what 282 changes (the website receiver's 15-value matrix,
  # a Polish card in the student catalog and a consultation about it, an
  # анкета with PL accepted and «undecided» refused); then 282 must fail
  # closed when a body it edits by fragment has drifted (the website
  # receiver's country list is edited), inside a transaction that the
  # failure rolls back.
  if [[ "$(basename "$migration")" == *_platform_single_country_list.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p282_pre=1 \
      -f /workspace/supabase/tests/platform_single_country_list.sql
    n282_tamper_log="$(mktemp -t evo-n282-fragment-tamper.XXXXXX)"
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      >"$n282_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef('platform.receive_website_lead(uuid,uuid,uuid,text,text,integer,text,text,boolean,text,jsonb,jsonb)'::regprocedure),
  '''Austria'',''Cyprus''',
  '''Austria'',''Cyprus'',''Spain'''
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
    then
      echo "migration 282 accepted an edited receive_website_lead" >&2
      exit 1
    fi
    if ! grep -Fq "a282_replace_drift: platform.receive_website_lead" "$n282_tamper_log"; then
      echo "migration 282 failed for the wrong drift reason" >&2
      sed -n '1,60p' "$n282_tamper_log" >&2
      exit 1
    fi
    rm -f "$n282_tamper_log"
  fi

  # «Университеты v2: география и стоимость» (283, PLAN_CHANGES 16.10.2026).
  # Matched by name, not number. Immediately BEFORE it the suite prints one
  # md5 over the definitions and ACLs of the catalogue, favourite,
  # preparation and consultation RPCs that old iPhone builds call; the run
  # after the migration proves they are byte-identical.
  n283_old_rpcs=""
  if [[ "$(basename "$migration")" == *_platform_catalog_geography_costs.sql ]]; then
    n283_old_rpcs="$(docker exec "$container_name" \
      psql -X -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p283_pre=1 \
      -f /workspace/supabase/tests/platform_catalog_geography_costs.sql)"
    if [[ ! "$n283_old_rpcs" =~ ^N283_OLD_RPCS\ [0-9a-f]{32}$ ]]; then
      echo "the 283 pre-run did not print the prior RPC snapshot" >&2
      exit 1
    fi
  fi

  # Migration 260 replaces two of 259's routines wholesale and pins their 259
  # source by md5. Prove that an edited 259 definition makes 260 fail closed
  # (with its own reason), for each of the two, inside a transaction that the
  # failure rolls back; the ordinary apply below then proves nothing was kept.
  if [[ "$(basename "$migration")" == 260_* ]]; then
    for pinned_function in \
      'platform_private.require_private_waha_message_binding()' \
      'platform_private.bind_waha_chat_to_canonical(uuid,uuid)'; do
      # The routine's own name, as migration 260 prints it in its refusal.
      pinned_name="${pinned_function#platform_private.}"
      pinned_name="${pinned_name%%(*}"
      n260_tamper_log="$(mktemp -t evo-n260-pin-tamper.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$pinned_function" \
        -v "migration_file=/workspace/$migration" \
        >"$n260_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after migration 259 */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 260 accepted an edited $pinned_function" >&2
        exit 1
      fi
      if ! grep -Fq \
        "replaces ${pinned_name}(), which is not the migration 259 definition it was written against" \
        "$n260_tamper_log"; then
        echo "migration 260 failed for the wrong pre-image reason ($pinned_function)" >&2
        sed -n '1,60p' "$n260_tamper_log" >&2
        exit 1
      fi
      rm -f "$n260_tamper_log"
    done
  fi

  # «Телефония Beeline KG», срез T2 (права и роли; docs/EVO_TELEPHONY_PLAN_
  # 2026-10-16.md §11). Matched by name, not number, so a renumbering at merge
  # keeps the hook. IMMEDIATELY BEFORE the ordinary apply, inside a transaction
  # that the failure rolls back, the migration must refuse (SQLSTATE 55000) and
  # name its reason in two tampered starts: an active system admin for whom one
  # telephony key is not effective (telephony_rights_admin_missing) and a
  # telephony definition that already exists with another group
  # (telephony_permission_catalog_drift). The ordinary apply below then proves
  # nothing was kept.
  if [[ "$(basename "$migration")" == *_platform_telephony_rights.sql ]]; then
    for t290_case in admin_missing catalog_drift; do
      # `docker exec -i` without `</dev/null` below read the loop's own stdin (the
      # migration list), so every migration after 291 was silently never applied.
      t290_tamper_log="$(mktemp -t evo-t290-final-check.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "t290_case=$t290_case" \
        -v "migration_file=/workspace/$migration" \
        -f /workspace/supabase/tests/platform_telephony_rights_pre.sql \
        >"$t290_tamper_log" 2>&1 </dev/null; then
        echo "migration 291 accepted the tampered start $t290_case" >&2
        exit 1
      fi
      if [[ "$t290_case" == admin_missing ]]; then
        t290_expected_reason='telephony_rights_admin_missing: [1-9][0-9]*'
      else
        t290_expected_reason='telephony_permission_catalog_drift'
      fi
      if ! grep -Eq "ERROR:  55000: $t290_expected_reason" "$t290_tamper_log"; then
        echo "migration 291 failed for the wrong final-check reason ($t290_case)" >&2
        sed -n '1,60p' "$t290_tamper_log" >&2
        exit 1
      fi
      rm -f "$t290_tamper_log"
    done
  fi

  # «Телефония Beeline KG», срез T7b (звонок из «Позвонить» привязан к своему набору,
  # «вызов не принят сотрудником» не даёт «Недозвон» и задачу; первичный импорт — только
  # последние 30 суток; docs/archive/plans/2026-10-16-telephony-plan.md §5.4, §6.1, §14 шаг 11).
  # Matched by name, not number, so a renumbering at merge keeps the hook. IMMEDIATELY BEFORE
  # the ordinary apply the migration must refuse with a312_anchor_drift, inside a
  # transaction that the failure rolls back, for each of the four functions it replaces when
  # that function is edited after its own migration (the md5 pre-image anchors). Right after
  # the migration the suite proves: five closed private functions and no new exposed one;
  # the replaced functions keeping their grants and role checks; the 30-day floor on fixed
  # dates and its old 22.10.2025 lower bound; a full real walk of the import in 30 daily
  # windows; a cursor left behind by a pause marked done by the plan; a switched-off flag
  # writing nothing; and, through the REAL intake, settle and minute tick, the binding of the
  # call to its dial (by the insert trigger, by the dial result, by the fallback key) with
  # no «Недозвон» and no task when the employee did not pick up and the old rules when the
  # employee did, plus idempotency and the org / direction / needs_review boundaries.
  if [[ "$(basename "$migration")" == *_platform_telephony_dial_bind.sql ]]; then
    for t312_pinned in \
      'platform.telephony_maintenance_plan_v1(uuid)' \
      'platform.telephony_runtime_mark_v1(uuid,text,timestamptz,text,jsonb,jsonb)' \
      'platform_private.telephony_automation_decide(uuid,uuid)' \
      'platform.telephony_dial_finish_v1(uuid,uuid,uuid,text,text,integer,text,text)'; do
      t312_tamper_log="$(mktemp -t evo-t312-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t312_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t312_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 312 accepted an edited $t312_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a312_anchor_drift" "$t312_tamper_log"; then
        echo "migration 312 failed for the wrong pre-image reason ($t312_pinned)" >&2
        sed -n '1,60p' "$t312_tamper_log" >&2
        exit 1
      fi
      rm -f "$t312_tamper_log"
    done
  fi

  # «Удаление аккаунта (280): доработки P3» (issue #1192, migration 315, PLAN_CHANGES 21.10.2026).
  # Matched by name, not number, so a renumbering at merge keeps the hook. IMMEDIATELY BEFORE
  # the ordinary apply the migration must refuse with a315_anchor_drift, inside a transaction
  # that the failure rolls back, for each of the seven functions it replaces when that function
  # is edited after 280 (the md5 pre-image anchors; the one SQL-language function is edited at
  # its first SELECT, the PL/pgSQL ones at their first BEGIN).
  if [[ "$(basename "$migration")" == *_platform_account_deletion_p3.sql ]]; then
    for t315_pinned in \
      'platform_private.account_deletion_auth_log_erase(uuid)' \
      'platform.process_account_deletion_v1(uuid)' \
      'platform.complete_account_deletion_v1(uuid)' \
      'platform.mark_account_deletion_done_v1(uuid,text)' \
      'platform_private.account_deletion_plan(platform_private.account_deletion_requests)' \
      'platform_private.account_deletion_queue_row(platform_private.account_deletion_requests)' \
      'platform.staff_account_deletion_detail_v1(uuid)'; do
      t315_tamper_log="$(mktemp -t evo-t315-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t315_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t315_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT CASE WHEN :'pinned_function' LIKE '%queue_row%'
  THEN replace(pg_get_functiondef(:'pinned_function'::regprocedure), 'SELECT jsonb_build_object(',
    'SELECT /* tampered after its own migration */ jsonb_build_object(')
  ELSE replace(pg_get_functiondef(:'pinned_function'::regprocedure), 'BEGIN',
    'BEGIN /* tampered after its own migration */') END AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 315 accepted an edited $t315_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a315_anchor_drift" "$t315_tamper_log"; then
        echo "migration 315 failed for the wrong pre-image reason ($t315_pinned)" >&2
        sed -n '1,60p' "$t315_tamper_log" >&2
        exit 1
      fi
      rm -f "$t315_tamper_log"
    done
  fi

  # Хвосты переноса отчёта продаж и склейки клиентов (миграция 316, PLAN_CHANGES 21.10.2026).
  # Matched by name, not number, so a renumbering at merge keeps the hook. IMMEDIATELY BEFORE the
  # ordinary apply the migration must refuse with a316_anchor_drift, inside a transaction that the
  # failure rolls back, for each of the four functions it edits by fragment when that function is
  # edited after its own migration (the md5 pre-image anchors). The suite itself runs right after
  # the migration (below).
  if [[ "$(basename "$migration")" == *_platform_sales_import_tails.sql ]]; then
    for t316_pinned in \
      'platform_private.acquire_waha_canonical_identity(uuid,uuid,uuid,uuid)' \
      'platform.telephony_lead_calls_v1(uuid,uuid,integer,timestamptz,timestamptz)' \
      'platform.telephony_set_result_v1(uuid,uuid,text,date)' \
      'platform.telephony_lead_recordings_v1(uuid,uuid,uuid[])'; do
      t316_tamper_log="$(mktemp -t evo-t316-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t316_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t316_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 316 accepted an edited $t316_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a316_anchor_drift" "$t316_tamper_log"; then
        echo "migration 316 failed for the wrong pre-image reason ($t316_pinned)" >&2
        sed -n '1,60p' "$t316_tamper_log" >&2
        exit 1
      fi
      rm -f "$t316_tamper_log"
    done
  fi

  # «ИИ-агенты» на Claude Managed Agents (миграция 317, PLAN_CHANGES 22.10.2026). Matched by name, not
  # number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with a317_anchor_drift,
  # inside a transaction that the failure rolls back, when the insert guard of manual_send_authorizations
  # (276) is edited after its own migration: the md5 pre-image anchor of the one function it replaces.
  # A second apply of the finished migration must refuse with a317_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_managed.sql ]]; then
    t317_tamper_log="$(mktemp -t evo-t317-anchor.XXXXXX)"
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      >"$t317_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef('platform_private.guard_ai_autosend_authorization()'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
    then
      echo "migration 317 accepted an edited guard_ai_autosend_authorization" >&2
      exit 1
    fi
    if ! grep -Fq "a317_anchor_drift" "$t317_tamper_log"; then
      echo "migration 317 failed for the wrong pre-image reason" >&2
      sed -n '1,60p' "$t317_tamper_log" >&2
      exit 1
    fi
    rm -f "$t317_tamper_log"
  fi

  # «ИИ-агенты»: три мелкие правки по ревью #1290 (миграция 318, PLAN_CHANGES 23.10.2026). Matched by name,
  # not number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with a318_anchor_drift, inside
  # a transaction that the failure rolls back, for each of the three 317 functions it replaces when that
  # function is edited after its own migration (the md5 pre-image anchors). A second apply of the finished
  # migration must refuse with a318_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_followups.sql ]]; then
    for t318_pinned in \
      'platform.ai_agents_run_authorize_v1(uuid,text,boolean)' \
      'platform.ai_agent_runtime_dispatch_targets_v1(uuid,text)' \
      'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)'; do
      t318_tamper_log="$(mktemp -t evo-t318-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t318_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t318_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 318 accepted an edited $t318_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a318_anchor_drift" "$t318_tamper_log"; then
        echo "migration 318 failed for the wrong pre-image reason ($t318_pinned)" >&2
        sed -n '1,60p' "$t318_tamper_log" >&2
        exit 1
      fi
      rm -f "$t318_tamper_log"
    done
  fi

  # «ИИ-агенты»: два пункта аудита стека 24.10.2026 (миграция 319, PLAN_CHANGES 24.10.2026). Matched by name,
  # not number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with a319_anchor_drift, inside
  # a transaction that the failure rolls back, for each of the ten 317 functions it replaces (three writes, six
  # sensitive reads, the action log) when that function is edited after its own migration (the md5 pre-image
  # anchors). A second apply of the finished migration must refuse with a319_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_hardening.sql ]]; then
    for t319_pinned in \
      'platform.ai_agent_tool_create_task_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_add_note_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_post_digest_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_client_card_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_lead_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_case_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_document_file_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_conversation_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_case_chat_v1(uuid,text,jsonb)' \
      'platform.ai_agent_mcp_log_v1(uuid,text,text,jsonb,text,text,integer)'; do
      t319_tamper_log="$(mktemp -t evo-t319-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t319_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t319_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  'BEGIN',
  'BEGIN /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 319 accepted an edited $t319_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a319_anchor_drift" "$t319_tamper_log"; then
        echo "migration 319 failed for the wrong pre-image reason ($t319_pinned)" >&2
        sed -n '1,60p' "$t319_tamper_log" >&2
        exit 1
      fi
      rm -f "$t319_tamper_log"
    done
  fi

  # «Согласие студента на ИИ-помощников» (миграция 320, PLAN_CHANGES 25.10.2026). Matched by name, not
  # number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with a320_anchor_drift, inside
  # a transaction that the failure rolls back, for each of the nineteen functions it replaces (the account
  # deletion closure of 280, the file resolver and the chat list of 317, the file, the WhatsApp chat and
  # the case chat of 319, and the thirteen Gemini / document recognition functions it patches by fragment:
  # the P1 ticket and its check, the saved-answer read, the P3 poll, claim, put and block, the P4 check,
  # reason words and night summary, the recognition actor check, the two U9 proposal functions) when that
  # function is edited after its own migration (the md5 pre-image anchors). The edit is a comment placed
  # right after the body's opening delimiter, so it works for SQL and PL/pgSQL functions alike. A second
  # apply of the finished migration must refuse with a320_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_student_ai_consent.sql ]]; then
    for t320_pinned in \
      'platform_private.account_deletion_closure(uuid,uuid)' \
      'platform.ai_agent_mcp_file_resolve_v1(text)' \
      'platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_document_file_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_conversation_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_get_case_chat_v1(uuid,text,jsonb)' \
      'platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)' \
      'platform_private.ai_ticket_allowed(platform_private.ai_tickets)' \
      'platform.ai_agent_answer_current_v1(uuid,uuid,text)' \
      'platform_private.ai_memory_poke(uuid,boolean,integer)' \
      'platform_ai_agent.memory_context_v1(uuid,text,integer)' \
      'platform_ai_agent.memory_put_v1(uuid,text,bigint,text,text,uuid,integer,uuid,text)' \
      'platform.ai_agent_memory_v1(uuid,uuid)' \
      'platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])' \
      'platform_private.ai_autosend_reason_ru(text)' \
      'platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)' \
      'platform_private.document_recognition_require_actor(uuid,uuid,uuid,uuid)' \
      'platform.begin_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text)' \
      'platform.request_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text,text)'; do
      t320_tamper_log="$(mktemp -t evo-t320-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t320_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t320_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  '$function$',
  '$function$ /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 320 accepted an edited $t320_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a320_anchor_drift" "$t320_tamper_log"; then
        echo "migration 320 failed for the wrong pre-image reason ($t320_pinned)" >&2
        sed -n '1,60p' "$t320_tamper_log" >&2
        exit 1
      fi
      rm -f "$t320_tamper_log"
    done
  fi

  # Migration 424 anchors (see below): each replaced function, edited after its own migration, must stop the migration.
  if [[ "$(basename "$migration")" == *_platform_wazzup_send.sql ]]; then
    for t424_pinned in \
      'platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)' \
      'platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)' \
      'platform_private.claim_next_manual_whatsapp_send_internal(uuid,integer,text,uuid,uuid)' \
      'platform_private.require_private_manual_send_binding()' \
      'platform_private.wazzup_project_core(uuid,uuid,uuid,uuid,boolean)' \
      'platform.staff_whatsapp_transport_v1(uuid)'; do
      t424_tamper_log="$(mktemp -t evo-t424-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t424_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t424_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  '$function$',
  '$function$ /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 424 accepted an edited $t424_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a424_anchor_drift" "$t424_tamper_log"; then
        echo "migration 424 failed for the wrong pre-image reason ($t424_pinned)" >&2
        sed -n '1,60p' "$t424_tamper_log" >&2
        exit 1
      fi
      rm -f "$t424_tamper_log"
    done
  fi

  # «WhatsApp продаж через Wazzup: приём и запрет отправки» (миграция 325, план этапа 1 EVO_WAZZUP_WHATSAPP_PLAN_2026-10-27,
  # срез W1). Matched by name, not number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with
  # a325_anchor_drift, inside a transaction that the failure rolls back, for each of the twenty-five functions it replaces
  # (the six send paths, the two agent reads, the six Gemini paths with the reason words and the two legacy U9
  # proposals, the five connection-alert
  # functions of 321, the chat-list contact helper of 278 and the two cards of the client and the lead) when that function
  # is edited after its own migration (the md5 pre-image anchors). The edit is a comment placed right after the body's
  # opening delimiter, so it works for SQL and PL/pgSQL functions alike. A second apply of the finished migration must
  # refuse with a325_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_wazzup_intake.sql ]]; then
    for t325_pinned in \
      'platform.ai_agent_tool_send_message_v1(uuid,text,jsonb)' \
      'platform.ai_agent_runtime_whatsapp_authorize_v1(uuid,uuid,uuid,text,uuid)' \
      'platform.ai_agent_runtime_draft_mark_v1(uuid,uuid,text,text,uuid,jsonb)' \
      'platform_private.ai_autosend_check(platform_private.ai_autosend_log,text,text,bigint[])' \
      'platform.request_manual_whatsapp_send_with_authorization(uuid,uuid,uuid,uuid,text,text,text,uuid)' \
      'platform.claim_manual_whatsapp_send_item(uuid,uuid,integer,text,uuid)' \
      'platform.ai_agent_tool_get_conversation_v1(uuid,text,jsonb)' \
      'platform.ai_agent_tool_list_conversations_v1(uuid,text,jsonb)' \
      'platform_ai_agent.inbound_since_v1(timestamptz,uuid,integer)' \
      'platform_private.ai_memory_poke(uuid,boolean,integer)' \
      'platform_ai_agent.memory_context_v1(uuid,text,integer)' \
      'platform_ai_agent.autosend_summary_context_v1(uuid,text,integer)' \
      'platform.ai_agent_ticket_v1(uuid,text,uuid,uuid)' \
      'platform_private.ai_ticket_allowed(platform_private.ai_tickets)' \
      'platform_private.ai_autosend_reason_ru(text)' \
      'platform.request_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text,text)' \
      'platform.begin_gemini_proposal(uuid,uuid,uuid,uuid,text,integer,text)' \
      'platform_private.whatsapp_health_guard(uuid,text)' \
      'platform.whatsapp_health_read_v1(uuid,text)' \
      'platform.whatsapp_health_open_v1(uuid,text,text,text,uuid)' \
      'platform.whatsapp_health_resolve_v1(uuid,text,text,text)' \
      'platform_private.whatsapp_health_make_task(uuid,uuid,uuid,text,text)' \
      'platform_private.waha_conversation_contact(uuid,uuid)' \
      'platform.staff_canonical_client_detail(uuid)' \
      'platform.staff_canonical_lead_detail(uuid)'; do
      t325_tamper_log="$(mktemp -t evo-t325-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t325_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t325_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  '$function$',
  '$function$ /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 325 accepted an edited $t325_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a325_anchor_drift" "$t325_tamper_log"; then
        echo "migration 325 failed for the wrong pre-image reason ($t325_pinned)" >&2
        sed -n '1,60p' "$t325_tamper_log" >&2
        exit 1
      fi
      rm -f "$t325_tamper_log"
    done
  fi

  # «WhatsApp продаж через Wazzup: дополнения этапа 1» (миграция 326, план этапа 1, пробелы срезов W1-W3). Matched by name,
  # not number. IMMEDIATELY BEFORE the ordinary apply the migration must refuse with a326_anchor_drift, inside a transaction
  # that the failure rolls back, for the one function it replaces (the staff read of the WhatsApp path, which gains the last
  # four digits of the channel number) when that function is edited after its own migration (the md5 pre-image anchor).
  # The edit is a comment placed right after the body's opening delimiter. A second apply of the finished migration must
  # refuse with a326_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_wazzup_followups.sql ]]; then
    for t326_pinned in \
      'platform.staff_whatsapp_transport_v1(uuid)'; do
      t326_tamper_log="$(mktemp -t evo-t326-anchor.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$t326_pinned" \
        -v "migration_file=/workspace/$migration" \
        >"$t326_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef(:'pinned_function'::regprocedure),
  '$function$',
  '$function$ /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 326 accepted an edited $t326_pinned" >&2
        exit 1
      fi
      if ! grep -Fq "a326_anchor_drift" "$t326_tamper_log"; then
        echo "migration 326 failed for the wrong pre-image reason ($t326_pinned)" >&2
        sed -n '1,60p' "$t326_tamper_log" >&2
        exit 1
      fi
      rm -f "$t326_tamper_log"
    done
  fi

  # «Вернуть документ без кабинета» (migration 328, PLAN_CHANGES 02.11.2026). Matched by name, not number. IMMEDIATELY BEFORE
  # the ordinary apply the migration must refuse with a328_anchor_drift, inside a transaction that the failure rolls back,
  # when the review wrapper it replaces is edited after 068. A second apply refuses with a328_already_applied (below).
  if [[ "$(basename "$migration")" == *_platform_document_review_without_portal.sql ]]; then
    t328_tamper_log="$(mktemp -t evo-t328-anchor.XXXXXX)"
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      >"$t328_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(
  pg_get_functiondef('platform.review_document_version_with_portal_notification_v1(uuid,uuid,platform.document_review_decision,text,uuid)'::regprocedure),
  '$function$',
  '$function$ /* tampered after its own migration */'
) AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
    then
      echo "migration 328 accepted an edited review wrapper" >&2
      exit 1
    fi
    if ! grep -Fq "a328_anchor_drift" "$t328_tamper_log"; then
      echo "migration 328 failed for the wrong pre-image reason" >&2
      sed -n '1,60p' "$t328_tamper_log" >&2
      exit 1
    fi
    rm -f "$t328_tamper_log"
  fi

  # «Скорость раздела Университеты в CRM» (364). Matched by name, not number. Immediately BEFORE it: an edited body of any
  # of the five functions 364 replaces, drops or mirrors makes it fail closed with its own reason (a364_drift), inside a
  # transaction that the failure rolls back; the ordinary apply below then proves nothing was kept.
  if [[ "$(basename "$migration")" == *_platform_university_catalog_speed.sql ]]; then
    for pinned_function in \
      'platform.staff_catalog_geography_v1(uuid)' \
      'platform_private.catalog_cost_staff_json(platform.catalog_costs)' \
      'platform_private.catalog_city_staff_json(platform.catalog_cities)' \
      'platform.staff_university_catalog(uuid,text,text,text,uuid,integer)' \
      'platform_private.university_catalog_page(uuid,text,text,text,uuid,integer,text[])'; do
      t364_tamper_log="$(mktemp -t evo-t364-pin-tamper.XXXXXX)"
      if docker exec -i "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -v "pinned_function=$pinned_function" \
        -v "migration_file=/workspace/$migration" \
        >"$t364_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT regexp_replace(pg_get_functiondef(:'pinned_function'::regprocedure), '\$function\$\s*$',
  E'\n-- tampered before migration 364\n$function$\n') AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
      then
        echo "migration 364 accepted an edited $pinned_function" >&2
        exit 1
      fi
      if ! grep -Fq "a364_drift: $pinned_function" "$t364_tamper_log"; then
        echo "migration 364 failed for the wrong drift reason ($pinned_function)" >&2
        sed -n '1,60p' "$t364_tamper_log" >&2
        exit 1
      fi
      rm -f "$t364_tamper_log"
    done
  fi

  # «Скорость «Студентов»: числа вкладок» (370). Matched by name, not number. Immediately BEFORE it: a counts body whose
  # row-by-row call is not the one 370 was written against makes it fail closed with a370_anchor_drift, inside a transaction
  # that the failure rolls back; the ordinary apply below then proves nothing was kept.
  if [[ "$(basename "$migration")" == *_platform_student_queue_counts_speed.sql ]]; then
    t370_tamper_log="$(mktemp -t evo-t370-anchor-tamper.XXXXXX)"
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      >"$t370_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(pg_get_functiondef('platform.staff_student_case_queue_counts_v1(text,text,uuid,text,text)'::regprocedure),
  'private.platform_can_read_student_case(c.organization_id, c.id)',
  'private.platform_can_read_student_case(c.organization_id, c.id) IS TRUE') AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
    then
      echo "migration 370 accepted an edited counts body" >&2
      exit 1
    fi
    if ! grep -Fq "a370_anchor_drift" "$t370_tamper_log"; then
      echo "migration 370 failed for the wrong drift reason" >&2
      sed -n '1,60p' "$t370_tamper_log" >&2
      exit 1
    fi
    rm -f "$t370_tamper_log"
  fi

  # «Поиск и фильтр по стране дела» (375). Matched by name, not number. Immediately BEFORE it: a board body whose country
  # filter is not the one 375 was written against makes it fail closed with a375_replace_drift, inside a transaction that
  # the failure rolls back (the three patches before it too); the ordinary apply below then proves nothing was kept.
  if [[ "$(basename "$migration")" == *_platform_case_country_search.sql ]]; then
    t375_tamper_log="$(mktemp -t evo-t375-fragment-tamper.XXXXXX)"
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      >"$t375_tamper_log" 2>&1 <<'SQL'
BEGIN;
SELECT replace(pg_get_functiondef('platform.staff_admissions_pipeline_board_v1(uuid,text,text,text)'::regprocedure),
  'AND (p_country IS NULL OR c.target_country = p_country)',
  'AND (p_country IS NULL OR c.target_country = lower(p_country))') AS tampered_definition \gset
:tampered_definition ;
\i :migration_file
SQL
    then
      echo "migration 375 accepted an edited board body" >&2
      exit 1
    fi
    if ! grep -Fq "a375_replace_drift: platform.staff_admissions_pipeline_board_v1" "$t375_tamper_log"; then
      echo "migration 375 failed for the wrong drift reason" >&2
      sed -n '1,60p' "$t375_tamper_log" >&2
      exit 1
    fi
    rm -f "$t375_tamper_log"
  fi
  # China has no «Новые»/«Подбор вузов» step (platform_china_entry_stage, 29.12): the pre-seed commits China cases standing in
  # those steps right before the migration; the suite after it proves only they moved.
  if [[ "$(basename "$migration")" == *_platform_china_entry_stage.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_china_entry_stage_pre.sql </dev/null
  fi
  # The company expenses journal (platform_company_expenses, 01.01.2027) moves «Маркетинг» spend into the journal: the
  # pre-seed commits such spend (one of it cancelled) right before the migration; the suite after it proves it moved once.
  if [[ "$(basename "$migration")" == *_platform_company_expenses.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_expenses_pre.sql </dev/null
  fi

  docker exec "$container_name" \
    psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
    -f "/workspace/$migration"

  # Preserve the P2B namespace/grant acceptance test at its exact migration
  # boundary. Later Platform migrations intentionally add relations, so this
  # proof must run immediately after 040 rather than against the final schema.
  if [[ "$(basename "$migration")" == 040_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_grants.sql

    # Exercise the retained 038/039 hardening migrations and an interrupted
    # 040 deploy retry while 040 is still the schema tip. Re-running 040 after
    # P2C would incorrectly restore P2B's temporary broad service_role defaults.
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/migrations/038_authorization_containment.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/migrations/039_private_inbox_media.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/migrations/040_platform_namespaces_and_secret_containment.sql
  fi

  # P2C owns an exact ten-table identity/RBAC boundary. Run that acceptance
  # suite at migration 041 before later Platform domain tables are added. The
  # synthetic live memberships it leaves behind also prove that 042 upgrades
  # existing active, inactive and blocked authority rather than only clean
  # databases.
  if [[ "$(basename "$migration")" == 041_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_identity_rbac.sql
  fi

  # P2D owns the exact migration-042 admissions catalog and leaves behind the
  # two-organization/two-student fixtures that P2E must upgrade from immutable
  # v2 bundles. Preserve both admissions suites at that boundary before 043
  # intentionally adds new Platform relations and v3 permissions.
  if [[ "$(basename "$migration")" == 042_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_rls.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inventory.sql
  fi

  # P2E owns the exact migration-043 documents/finance/notifications boundary
  # and leaves the two-organization/two-student fixtures plus immutable v3
  # memberships that P2F must upgrade. Run both suites before migration 044.
  if [[ "$(basename "$migration")" == 043_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_documents_finance_notifications_rls.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_documents_finance_notifications_inventory.sql
  fi

  # P2F owns the exact migration-044 communications/provider/draft-only AI
  # boundary. Run its stateful RLS suite and catalog inventory at that boundary
  # so a later migration cannot accidentally satisfy or mask a missing 044
  # contract.
  if [[ "$(basename "$migration")" == 044_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_communications_rls.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_communications_inventory.sql
  fi

  # P2G owns the exact migration-045 PGMQ, durable-work and manual-review
  # boundary. The SQL suites prove catalog/RLS behavior against the fixtures
  # carried forward from P2F before the separate-session runtime gate runs.
  if [[ "$(basename "$migration")" == 045_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_queues_rls.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_queues_inventory.sql
    bash "$repo_root/scripts/test-runners/test-p2g-queues-runtime.sh" \
      "$container_name" \
      "$test_database"
  fi

  # The migration-077 outcome check extends the durable queue fixture with
  # canonical provider ingress and no-authority manual-send replay proof. It runs
  # only after 077 exists; running it at the historical P2G boundary would
  # falsely require future functions from migration 045.
  if [[ "$(basename "$migration")" == 077_* ]]; then
    bash "$repo_root/scripts/test-runners/test-platform-migration-077-runtime.sh" \
      "$container_name" \
      "$test_database"
  fi

  # P2H owns the private document Storage metadata/policy contract. These SQL
  # suites run immediately after migration 046; the separate local Supabase
  # reset exercises the provider-owned Storage API and object bytes.
  if [[ "$(basename "$migration")" == 046_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_storage_rls.sql

    # Exercise every privileged-role/write-operation cell independently. A
    # combined mutation could remain red for one role while silently losing
    # coverage for the other. The failing psql session closes with its
    # transaction open, so PostgreSQL rolls each mutation back before the next
    # cell and the final clean inventory run.
    for p2h_role in service_role supabase_auth_admin; do
      for p2h_privilege in INSERT UPDATE DELETE TRUNCATE; do
        if docker exec -i "$container_name" \
          psql -X -v ON_ERROR_STOP=1 \
            -h 127.0.0.1 -U postgres -d "$test_database" \
          >"$p2h_acl_mutation_log" 2>&1 <<SQL
BEGIN;
GRANT $p2h_privilege
  ON platform_private.document_upload_reservations
  TO $p2h_role;
\i /workspace/supabase/tests/platform_document_storage_inventory.sql
ROLLBACK;
SQL
        then
          echo \
            "P2H ACL inventory unexpectedly accepted $p2h_role:$p2h_privilege" \
            >&2
          exit 1
        fi

        if ! grep -Fq \
          "Private P2H table document_upload_reservations has forbidden direct privileges:" \
          "$p2h_acl_mutation_log" ||
          ! grep -Fq \
            "$p2h_role:$p2h_privilege" \
            "$p2h_acl_mutation_log"; then
          echo \
            "P2H ACL mutation failed for the wrong cell: $p2h_role:$p2h_privilege" \
            >&2
          sed -n '1,120p' "$p2h_acl_mutation_log" >&2
          exit 1
        fi

        if [[ "$(
          docker exec "$container_name" \
            psql -X -A -t -v ON_ERROR_STOP=1 \
              -h 127.0.0.1 -U postgres -d "$test_database" \
              -c "
                SELECT has_table_privilege(
                  '$p2h_role',
                  'platform_private.document_upload_reservations',
                  '$p2h_privilege'
                );
              "
        )" != "f" ]]; then
          echo \
            "P2H ACL mutation did not roll back: $p2h_role:$p2h_privilege" \
            >&2
          exit 1
        fi
      done
    done

    # An unknown broad admin policy must fail even when it never names the
    # platform-documents bucket. Exact allowlisting also protects the existing
    # avatar, flow-media and chat-media policy contracts from silent drift.
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      >"$p2h_policy_mutation_log" 2>&1 <<'SQL'
BEGIN;
CREATE POLICY "P2H mutation unknown broad admin select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.jwt() ->> 'platform_role') = 'admin');
\i /workspace/supabase/tests/platform_document_storage_inventory.sql
ROLLBACK;
SQL
    then
      echo "P2H policy inventory unexpectedly accepted an unknown broad policy" >&2
      exit 1
    fi

    if ! grep -Fq \
      "storage.objects policy allowlist drifted:" \
      "$p2h_policy_mutation_log" ||
      ! grep -Fq \
        "P2H mutation unknown broad admin select" \
        "$p2h_policy_mutation_log"; then
      echo "P2H policy mutation failed for the wrong reason" >&2
      sed -n '1,120p' "$p2h_policy_mutation_log" >&2
      exit 1
    fi

    if [[ "$(
      docker exec "$container_name" \
        psql -X -A -t -v ON_ERROR_STOP=1 \
          -h 127.0.0.1 -U postgres -d "$test_database" \
          -c "
            SELECT count(*)
            FROM pg_policies
            WHERE schemaname = 'storage'
              AND tablename = 'objects'
              AND policyname = 'P2H mutation unknown broad admin select';
          "
    )" != "0" ]]; then
      echo "P2H policy mutation was not rolled back cleanly" >&2
      exit 1
    fi

    # Prove the definition oracle rejects a future download function that
    # takes the version before the case. The replacement keeps the production
    # signature and the other guarded markers, exists only inside this
    # disposable transaction, and is rolled back when the inventory aborts.
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 \
        -h 127.0.0.1 -U postgres -d "$test_database" \
      >"$p2h_download_order_mutation_log" 2>&1 <<'SQL'
BEGIN;
CREATE OR REPLACE FUNCTION platform.grant_document_download(
  p_organization_id UUID,
  p_document_version_id UUID,
  p_access_purpose TEXT,
  p_expires_in_seconds INTEGER,
  p_request_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mutation$
DECLARE
  actor RECORD;
  preliminary_version RECORD;
  case_row platform.student_cases%ROWTYPE;
  version_row platform.document_versions%ROWTYPE;
  download_grant platform_private.document_download_grants%ROWTYPE;
  actor_hourly_limit CONSTANT INTEGER := 120;
BEGIN
  IF FALSE THEN
    RAISE EXCEPTION 'mutation' USING ERRCODE = 'PT409';
    RAISE EXCEPTION 'mutation' USING ERRCODE = 'PT429';
  END IF;

  SELECT *
  INTO actor
  FROM platform_private.require_domain_actor(
    p_organization_id,
    'document.download'
  );

  SELECT version.student_case_id
  INTO preliminary_version
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.id = p_document_version_id;

  SELECT *
  INTO version_row
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.id = p_document_version_id
    AND version.student_case_id = case_row.id
  FOR UPDATE;

  SELECT *
  INTO case_row
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = preliminary_version.student_case_id
  FOR UPDATE;

  IF download_grant.organization_id = p_organization_id THEN
    PERFORM count(*)
    FROM platform_private.document_download_consumptions;
  END IF;

  RETURN '{}'::JSONB;
END
$mutation$;
\i /workspace/supabase/tests/platform_document_storage_inventory.sql
ROLLBACK;
SQL
    then
      echo "P2H inventory unexpectedly accepted reversed download row locks" >&2
      exit 1
    fi

    if ! grep -Fq \
      "P2H download lock-order contract drifted" \
      "$p2h_download_order_mutation_log"; then
      echo "P2H download lock-order mutation failed for the wrong reason" >&2
      sed -n '1,160p' "$p2h_download_order_mutation_log" >&2
      exit 1
    fi

    # Repeat against the inherited review RPC. Review must keep actor
    # resolution before case -> slot -> version even though the function was
    # introduced before P2H.
    if docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 \
        -h 127.0.0.1 -U postgres -d "$test_database" \
      >"$p2h_review_order_mutation_log" 2>&1 <<'SQL'
BEGIN;
CREATE OR REPLACE FUNCTION platform.review_document_version(
  p_organization_id UUID,
  p_document_version_id UUID,
  p_decision platform.document_review_decision,
  p_reason TEXT,
  p_request_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $mutation$
DECLARE
  preliminary_version RECORD;
  actor RECORD;
  target_case platform.student_cases%ROWTYPE;
  slot_row platform.document_slots%ROWTYPE;
  version_row platform.document_versions%ROWTYPE;
BEGIN
  PERFORM platform_private.lock_p2e_request(p_request_id);

  SELECT
    version.student_case_id,
    version.document_slot_id
  INTO preliminary_version
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.id = p_document_version_id;

  SELECT *
  INTO actor
  FROM platform_private.require_case_operator(
    p_organization_id,
    preliminary_version.student_case_id,
    'document.review'
  );

  SELECT *
  INTO version_row
  FROM platform.document_versions AS version
  WHERE version.organization_id = p_organization_id
    AND version.id = p_document_version_id
    AND version.document_slot_id = slot_row.id
  FOR UPDATE;

  SELECT *
  INTO target_case
  FROM platform.student_cases AS student_case
  WHERE student_case.organization_id = p_organization_id
    AND student_case.id = preliminary_version.student_case_id
  FOR UPDATE;

  SELECT *
  INTO slot_row
  FROM platform.document_slots AS slot
  WHERE slot.organization_id = p_organization_id
    AND slot.id = preliminary_version.document_slot_id
    AND slot.student_case_id = target_case.id
  FOR UPDATE;

  RETURN jsonb_build_object(
    'decision',
    p_decision,
    'reason',
    NULLIF(btrim(p_reason), ''),
    'actor_profile_id',
    actor.actor_profile_id
  );
END
$mutation$;
\i /workspace/supabase/tests/platform_document_storage_inventory.sql
ROLLBACK;
SQL
    then
      echo "P2H inventory unexpectedly accepted reversed review row locks" >&2
      exit 1
    fi

    if ! grep -Fq \
      "P2H review lock-order contract drifted" \
      "$p2h_review_order_mutation_log"; then
      echo "P2H review lock-order mutation failed for the wrong reason" >&2
      sed -n '1,160p' "$p2h_review_order_mutation_log" >&2
      exit 1
    fi

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_storage_inventory.sql
  fi

  # P3C owns migrations 049-050. Run its catalog and stateful authorization
  # checks only after the forward controller hardening is present, while the
  # immutable P2F suite remains an honest migration-044 proof.
  if [[ "$(basename "$migration")" == 050_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_messaging_workflow_rls.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_messaging_workflow_inventory.sql
  fi

  # BW1 owns the additive migration-051 workflow/domain/source contract. Run
  # both the catalog/grant inventory and the stateful tenant/RBAC/versioning
  # suite at that exact boundary so later workflow repositories cannot mask a
  # missing source-provenance or fail-closed authorization contract.
  if [[ "$(basename "$migration")" == 051_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_business_workflow_contracts_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_business_workflow_contracts_rls.sql
  fi

  # BW2 owns migration 052's workflow-to-case binding and fixed staff
  # repository projections. Prove its catalog/ACL posture before exercising
  # the stateful case/handoff/application authorization and replay contract.
  if [[ "$(basename "$migration")" == 052_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_workflow_case_bindings_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_workflow_case_bindings_rls.sql
  fi

  # BW3 owns migration 053's minimized Student Profile and immutable country
  # requirement binding. Test at this exact boundary so later migrations cannot
  # mask grant, RLS, version-retention or cross-student authorization drift.
  if [[ "$(basename "$migration")" == 053_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_profile_requirements_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_profile_requirements_rls.sql
  fi

  # BW4 owns migration 054's append-only decision backlog and private prompt
  # artifact lifecycle. Run at the exact boundary so later catalog work cannot
  # mask raw-content grants, pin swapping, stale authority or history drift.
  if [[ "$(basename "$migration")" == 054_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_decision_prompt_lifecycle_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_decision_prompt_lifecycle_rls.sql
  fi

  # BW5 owns migration 056's approved institution catalog and reviewable,
  # typed import boundary. Test at this exact boundary so later contract work
  # cannot mask source-revision, no-direct-approval or role-matrix drift.
  if [[ "$(basename "$migration")" == 056_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_catalog_import_boundary_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_catalog_import_boundary_rls.sql
  fi

  # BW6 owns migration 057's source-reviewed contract templates, immutable
  # contract/report versions and the audited mutable post-contract checklist.
  # Run at the exact boundary so later integrations cannot mask role/state,
  # provenance, rendering, idempotency or transition drift.
  if [[ "$(basename "$migration")" == 057_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_contract_draft_report_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_contract_draft_report_rls.sql
  fi

  # P4A owns migration 058's private, immutable and account-specific amoCRM
  # mapping-discovery versions. Run both suites at the exact boundary so later
  # provider/webhook work cannot mask service-ingest or Admin-read drift.
  if [[ "$(basename "$migration")" == 058_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_amocrm_mapping_discovery_inventory.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_amocrm_mapping_discovery_rls.sql
  fi

  # P5A keeps both verified WAHA message aliases as raw evidence while the
  # durable queue coalesces them by session + payload.id. Run this only after
  # migration 059 replaces the webhook enqueue wrapper.
  if [[ "$(basename "$migration")" == 059_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_message_alias_queue_rls.sql
  fi

  # P5B consumes only leased provider-webhook work and projects verified WAHA
  # observations into the unified Platform history. Prove at migration 060 that
  # other queue lanes remain untouched and that WAHA-only rows do not acquire
  # fabricated amoCRM/Kommo identity.
  if [[ "$(basename "$migration")" == 060_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_work_projection_rls.sql
  fi

  # P5C imports only read-only WAHA history observations. Prove at migration
  # 061 that its resumable cursor, private identifiers, tenant/session checks,
  # inbound/outbound provenance and browser RLS remain fail-closed.
  if [[ "$(basename "$migration")" == 061_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_history_reconciliation_rls.sql
  fi

  # P5D archives media only for already-projected P5B/P5C messages. Prove at
  # migration 062 that raw provider/Storage identity stays private, archive
  # claims and finishes are service-only, and human download grants remain
  # live-authority, tenant, assignment and one-time scoped.
  if [[ "$(basename "$migration")" == 062_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_private_media_rls.sql
  fi

  # P5E extends the same exact-session worker lane to ACK/session observations
  # and private Realtime invalidation. Prove delivery monotonicity, replay,
  # safe staff reads and receive-only tenant topic authorization at migration
  # 063 before later schema can mask the boundary.
  if [[ "$(basename "$migration")" == 063_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_ack_session_realtime_rls.sql
  fi

  # P4R1 stores only sanitized read evidence and a bounded current projection.
  # Prove append-only/idempotent service writes plus live tenant/conversation
  # read authority at migration 064 before later schema can mask the boundary.
  if [[ "$(basename "$migration")" == 064_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_amocrm_canonical_context_rls.sql
  fi

  # P5F1 owns only private, append-only conversation AI memory and approved-
  # knowledge retrieval evidence. Prove exact staff authority, literal chunk
  # publication, degraded lexical behavior and the absence of any provider or
  # autonomous-send surface at the migration 065 boundary.
  if [[ "$(basename "$migration")" == 065_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_memory_retrieval_rls.sql
  fi

  # P5F2 binds a stateless Gemini proposal to the latest inbound Platform
  # message and keeps its prompt/context/provider evidence private. Prove the
  # exact service boundary, append-only audit, safe staff projection and zero
  # autonomous authority at migration 066.
  if [[ "$(basename "$migration")" == 066_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_gemini_proposals_rls.sql
  fi

  # P5F3 adds only deterministic exact-inbound autonomous reply intent,
  # single-use attempt and provider/ACK evidence. Prove private-table
  # containment, service-only mutation, staff control/read authority and
  # no-replay transport semantics at migration 067.
  if [[ "$(basename "$migration")" == 067_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_autonomous_inbound_replies_rls.sql
  fi

  # P6B adds one in-app-only Student Portal notification/read lifecycle over
  # negative document-review source events. Prove the exact additive schema,
  # atomic producer, current-version staff read, self-only RPCs and private
  # membership-scoped Realtime policy at migration 068.
  if [[ "$(basename "$migration")" == 068_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_notifications_rls.sql
  fi

  # P6C adds a disabled-by-default transition producer over explicit task and
  # payment due data. Prove bounded task-before-payment processing, immutable
  # replay, episode resolution/reopen, self-only v2 read/ack and zero delivery
  # intent at migration 069.
  if [[ "$(basename "$migration")" == 069_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_overdue_notifications_rls.sql

    # Exercise the cross-worker lease with two genuinely overlapping database
    # sessions. Worker A owns the enabled organization's control-row lock;
    # worker B must finish a distinct request with zero work while that lock is
    # still held. A transaction-scoped advisory lock is only a readiness marker
    # for this harness; production arbitration remains the control-row lock.
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p6c_concurrency_setup=1 \
      -f /workspace/supabase/tests/platform_student_portal_overdue_notifications_concurrency.sql \
      >"$p6c_concurrency_setup_log" 2>&1

    node "$deadline_runner" 30000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "BEGIN;
          SELECT control.organization_id
          FROM platform_private.student_portal_overdue_notification_runtime_controls AS control
          JOIN platform.case_tasks AS task
            ON task.organization_id = control.organization_id
          WHERE task.id = '46906900-0000-4000-8000-000000000010'
          FOR UPDATE OF control;
          SELECT pg_advisory_xact_lock(469069001);
          SELECT pg_sleep(12);
          SET LOCAL request.jwt.claims = '{\"role\":\"service_role\"}';
          SET LOCAL ROLE service_role;
          SELECT platform.process_student_portal_overdue_notifications_v1(
            '46906900-0000-4000-8000-000000000020',
            'p6c:concurrent-a'
          );
          COMMIT;" \
      >"$p6c_concurrency_worker_a_log" 2>&1 &
    p6c_concurrency_worker_a_pid=$!

    p6c_concurrency_ready=0
    for _ in {1..50}; do
      p6c_concurrency_marker="$({
        node "$deadline_runner" 3000 docker exec "$container_name" \
          psql -X -qAt -v ON_ERROR_STOP=1 \
          -h 127.0.0.1 -U postgres -d "$test_database" \
          -c "SELECT count(*)
              FROM pg_locks
              WHERE locktype = 'advisory'
                AND database = (
                  SELECT oid FROM pg_database WHERE datname = current_database()
                )
                AND classid = 0
                AND objid = 469069001
                AND objsubid = 1
                AND granted;" 2>/dev/null
      } || true)"
      if [[ "$p6c_concurrency_marker" == "1" ]]; then
        p6c_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$p6c_concurrency_ready" != "1" ]]; then
      echo "P6C lock-owning worker did not reach the overlap marker." >&2
      cat "$p6c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 8000 docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "BEGIN;
          SET LOCAL request.jwt.claims = '{\"role\":\"service_role\"}';
          SET LOCAL ROLE service_role;
          SELECT platform.process_student_portal_overdue_notifications_v1(
            '46906900-0000-4000-8000-000000000021',
            'p6c:concurrent-b'
          );
          COMMIT;" \
      >"$p6c_concurrency_worker_b_log" 2>&1; then
      echo "P6C overlapping worker did not finish within its bound." >&2
      cat "$p6c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! kill -0 "$p6c_concurrency_worker_a_pid" >/dev/null 2>&1; then
      echo "P6C lock-owning worker ended before the overlapping call." >&2
      cat "$p6c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! wait "$p6c_concurrency_worker_a_pid"; then
      p6c_concurrency_worker_a_pid=""
      echo "P6C lock-owning worker failed." >&2
      cat "$p6c_concurrency_worker_a_log" >&2
      exit 1
    fi
    p6c_concurrency_worker_a_pid=""

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p6c_concurrency_assert=1 \
      -f /workspace/supabase/tests/platform_student_portal_overdue_notifications_concurrency.sql \
      >"$p6c_concurrency_assert_log" 2>&1; then
      echo "P6C concurrent-worker durable-state assertions failed." >&2
      cat "$p6c_concurrency_assert_log" >&2
      exit 1
    fi
  fi

  # P6D adds only exact-case staff projections over accepted visa/finance
  # state and a database-derived full-settlement wrapper. Prove two-Student
  # object scope, cross-organization isolation, safe DTOs, evidence/replay and
  # case-before-obligation lock order at migration 070.
  if [[ "$(basename "$migration")" == 070_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_cross_domain_closure_rls.sql

    # A direct ledger writer acquires Finance authority before the parent case,
    # matching the production writer and P6D wrapper. Hold both locks while a
    # second authorized worker starts so the proof exercises the shared
    # authority -> case -> obligation order without manufacturing an inverse-
    # order deadlock in the harness itself.
    node "$deadline_runner" 30000 docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "BEGIN;
          DO \$\$
          DECLARE
            target_count BIGINT;
            finance_count BIGINT;
            target_organization_id UUID;
            target_case_id UUID;
            target_obligation_id UUID;
            target_currency TEXT;
            finance_auth_user_id UUID;
            finance_access_version BIGINT;
          BEGIN
            SELECT
              count(*),
              (array_agg(student_case.organization_id ORDER BY student_case.id))[1],
              (array_agg(student_case.id ORDER BY student_case.id))[1],
              (array_agg(obligation.id ORDER BY student_case.id))[1],
              (array_agg(obligation.currency ORDER BY student_case.id))[1]
            INTO
              target_count,
              target_organization_id,
              target_case_id,
              target_obligation_id,
              target_currency
            FROM platform.student_cases AS student_case
            JOIN platform.payment_obligations AS obligation
              ON obligation.organization_id = student_case.organization_id
              AND obligation.student_case_id = student_case.id
            WHERE student_case.source_key = 'synthetic:amocrm:lead:b'
              AND obligation.label = 'Synthetic third-party study cost';

            IF target_count <> 1 THEN
              RAISE EXCEPTION
                'P6D worker A expected exactly one Student B payment target, found %',
                target_count;
            END IF;

            SELECT
              count(*),
              (array_agg(profile.auth_user_id ORDER BY membership.id))[1],
              (array_agg(profile.access_version ORDER BY membership.id))[1]
            INTO
              finance_count,
              finance_auth_user_id,
              finance_access_version
            FROM platform.organization_memberships AS membership
            JOIN platform.profiles AS profile
              ON profile.id = membership.profile_id
            WHERE membership.organization_id = target_organization_id
              AND membership.\"current_role\" = 'finance'
              AND membership.status = 'active';

            IF finance_count <> 1 THEN
              RAISE EXCEPTION
                'P6D worker A expected exactly one active Finance actor in Student B organization %, found %',
                target_organization_id,
                finance_count;
            END IF;

            PERFORM set_config(
              'evo.p6d_organization_id',
              target_organization_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_case_id',
              target_case_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_obligation_id',
              target_obligation_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_currency',
              target_currency,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_finance_auth_user_id',
              finance_auth_user_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_finance_access_version',
              finance_access_version::TEXT,
              TRUE
            );
          END
          \$\$;

          DO \$\$
          BEGIN
            PERFORM set_config(
              'request.jwt.claims',
              jsonb_build_object(
                'sub', current_setting('evo.p6d_finance_auth_user_id')::UUID,
                'role', 'authenticated',
                'platform_role', 'finance',
                'platform_access_version',
                  current_setting('evo.p6d_finance_access_version')::BIGINT
              )::TEXT,
              TRUE
            );

            PERFORM 1
            FROM platform_private.require_finance_actor(
              current_setting('evo.p6d_organization_id')::UUID,
              'finance.event.confirm'
            );
          END
          \$\$;

          DO \$\$
          DECLARE
            locked_case_id UUID;
          BEGIN
            SELECT student_case.id
            INTO locked_case_id
            FROM platform.student_cases AS student_case
            WHERE student_case.organization_id =
                current_setting('evo.p6d_organization_id')::UUID
              AND student_case.id = current_setting('evo.p6d_case_id')::UUID
            FOR UPDATE;

            IF locked_case_id IS NULL THEN
              RAISE EXCEPTION
                'P6D worker A could not lock frozen Student B case % in organization %',
                current_setting('evo.p6d_case_id'),
                current_setting('evo.p6d_organization_id');
            END IF;

            PERFORM pg_advisory_xact_lock(470070001);
            PERFORM pg_sleep(8);
          END
          \$\$;

          SET LOCAL ROLE authenticated;
          WITH worker_a_call AS MATERIALIZED (
            SELECT platform.record_payment_event(
              current_setting('evo.p6d_organization_id')::UUID,
              current_setting('evo.p6d_obligation_id')::UUID,
              'payment',
              NULL,
              100,
              current_setting('evo.p6d_currency'),
              transaction_timestamp(),
              'synthetic:p6d:concurrency:direct',
              'synthetic:p6d:evidence:concurrency:direct',
              'Synthetic P6D direct writer overlap',
              '47007000-0000-4000-8000-000000000001'
            ) AS receipt
          )
          SELECT 'P6D_WORKER_A_RECEIPT=' || receipt::TEXT
          FROM worker_a_call
          WHERE jsonb_typeof(receipt) = 'object'
            AND receipt ->> 'organization_id' =
              current_setting('evo.p6d_organization_id')
            AND receipt ->> 'student_case_id' =
              current_setting('evo.p6d_case_id')
            AND receipt ->> 'payment_obligation_id' =
              current_setting('evo.p6d_obligation_id')
            AND (receipt ->> 'amount_minor')::BIGINT = 100
            AND receipt ->> 'currency' = current_setting('evo.p6d_currency');
          COMMIT;" \
      >"$p6d_concurrency_worker_a_log" 2>&1 &
    p6d_concurrency_worker_a_pid=$!

    p6d_concurrency_ready=0
    for _ in {1..50}; do
      p6d_concurrency_marker="$({
        node "$deadline_runner" 3000 docker exec "$container_name" \
          psql -X -qAt -v ON_ERROR_STOP=1 \
          -h 127.0.0.1 -U postgres -d "$test_database" \
          -c "SELECT count(*)
              FROM pg_locks
              WHERE locktype = 'advisory'
                AND database = (
                  SELECT oid FROM pg_database WHERE datname = current_database()
                )
                AND classid = 0
                AND objid = 470070001
                AND objsubid = 1
                AND granted;" 2>/dev/null
      } || true)"
      if [[ "$p6d_concurrency_marker" == "1" ]]; then
        p6d_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$p6d_concurrency_ready" != "1" ]]; then
      echo "P6D direct writer did not acquire the parent-case proof lock." >&2
      cat "$p6d_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 30000 docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "BEGIN;
          DO \$\$
          DECLARE
            target_count BIGINT;
            finance_count BIGINT;
            target_organization_id UUID;
            target_case_id UUID;
            target_obligation_id UUID;
            target_currency TEXT;
            finance_auth_user_id UUID;
            finance_access_version BIGINT;
          BEGIN
            SELECT
              count(*),
              (array_agg(student_case.organization_id ORDER BY student_case.id))[1],
              (array_agg(student_case.id ORDER BY student_case.id))[1],
              (array_agg(obligation.id ORDER BY student_case.id))[1],
              (array_agg(obligation.currency ORDER BY student_case.id))[1]
            INTO
              target_count,
              target_organization_id,
              target_case_id,
              target_obligation_id,
              target_currency
            FROM platform.student_cases AS student_case
            JOIN platform.payment_obligations AS obligation
              ON obligation.organization_id = student_case.organization_id
              AND obligation.student_case_id = student_case.id
            WHERE student_case.source_key = 'synthetic:amocrm:lead:b'
              AND obligation.label = 'Synthetic third-party study cost';

            IF target_count <> 1 THEN
              RAISE EXCEPTION
                'P6D worker B expected exactly one Student B payment target, found %',
                target_count;
            END IF;

            SELECT
              count(*),
              (array_agg(profile.auth_user_id ORDER BY membership.id))[1],
              (array_agg(profile.access_version ORDER BY membership.id))[1]
            INTO
              finance_count,
              finance_auth_user_id,
              finance_access_version
            FROM platform.organization_memberships AS membership
            JOIN platform.profiles AS profile
              ON profile.id = membership.profile_id
            WHERE membership.organization_id = target_organization_id
              AND membership.\"current_role\" = 'finance'
              AND membership.status = 'active';

            IF finance_count <> 1 THEN
              RAISE EXCEPTION
                'P6D worker B expected exactly one active Finance actor in Student B organization %, found %',
                target_organization_id,
                finance_count;
            END IF;

            PERFORM set_config(
              'evo.p6d_organization_id',
              target_organization_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_case_id',
              target_case_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_obligation_id',
              target_obligation_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_currency',
              target_currency,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_finance_auth_user_id',
              finance_auth_user_id::TEXT,
              TRUE
            );
            PERFORM set_config(
              'evo.p6d_finance_access_version',
              finance_access_version::TEXT,
              TRUE
            );
            PERFORM set_config(
              'request.jwt.claims',
              jsonb_build_object(
                'sub', finance_auth_user_id,
                'role', 'authenticated',
                'platform_role', 'finance',
                'platform_access_version', finance_access_version
              )::TEXT,
              TRUE
            );
          END
          \$\$;
          SET LOCAL ROLE authenticated;
          WITH worker_b_call AS MATERIALIZED (
            SELECT platform.settle_payment_obligation(
              current_setting('evo.p6d_organization_id')::UUID,
              current_setting('evo.p6d_case_id')::UUID,
              current_setting('evo.p6d_obligation_id')::UUID,
              'synthetic:p6d:concurrency:settle',
              'synthetic:p6d:evidence:concurrency:settle',
              'Synthetic P6D wrapper overlap',
              '47007000-0000-4000-8000-000000000002'
            ) AS receipt
          )
          SELECT 'P6D_WORKER_B_RECEIPT=' || receipt::TEXT
          FROM worker_b_call
          WHERE jsonb_typeof(receipt) = 'object'
            AND receipt ->> 'organization_id' =
              current_setting('evo.p6d_organization_id')
            AND receipt ->> 'student_case_id' =
              current_setting('evo.p6d_case_id')
            AND receipt ->> 'payment_obligation_id' =
              current_setting('evo.p6d_obligation_id')
            AND (receipt ->> 'amount_minor')::BIGINT = 400
            AND receipt ->> 'currency' = current_setting('evo.p6d_currency');
          COMMIT;" \
      >"$p6d_concurrency_worker_b_log" 2>&1; then
      echo "P6D wrapper failed during the overlapping lock-order proof." >&2
      cat "$p6d_concurrency_worker_b_log" >&2
      cat "$p6d_concurrency_worker_a_log" >&2
      exit 1
    fi

    p6d_worker_b_receipt_rows="$(
      grep -c '^P6D_WORKER_B_RECEIPT=' "$p6d_concurrency_worker_b_log" || true
    )"
    if [[ "$p6d_worker_b_receipt_rows" != "1" ]] \
      || ! grep -Eq '^P6D_WORKER_B_RECEIPT=\{.+\}$' \
        "$p6d_concurrency_worker_b_log"; then
      echo "P6D wrapper did not return exactly one validated settlement receipt." >&2
      cat "$p6d_concurrency_worker_b_log" >&2
      cat "$p6d_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! wait "$p6d_concurrency_worker_a_pid"; then
      echo "P6D direct writer failed during the overlapping proof." >&2
      cat "$p6d_concurrency_worker_a_log" >&2
      exit 1
    fi
    p6d_concurrency_worker_a_pid=""

    p6d_worker_a_receipt_rows="$(
      grep -c '^P6D_WORKER_A_RECEIPT=' "$p6d_concurrency_worker_a_log" || true
    )"
    if [[ "$p6d_worker_a_receipt_rows" != "1" ]] \
      || ! grep -Eq '^P6D_WORKER_A_RECEIPT=\{.+\}$' \
        "$p6d_concurrency_worker_a_log"; then
      echo "P6D direct writer did not return exactly one validated payment receipt." >&2
      cat "$p6d_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "DO \$\$
          DECLARE
            target_rows BIGINT;
            direct_rows BIGINT;
            wrapper_rows BIGINT;
            target_outstanding BIGINT;
            direct_amount BIGINT;
            wrapper_amount BIGINT;
          BEGIN
            SELECT
              count(*),
              min(
                obligation.amount_minor
                  - (obligation.total_paid_minor - obligation.total_refunded_minor)
              )
            INTO target_rows, target_outstanding
            FROM platform.payment_obligations AS obligation
            JOIN platform.student_cases AS student_case
              ON student_case.id = obligation.student_case_id
            WHERE obligation.label = 'Synthetic third-party study cost'
              AND student_case.source_key = 'synthetic:amocrm:lead:b';

            SELECT count(*), min(event.amount_minor)
            INTO direct_rows, direct_amount
            FROM platform.payment_events AS event
            WHERE event.request_id =
              '47007000-0000-4000-8000-000000000001';

            SELECT count(*), min(event.amount_minor)
            INTO wrapper_rows, wrapper_amount
            FROM platform.payment_events AS event
            WHERE event.request_id =
              '47007000-0000-4000-8000-000000000002';

            IF target_rows <> 1 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: expected one Student B obligation, found %',
                target_rows;
            END IF;

            IF direct_rows <> 1 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: expected one direct writer event, found %',
                direct_rows;
            END IF;

            IF wrapper_rows <> 1 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: expected one wrapper event, found %',
                wrapper_rows;
            END IF;

            IF COALESCE(target_outstanding, -1) <> 0 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: obligation balance mismatch (outstanding=%)',
                target_outstanding;
            END IF;

            IF COALESCE(direct_amount, -1) <> 100 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: direct writer event mismatch (amount=%)',
                direct_amount;
            END IF;

            IF COALESCE(wrapper_amount, -1) <> 400 THEN
              RAISE EXCEPTION
                'P6D durable-state assertion failed: wrapper settle event mismatch (amount=%)',
                wrapper_amount;
            END IF;
          END
          \$\$;" \
      >"$p6d_concurrency_assert_log" 2>&1; then
      echo "P6D overlapping settlement durable-state assertion failed." >&2
      cat "$p6d_concurrency_assert_log" >&2
      exit 1
    fi
  fi

  # P7A removes authenticated raw audit-table reads and exposes only the
  # actor-derived, safe search/export projection with immutable replay.
  if [[ "$(basename "$migration")" == 071_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_audit_search_export_rls.sql
  fi

  # P7B1 exposes one bounded global operational snapshot to service_role only.
  # Prove exact grants, safe aggregation, the operational-organization union,
  # transactional audit probing and the tenant/state/time query plans at 072.
  if [[ "$(basename "$migration")" == 072_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_observability_rls.sql
  fi

  # P5F2 consultative-sales v2 extends the exact proposal policy and memory
  # fact vocabulary after the historical migration-066 boundary has passed.
  if [[ "$(basename "$migration")" == 076_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_consultative_sales_memory.sql
  fi

  # Migration 078 replaces cap-prone queue/history RPCs with bounded keyset
  # pages and direct snapshots. Keep this proof at the exact replacement
  # boundary so later migrations cannot mask a missing drop, signature or ACL.
  if [[ "$(basename "$migration")" == 078_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_paged_read_models_current.sql
  fi

  # Migration 079 makes Lead-Agent session projection a Supabase-native module
  # and requires callers to select one exact canonical WAHA session.
  if [[ "$(basename "$migration")" == 079_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_unified_lead_agent_sync_current.sql
  fi

  # Migration 082 makes evo-inbox the only forward signed Lead-Agent and
  # current staff-health session while retaining old rows only as history.
  if [[ "$(basename "$migration")" == 082_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_session_authority_current.sql

    docker exec -i "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
SET session_replication_role = replica;
DELETE FROM platform.waha_session_health
WHERE organization_id = '82000000-0000-4000-8000-000000000900';
DELETE FROM platform_private.waha_session_observations
WHERE organization_id = '82000000-0000-4000-8000-000000000900';
DELETE FROM platform_private.provider_webhook_events
WHERE organization_id = '82000000-0000-4000-8000-000000000900';
DELETE FROM platform.organizations
WHERE id = '82000000-0000-4000-8000-000000000900';
SET session_replication_role = origin;
SQL
  fi

  # U2 migration 084 owns the canonical person/lead schema, v12 authority,
  # object-scoped read models and concurrency-safe provider-key arbitration.
  if [[ "$(basename "$migration")" == 084_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_canonical_client_lead_inventory.sql

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_canonical_client_lead_rls.sql

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_canonical_client_lead_concurrency_setup.sql

    node "$deadline_runner" 15000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u2_hold_lock=1 \
      -v u2_hold_seconds=4 \
      -v u2_worker_ref=worker-a \
      -f /workspace/supabase/tests/platform_canonical_client_lead_concurrency_worker.sql \
      >"$u2_concurrency_worker_a_log" 2>&1 &
    u2_concurrency_worker_a_pid=$!

    u2_concurrency_ready=0
    for _ in {1..50}; do
      u2_concurrency_marker="$({
        node "$deadline_runner" 3000 docker exec "$container_name" \
          psql -X -qAt -v ON_ERROR_STOP=1 \
          -h 127.0.0.1 -U postgres -d "$test_database" \
          -c "SELECT count(*)
              FROM pg_locks
              WHERE locktype = 'advisory'
                AND database = (
                  SELECT oid FROM pg_database WHERE datname = current_database()
                )
                AND classid = 0
                AND objid = 840084001
                AND objsubid = 1
                AND granted;" 2>/dev/null
      } || true)"
      if [[ "$u2_concurrency_marker" == "1" ]]; then
        u2_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$u2_concurrency_ready" != "1" ]]; then
      echo "U2 concurrency worker did not reach the overlap marker." >&2
      cat "$u2_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 12000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u2_hold_lock=0 \
      -v u2_hold_seconds=0 \
      -v u2_worker_ref=worker-b \
      -f /workspace/supabase/tests/platform_canonical_client_lead_concurrency_worker.sql \
      >"$u2_concurrency_worker_b_log" 2>&1; then
      echo "U2 overlapping create-or-link worker failed." >&2
      cat "$u2_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! wait "$u2_concurrency_worker_a_pid"; then
      u2_concurrency_worker_a_pid=""
      echo "U2 lock-owning create-or-link worker failed." >&2
      cat "$u2_concurrency_worker_a_log" >&2
      exit 1
    fi
    u2_concurrency_worker_a_pid=""

    u2_worker_a_client="$({
      sed -n 's/^U2_CONCURRENT_CLIENT=//p' "$u2_concurrency_worker_a_log"
    } | tail -1)"
    u2_worker_b_client="$({
      sed -n 's/^U2_CONCURRENT_CLIENT=//p' "$u2_concurrency_worker_b_log"
    } | tail -1)"
    if [[ -z "$u2_worker_a_client" ]] \
      || [[ "$u2_worker_a_client" != "$u2_worker_b_client" ]]; then
      echo "U2 concurrent workers returned different canonical UUIDs." >&2
      cat "$u2_concurrency_worker_a_log" >&2
      cat "$u2_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_canonical_client_lead_concurrency_assert.sql \
      >"$u2_concurrency_assert_log" 2>&1; then
      echo "U2 concurrent create-or-link durable-state assertion failed." >&2
      cat "$u2_concurrency_assert_log" >&2
      exit 1
    fi
  fi

  # Migration 085 binds verified receive-only WAHA intake to canonical
  # lead/conversation identity and exposes the bounded safe Sales intake RPCs.
  if [[ "$(basename "$migration")" == 085_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_receive_only_sales_current.sql

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_receive_only_sales_rls.sql
  fi

  # Migration 086 adds the bounded, audited Sales qualification workflow.
  if [[ "$(basename "$migration")" == 086_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_workflow_rls.sql
  fi

  # Migration 093 tightens the Sales detail conversation projection to the
  # same exact verified intake predicate enforced by the nested transcript
  # link RPC. Re-run only the forward-correction assertions at that boundary.
  if [[ "$(basename "$migration")" == 093_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u4_post093=1 \
      -f /workspace/supabase/tests/platform_sales_workflow_rls.sql
  fi

  # Migration 094 aligns both Sales queue connection fields and their filter
  # with the exact verified intake predicate already used by migration 093.
  if [[ "$(basename "$migration")" == 094_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u4_post094=1 \
      -f /workspace/supabase/tests/platform_sales_workflow_rls.sql
  fi

  # Migration 087 adds the individual-permission contract/payment gate and its
  # explicit normal-versus-exceptional Admissions handoff assertion boundary.
  if [[ "$(basename "$migration")" == 087_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_contract_payment_gate_rls.sql
  fi

  # Migration 088 adds the audited Sales-to-Admissions handoff over U5's gate,
  # one canonical active case, immutable handoff evidence and stable starter
  # tasks without broadening Student Portal access.
  if [[ "$(basename "$migration")" == 088_* ]]; then
    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_admissions_handoff_concurrency_setup.sql \
      >"$u6c_concurrency_setup_log" 2>&1; then
      echo "U6 concurrency setup failed." >&2
      cat "$u6c_concurrency_setup_log" >&2
      exit 1
    fi

    node "$deadline_runner" 15000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u6c_hold_lock=1 \
      -v u6c_hold_seconds=4 \
      -v u6c_worker_ref=worker-a \
      -v u6c_request_id=88100000-0000-4000-8000-000000000701 \
      -f /workspace/supabase/tests/platform_sales_admissions_handoff_concurrency_worker.sql \
      >"$u6c_concurrency_worker_a_log" 2>&1 &
    u6c_concurrency_worker_a_pid=$!

    u6c_concurrency_ready=0
    for _ in {1..50}; do
      if grep -Fq 'U6C_LOCK_HELD=1' "$u6c_concurrency_worker_a_log" 2>/dev/null; then
        u6c_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$u6c_concurrency_ready" != "1" ]]; then
      echo "U6 concurrency worker did not reach the overlap marker." >&2
      cat "$u6c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 12000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u6c_hold_lock=0 \
      -v u6c_hold_seconds=0 \
      -v u6c_worker_ref=worker-b \
      -v u6c_request_id=88100000-0000-4000-8000-000000000702 \
      -f /workspace/supabase/tests/platform_sales_admissions_handoff_concurrency_worker.sql \
      >"$u6c_concurrency_worker_b_log" 2>&1; then
      echo "U6 overlapping handoff worker failed." >&2
      cat "$u6c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! wait "$u6c_concurrency_worker_a_pid"; then
      u6c_concurrency_worker_a_pid=""
      echo "U6 lock-owning handoff worker failed." >&2
      cat "$u6c_concurrency_worker_a_log" >&2
      exit 1
    fi
    u6c_concurrency_worker_a_pid=""

    u6c_worker_a_case="$({
      sed -n 's/^U6C_CASE_ID=//p' "$u6c_concurrency_worker_a_log"
    } | tail -1)"
    u6c_worker_b_case="$({
      sed -n 's/^U6C_CASE_ID=//p' "$u6c_concurrency_worker_b_log"
    } | tail -1)"
    if [[ -z "$u6c_worker_a_case" ]] \
      || [[ "$u6c_worker_a_case" != "$u6c_worker_b_case" ]]; then
      echo "U6 concurrent workers returned different case UUIDs." >&2
      cat "$u6c_concurrency_worker_a_log" >&2
      cat "$u6c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v u6c_request_id_a=88100000-0000-4000-8000-000000000701 \
      -v u6c_request_id_b=88100000-0000-4000-8000-000000000702 \
      -f /workspace/supabase/tests/platform_sales_admissions_handoff_concurrency_assert.sql \
      >"$u6c_concurrency_assert_log" 2>&1; then
      echo "U6 concurrent handoff durable-state assertion failed." >&2
      cat "$u6c_concurrency_assert_log" >&2
      exit 1
    fi

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_admissions_handoff_rls.sql
  fi

  # Migration 089 completes the existing canonical Admissions case workspace
  # with bounded task and case-activity projections while reusing the audited
  # task, document, application and visa mutation boundaries.
  if [[ "$(basename "$migration")" == 089_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_case_workspace_rls.sql
  fi

  # Migration 090 adds the U8 canonical payment-control and finance stop-factor
  # read models while retaining the existing P2E audited mutation authority.
  if [[ "$(basename "$migration")" == 090_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_finance_stop_factor_rls.sql
  fi

  # Migration 091 upgrades only new Gemini proposals to the pinned U9 v2
  # contract and adds an append-only, human-reviewed decision boundary.
  if [[ "$(basename "$migration")" == 091_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_human_review_rls.sql
  fi

  # Migration 092 adds the U10 net-new pilot cohort while keeping legacy cases
  # outside by default and preserving an explicit no-fallback write boundary.
  if [[ "$(basename "$migration")" == 092_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_pilot_cohort_rls.sql
  fi

  # Migration 096 binds Gemini starts to authenticated staff intent and adds
  # the service-only reconciliation contract. The executable reconciliation
  # proof runs at 097 after the exact-item claim replaces the generic claim.
  if [[ "$(basename "$migration")" == 096_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_provider_workflow_contract_rls.sql
  fi

  # Migration 098 replaces the remaining generic WAHA claims with one exact
  # item claim and rejects non-API evidence for matched reconciliation.
  if [[ "$(basename "$migration")" == 098_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_exact_waha_projection_claim.sql
  fi

  # Migration 099 is the current one-way WAHA transport cutover. Run every
  # current manual-send/provisioning/reconciliation contract here: migrations
  # 081 and 097 intentionally retain the frozen V1 alias as historical input,
  # while the schema tip must expose only the EVO Inbox transport.
  if [[ "$(basename "$migration")" == 099_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_transport_alias.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_manual_send_waha_provisioning_current.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_manual_send_waha_runtime_current.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_provider_workflow_reconciliation.sql
  fi

  # Migration 100 makes the exact signed evo-inbox session.status projection
  # the WAHA readiness authority used by both staff UI and the send guard.
  if [[ "$(basename "$migration")" == 100_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_session_readiness.sql
  fi

  # Migration 101 aligns the exact worker claim with the authenticated
  # four-field queue pointer and rejects the superseded three-field shape.
  if [[ "$(basename "$migration")" == 101_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_exact_manual_send_queue_shape.sql
  fi

  # Migration 102 makes the already-connected sales session the only active
  # WAHA identity and revokes the autonomous/frozen V1 sender surfaces.
  if [[ "$(basename "$migration")" == 102_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_crm_primary_waha_authority.sql
  fi

  # Migration 103 adds the Supabase-authoritative amoCRM command attempt,
  # replay and provider-binding contract.
  if [[ "$(basename "$migration")" == 103_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_amocrm_command_rls.sql
  fi

  # Migration 104 upgrades new amoCRM mapping evidence to schema v2 with the
  # exact lead-tag catalog while retaining immutable schema-v1 history.
  if [[ "$(basename "$migration")" == 104_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_amocrm_mapping_discovery_v2.sql
  fi

  # Migration 105 restores the authorized Student Case -> canonical Sales
  # lead navigation used by the Supabase-backed Student 360 queue.
  if [[ "$(basename "$migration")" == 105_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_case_sales_links_current.sql
  fi

  # Migration 106 exposes the exact canonical lead/client/Student Case
  # bindings for one staff-visible conversation without provider-id inference.
  if [[ "$(basename "$migration")" == 106_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_communication_command_context_current.sql
  fi

  # Migration 107 adds optimistic row versions to the canonical Admissions
  # task, application, visa and finance-stop command surfaces.
  if [[ "$(basename "$migration")" == 107_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_versioning_current.sql
  fi

  # Migration 108 extends the canonical document checklist with case-local
  # custom slots, optimistic metadata updates and soft removal.
  if [[ "$(basename "$migration")" == 108_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_dynamic_document_checklists.sql
  fi

  # Migration 109 owns one canonical private company-knowledge tree plus a
  # distinct 25 MiB Storage bucket. The plain PostgreSQL harness cannot apply
  # config.toml, so prove that lifecycle contract statically and exercise the
  # complete RPC/RLS/Storage-policy boundary in its rolled-back SQL suite.
  if [[ "$(basename "$migration")" == 109_* ]]; then
    p109_bucket_block="$(
      awk '
        /^\[storage\.buckets\.platform-company-files\]$/ { active = 1; next }
        active && /^\[/ { exit }
        active { print }
      ' "$repo_root/supabase/config.toml"
    )"

    if ! grep -Eq '^public[[:space:]]*=[[:space:]]*false$' \
      <<<"$p109_bucket_block" ||
      ! grep -Eq '^file_size_limit[[:space:]]*=[[:space:]]*"25MiB"$' \
        <<<"$p109_bucket_block" ||
      ! grep -Fq '"application/pdf"' <<<"$p109_bucket_block" ||
      ! grep -Fq '"application/vnd.openxmlformats-officedocument.wordprocessingml.document"' \
        <<<"$p109_bucket_block"; then
      echo "migration 109 private Storage bucket contract drifted" >&2
      exit 1
    fi

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_files.sql
  fi

  # Migration 110 evolves the one canonical case-task table and command/read
  # surfaces with mutually exclusive timed, all-day and unscheduled deadlines.
  if [[ "$(basename "$migration")" == 110_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_task_all_day_deadlines.sql
  fi

  # Migration 111 exposes exact first stage-entry facts only when the existing
  # private workflow receipt and append-only audit event prove one transition.
  if [[ "$(basename "$migration")" == 111_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_stage_entry_projection.sql
  fi

  # Migration 112 adds the one explicit main application and its university-
  # owned all-day deadline without weakening the status-event contract.
  if [[ "$(basename "$migration")" == 112_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_application_details.sql
  fi

  # Migration 114 hardens the case-safe document-slot link command added by
  # migration 113. Run the final contract only after both migrations apply.
  if [[ "$(basename "$migration")" == 114_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_case_links.sql

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_case_links_concurrency_setup.sql \
      >"$p113c_concurrency_setup_log" 2>&1; then
      echo "Migration 114 concurrency setup failed." >&2
      cat "$p113c_concurrency_setup_log" >&2
      exit 1
    fi

    node "$deadline_runner" 15000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p113c_hold_lock=1 \
      -v p113c_hold_seconds=3 \
      -v p113c_target_id=59911399-0000-4000-8000-000000000501 \
      -v p113c_request_id=59911399-0000-4000-8000-000000000801 \
      -f /workspace/supabase/tests/platform_document_case_links_concurrency_worker.sql \
      >"$p113c_concurrency_worker_a_log" 2>&1 &
    p113c_concurrency_worker_a_pid=$!

    p113c_concurrency_ready=0
    for _ in {1..50}; do
      if grep -Fq 'P113C_LOCK_HELD=1' \
        "$p113c_concurrency_worker_a_log" 2>/dev/null; then
        p113c_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$p113c_concurrency_ready" != "1" ]]; then
      echo "Migration 114 concurrency worker did not reach the overlap marker." >&2
      cat "$p113c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 12000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v p113c_hold_lock=0 \
      -v p113c_hold_seconds=0 \
      -v p113c_target_id=59911399-0000-4000-8000-000000000502 \
      -v p113c_request_id=59911399-0000-4000-8000-000000000802 \
      -f /workspace/supabase/tests/platform_document_case_links_concurrency_worker.sql \
      >"$p113c_concurrency_worker_b_log" 2>&1; then
      echo "Migration 114 overlapping document-link worker failed." >&2
      cat "$p113c_concurrency_worker_b_log" >&2
      cat "$p113c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! wait "$p113c_concurrency_worker_a_pid"; then
      p113c_concurrency_worker_a_pid=""
      echo "Migration 114 lock-owning document-link worker failed." >&2
      cat "$p113c_concurrency_worker_a_log" >&2
      exit 1
    fi
    p113c_concurrency_worker_a_pid=""

    if ! grep -Fxq 'P113C_OUTCOME=ok' \
      "$p113c_concurrency_worker_a_log" \
      || ! grep -Fxq 'P113C_OUTCOME=PT409' \
        "$p113c_concurrency_worker_b_log"; then
      echo "Migration 114 same-version workers did not produce one success and one PT409." >&2
      cat "$p113c_concurrency_worker_a_log" >&2
      cat "$p113c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_case_links_concurrency_assert.sql \
      >"$p113c_concurrency_assert_log" 2>&1; then
      echo "Migration 114 concurrent document-link durable-state assertion failed." >&2
      cat "$p113c_concurrency_assert_log" >&2
      exit 1
    fi
  fi

  # Migration 115 removes caller-selected document-clean claims and requires
  # one append-only ClamAV proof before approval or private download.
  if [[ "$(basename "$migration")" == 115_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_malware_scanning.sql
  fi

  # Migration 116 makes clean ingress proof part of reservation authority and
  # makes document publication plus its durable scan proof one transaction.
  if [[ "$(basename "$migration")" == 116_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_malware_scan_transaction_boundaries.sql
  fi

  # Migration 117 adds append-only human case notes on leads and student
  # cases behind RPC-only access with domain actor guards.
  if [[ "$(basename "$migration")" == 117_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_notes_rls.sql
  fi

  # Migration 118 extends university applications with validated country and
  # degree fields while preserving the canonical Admissions command surface.
  if [[ "$(basename "$migration")" == 118_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_application_geography.sql
  fi

  # Migration 119 extends the staff communications, Sales and Admissions queue
  # projections. Keep this explicit path so a missing contract suite fails.
  if [[ "$(basename "$migration")" == 119_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_queue_read_extensions.sql
  fi

  # Migration 120 adds organization-scoped reply snippets with optimistic
  # create, update and archive commands.
  if [[ "$(basename "$migration")" == 120_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_reply_snippets.sql
  fi

  # Migration 121 bridges archived WhatsApp message media into the canonical
  # case document pipeline through an audited intent/completion ledger.
  if [[ "$(basename "$migration")" == 121_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_message_media_case_attach.sql
  fi

  # Migration 122 adds the exact server-derived waiting_since projection and
  # waiting-only Inbox filter. Exercise its ordering, cursor and RLS contract
  # immediately at the migration boundary so later schema cannot mask drift.
  if [[ "$(basename "$migration")" == 122_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_waiting_projection.sql
  fi

  # Migration 123 adds exact-subject profile notes and the latest-note Sales
  # projection. Exercise the projection and authorization boundary in-place.
  if [[ "$(basename "$migration")" == 123_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_profile_pipeline_notes.sql
  fi

  # Migration 124 adds bounded task/application-deadline calendar projections.
  if [[ "$(basename "$migration")" == 124_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_calendar_deadline_projections.sql
  fi

  # Migration 125 narrows media-to-case authority to the exact conversation
  # case. Re-run the 121 suite so it exercises both historical and corrected
  # boundaries at their immutable migration checkpoints.
  if [[ "$(basename "$migration")" == 125_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_message_media_case_attach.sql
  fi

  # Migration 126 adds the private Student Portal provisioning receipt and
  # fenced invite/finalization coordinator contract.
  if [[ "$(basename "$migration")" == 126_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_provisioning.sql
  fi

  # Migration 127 adds only Student-self Portal read models. Exercise its
  # exact columns, grants, RLS preservation and data-minimization boundary at
  # the immutable migration checkpoint.
  if [[ "$(basename "$migration")" == 127_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_read_models.sql
  fi

  # Migration 128 bounds Student upload scans before request-body work and
  # splits staff and Student document download authority. Prove the admission
  # ledger first, including an actual two-session serialized slot race, then
  # exercise current-version-only download grant and consume behavior.
  if [[ "$(basename "$migration")" == 128_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_scan_admission.sql

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_scan_admission_concurrency_setup.sql \
      >"$e5c_concurrency_setup_log" 2>&1; then
      echo "Migration 128 scan admission concurrency setup failed." >&2
      cat "$e5c_concurrency_setup_log" >&2
      exit 1
    fi

    node "$deadline_runner" 15000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v e5ac_request_id=58012891-0000-4000-8000-000000000002 \
      -v e5ac_hold_lock=1 \
      -v e5ac_hold_seconds=4 \
      -f /workspace/supabase/tests/platform_student_document_scan_admission_concurrency_worker.sql \
      >"$e5c_concurrency_worker_a_log" 2>&1 &
    e5c_concurrency_worker_a_pid=$!

    e5ac_concurrency_ready=0
    for _ in {1..50}; do
      if grep -Fq 'E5AC_SCAN_CLAIM_LOCK_HELD=1' \
        "$e5c_concurrency_worker_a_log" 2>/dev/null; then
        e5ac_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$e5ac_concurrency_ready" != "1" ]]; then
      echo "Migration 128 scan claim worker did not reach the lock marker." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 12000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v e5ac_request_id=58012891-0000-4000-8000-000000000003 \
      -v e5ac_hold_lock=0 \
      -v e5ac_hold_seconds=0 \
      -f /workspace/supabase/tests/platform_student_document_scan_admission_concurrency_worker.sql \
      >"$e5c_concurrency_worker_b_log" 2>&1; then
      echo "Migration 128 overlapping scan claim worker failed." >&2
      cat "$e5c_concurrency_worker_b_log" >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! wait "$e5c_concurrency_worker_a_pid"; then
      e5c_concurrency_worker_a_pid=""
      echo "Migration 128 scan claim lock holder failed." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi
    e5c_concurrency_worker_a_pid=""

    if ! grep -Fxq 'E5AC_OUTCOME=00000' "$e5c_concurrency_worker_a_log" \
      || ! grep -Fxq 'E5AC_WORKER=ok' "$e5c_concurrency_worker_a_log" \
      || ! grep -Fxq 'E5AC_OUTCOME=PT409' "$e5c_concurrency_worker_b_log" \
      || ! grep -Fxq 'E5AC_WORKER=ok' "$e5c_concurrency_worker_b_log"; then
      echo "Migration 128 slot scan race did not serialize to one claim." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      cat "$e5c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_scan_admission_concurrency_assert.sql \
      >"$e5c_concurrency_assert_log" 2>&1; then
      echo "Migration 128 scan claim durable-state assertion failed." >&2
      cat "$e5c_concurrency_assert_log" >&2
      exit 1
    fi

    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_download.sql

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_download_concurrency_setup.sql \
      >"$e5c_concurrency_setup_log" 2>&1; then
      echo "Migration 128 concurrency setup failed." >&2
      cat "$e5c_concurrency_setup_log" >&2
      exit 1
    fi

    node "$deadline_runner" 15000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v e5c_hold_lock=1 \
      -v e5c_hold_seconds=4 \
      -f /workspace/supabase/tests/platform_student_document_download_concurrency_worker.sql \
      >"$e5c_concurrency_worker_a_log" 2>&1 &
    e5c_concurrency_worker_a_pid=$!

    e5c_concurrency_ready=0
    for _ in {1..50}; do
      if grep -Fq 'E5C_SLOT_LOCK_HELD=1' \
        "$e5c_concurrency_worker_a_log" 2>/dev/null; then
        e5c_concurrency_ready=1
        break
      fi
      sleep 0.1
    done

    if [[ "$e5c_concurrency_ready" != "1" ]]; then
      echo "Migration 128 concurrency worker did not reach the slot-lock marker." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! node "$deadline_runner" 12000 docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v e5c_hold_lock=0 \
      -v e5c_hold_seconds=0 \
      -f /workspace/supabase/tests/platform_student_document_download_concurrency_worker.sql \
      >"$e5c_concurrency_worker_b_log" 2>&1; then
      echo "Migration 128 overlapping Student consume worker failed." >&2
      cat "$e5c_concurrency_worker_b_log" >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi

    if ! wait "$e5c_concurrency_worker_a_pid"; then
      e5c_concurrency_worker_a_pid=""
      echo "Migration 128 slot-locking worker failed." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      exit 1
    fi
    e5c_concurrency_worker_a_pid=""

    if ! grep -Fxq 'E5C_WRITER=ok' "$e5c_concurrency_worker_a_log" \
      || ! grep -Fxq 'E5C_OUTCOME=55P03' "$e5c_concurrency_worker_b_log"; then
      echo "Migration 128 overlapping consume did not fail NOWAIT with 55P03." >&2
      cat "$e5c_concurrency_worker_a_log" >&2
      cat "$e5c_concurrency_worker_b_log" >&2
      exit 1
    fi

    if ! docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_document_download_concurrency_assert.sql \
      >"$e5c_concurrency_assert_log" 2>&1; then
      echo "Migration 128 concurrency durable-state assertion failed." >&2
      cat "$e5c_concurrency_assert_log" >&2
      exit 1
    fi
  fi
  # Migration 131 adds the explicit next-step v2 projection while preserving
  # the immutable v1 rollback contract. Prove both catalog shapes and the
  # no-session denial without creating actors or business data.
  if [[ "$(basename "$migration")" == 131_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_next_steps_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 134_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_register_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 135_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=setup -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
    # Competing real PostgreSQL sessions, same expected revision: one winner.
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=worker -v p135_answer=a -v p135_request=991 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql &
    p135_worker_pid=$!
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=worker -v p135_answer=b -v p135_request=992 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
    wait "$p135_worker_pid"
    p135_worker_pid=""
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=assert -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=worker -v p135_operation=complete \
      -v p135_expected_revision=2 -v p135_answer=a -v p135_request=993 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql &
    p135_worker_pid=$!
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=worker -v p135_operation=save \
      -v p135_expected_revision=2 -v p135_answer=b -v p135_request=994 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
    wait "$p135_worker_pid"
    p135_worker_pid=""
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v p135_mode=assert_complete -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_assessments_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 138_* ]]; then
    # Both published country playbooks must be present for this real boundary.
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v a137_mode=setup -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_playbook_boundary.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v a137_mode=worker -v a137_value='First writer' -v a137_request=9801 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_playbook_boundary.sql &
    a137_worker_pid=$!
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v a137_mode=worker -v a137_value='Second writer' -v a137_request=9802 \
      -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_playbook_boundary.sql
    wait "$a137_worker_pid"
    a137_worker_pid=""
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -v a137_mode=assert -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_playbook_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 147_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_task_entry_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 148_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_catalog_publication_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 152_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_portal_retirement_boundary.sql
  fi
  if [[ "$(basename "$migration")" == 153_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_help_reply_notifications.sql
  fi
  if [[ "$(basename "$migration")" == 154_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/154_staff_organization_directory.sql
  fi

  # Migration 185 adds the cabinet_pending case_shape (S8 «выдача
  # приглашения для кабинетных дел»): Sales-reachable prepare/finalize/reissue
  # for a curator-less lead-cabinet case, gated by staff_can_access on the
  # linked lead rather than the family's usual admin-only authority. Exercise
  # it against the full current-boundary schema at its own checkpoint --
  # the 126 hook above stays pinned to the migration-126-era schema and
  # cannot see this shape at all.
  if [[ "$(basename "$migration")" == 185_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_cabinet_invites.sql
  fi

  # Migration 187 adds the curator kanban board «Воронка поступления»
  # (OTH-1): platform.student_cases.pipeline_stage/pipeline_hidden_at plus
  # platform.move_case_pipeline_v1 and platform.staff_admissions_pipeline_board_v1.
  # Exercise the privilege boundary at its own checkpoint, same style as 185.
  if [[ "$(basename "$migration")" == 187_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_pipeline_board.sql
  fi

  # Migration 188 adds case-task assignment notifications, the v2 enriched
  # notification page, mark-all-read and the lazily-materialized due-tomorrow
  # reminder (OTH-2). Same convention as 185 above: exercised at its own
  # checkpoint against the full current-boundary schema.
  if [[ "$(basename "$migration")" == 188_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_notifications_v2.sql
  fi

  # Migration 189 (OTH-3 «Договор и оплата»): tranches/payments are
  # platform.payment_obligations/payment_events extended (not a second
  # ledger) behind new resource-scoped write RPCs. Prove a resource-scoped
  # Sales grant (not the org-wide finance.manage/finance.event.confirm
  # authority) can create a tranche and record a payment on the SAME case an
  # ungranted Sales peer and the case's own Student are refused 42501 on;
  # replaying a request_id never double-counts; amount/currency edits and
  # archiving are rejected once a tranche is paid; the read RPC excludes
  # archived tranches from every sum; and the contract/receipt metadata RPCs
  # stay service_role-only.
  if [[ "$(basename "$migration")" == 189_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_agreement.sql
  fi

  # Migration 190 (OTH-4 «Uni & knowledge base»): optional program_name plus
  # the new author-attribution v2 read RPCs. Same own-checkpoint convention
  # as 185 above -- exercised against the full current-boundary schema, not
  # the migration-189-era snapshot alone.
  if [[ "$(basename "$migration")" == 190_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_application_author.sql
  fi

  # Migration 191 adds the per-case staff chat (OTH-5): platform.case_chat_command
  # (post/set_await/read), platform.case_chat_read_page_v1,
  # platform.staff_case_chat_threads_v1, the new 'case_message' staff
  # notification kind and the board's needs_reply column. Same convention as
  # 185/187/188 above: exercised at its own checkpoint against the full
  # current-boundary schema. This branch's ledger has a temporary numbering
  # gap at 189/190 (sibling OTH slices, merged separately) -- 191 is still the
  # correct checkpoint filename to match on here.
  if [[ "$(basename "$migration")" == 191_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat.sql
  fi

  # Migration 192 separates the portal access tiers (PORT-1a): the Student
  # branch of case-help operations and every Student document path now
  # require state IN ('active','closed'), while the shared pending-eligible
  # case gate (overview/notifications/catalog/assessments) is untouched.
  # Exercise the boundary at its own checkpoint, same style as 185.
  if [[ "$(basename "$migration")" == 192_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_access_tiers.sql
  fi

  # Migration 193 unifies the invited intake (PORT-1b): new invites carry
  # intake_flow='anketa_v1' — finalize binds the membership WITHOUT
  # activating the portal, the accepted user passes the same public анкета,
  # and approval reuses the invite's case instead of provisioning a second
  # one. Legacy receipts (DEFAULT 'legacy') keep the pre-193 behaviour.
  # Exercise the boundary at its own checkpoint, same style as 185/192.
  if [[ "$(basename "$migration")" == 193_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_invited_intake_unification.sql
  fi

  # Migration 194 converts the invite family's re-invite business conflicts
  # from the retryable SQLSTATE 40001 to PT409 (the 178/186 convention; the
  # 186 incident class -- PostgREST retries 40001 forever). The suite proves
  # the repeat-invite conflict is now PT409 with the UNCHANGED message and a
  # single receipt, and that prepare-replay/reissue/finalize fencing all
  # surface PT409. Exercise the boundary at its own checkpoint, same style
  # as 192/193.
  if [[ "$(basename "$migration")" == 194_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_invite_conflict_codes_pt409.sql
  fi

  # Migration 195 adds the Student-private university favourites (PORT-3b):
  # platform_private.university_favorites behind three Student-only RPCs
  # (set_university_favorite_v1 idempotent by construction,
  # student_university_favorites_v1, student_university_catalog_by_ids_v1 with
  # the 30-id cap). The guard is the 148 catalogue guard (student +
  # portal.read.self), deliberately case-independent. The suite proves own-set
  # CRUD and isolation between two Students, staff/anon/service_role denials,
  # foreign-org and unknown-id refusals, and replay idempotency. Exercised at
  # its own checkpoint, same convention as 185/192/193/194.
  if [[ "$(basename "$migration")" == 195_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_favorites.sql
  fi

  # Migration 196 adds the portal profile surface (PORT-5a):
  # student_profiles.portal_language (NOT NULL DEFAULT 'ru', ru/ky) behind
  # get_own_portal_profile_v1/set_own_portal_language_v1 (Student-only, the
  # 148/195 catalogue guard, case-state-independent; a legacy profile-less
  # case gets the minimal D2a row) plus platform_private.
  # account_deletion_requests behind request_account_deletion_v1 (idempotent
  # by request_id, one OPEN request per member) and the admin-only
  # staff_account_deletion_requests_v1. The suite proves own-only get/set,
  # untouched defaults on existing rows, per-member ledger isolation, the
  # admin queue, and staff/anon/service_role denials. Exercised at its own
  # checkpoint, same convention as 185/192-195.
  if [[ "$(basename "$migration")" == 196_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_profile_language.sql
  fi

  # Migration 197 adds the portal consultation request (PORT-5b):
  # platform_private.portal_consultation_requests behind
  # create_portal_consultation_request_v1 / own_portal_consultation_requests_v1
  # (Student-only, the 148/195/196 catalogue guard, case-independent;
  # idempotent by request_id, ONE OPEN request per member) and
  # staff_portal_consultation_requests_v1 / handle_portal_consultation_request_v1
  # (the REAL «Заявки» queue permission 'lead.read'; admin passes via the
  # staff_has_permission bypass, handle conflicts are PT409). The suite proves
  # own-only create/list, second-student isolation, one-open-per-member,
  # request_id replays, the 148-style institution refusals, granted-Sales vs
  # ungranted-curator both directions, anon/service_role denials and the 135
  # privacy mirror (no assessment content in the staff JSON, exact key set).
  # Exercised at its own checkpoint, same convention as 185/192-196.
  if [[ "$(basename "$migration")" == 197_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_consultation_requests.sql
  fi

  # Migration 198 adds the learning and professions engine (PORT-4a):
  # immutable versioned content (platform_private.learning_modules/lessons/
  # exercises, profession_cards) behind Student-only RPCs with the
  # case-INDEPENDENT 148/195/196 catalogue guard, per-exercise server-side
  # grading with instant разбор of the answered exercise only, the
  # server-computed mistake bank and the review RPC family. Learning state
  # is staff-invisible by standing decision (plan §6): the suite proves
  # 42501 for admin/sales/curator, peer and foreign Students, plus content
  # immutability and no audit projection. Exercised at its own checkpoint,
  # same convention as 185/192-196. The seed migration 199 carries its own
  # in-migration consistency assertions (P199 markers) and needs no
  # separate checkpoint file here.
  if [[ "$(basename "$migration")" == 198_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_learning_engine.sql
  fi

  # Migration 200 adds the STUDENT side of the per-case chat (PORT-5c):
  # platform.portal_case_chat_page_v1 / portal_case_chat_post_v1 over the
  # EXISTING 191 tables, gated by the 192-tightened
  # require_case_operations_actor (assisted-only). The suite proves the
  # own-thread read/post path, the awaiting_student -> needs_reply
  # transition, receipt idempotency with PT409 conflicts, the curator's
  # UNCHANGED 191 RPCs seeing the student post (real calls), pending-student
  # and staff/anon/service_role denials, second-student isolation and body
  # validation. Exercised at its own checkpoint, same convention as
  # 185/192-198.
  if [[ "$(basename "$migration")" == 200_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_case_chat.sql
  fi

  # Migration 241 («Студенты» queue backend, PR 1 of 2): the editable
  # «Следующий шаг / Срок» write platform.set_case_next_action_v1 (137 route
  # authority, admissions_version, request_id replay through audit_events,
  # the case.next.action.change journal row and its «История» allowlist),
  # the due-sorted keyset queue platform.staff_student_case_queue_v1 and
  # its counts platform.staff_student_case_queue_counts_v1. The suite proves
  # curator/Admin allowed, Sales/other curator/Student/anon/service_role
  # refused, replay, version conflict, clearing, NULL-date paging stability,
  # «Мои» without visibility widening, counts equal to rows and the
  # staff-only step (the Student projections student_portal_cases/profile
  # return it as NULL). Exercised at its own checkpoint against the full
  # current-boundary schema, same convention as 185/187-200.
  if [[ "$(basename "$migration")" == 241_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_next_action_queue.sql
  fi

  # Migration 242 («Студенты» «Ожидает начала», Э0.2 of the 25.09 redesign
  # plan): the queue page and counts accept the view 'pending' (state
  # 'pending'). The suite proves the pending rows, unchanged other views,
  # counts equal to rows for all six views, unchanged row visibility for an
  # own-scope curator and unchanged Sales/anon refusals.
  if [[ "$(basename "$migration")" == 242_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_queue_pending_view.sql
  fi

  # Migration 243 (track A2 «честное состояние», audit 26.09): the Student
  # 360 baseline checklist options read gets a lock-free gate, so it works
  # in the READ ONLY transaction PostgREST uses for a STABLE function. The
  # suite proves rows and no 25006 under READ ONLY (control: the old gate
  # still fails with 25006), 42501 without document.manage and 42501 for a
  # case outside the staff member's scope, and the same decisions as the
  # old gate for every fixture actor and case.
  if [[ "$(basename "$migration")" == 243_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_baseline_options_read_gate.sql
  fi

  # Migration 244 (access by role permissions, 26.09 access audit): invited
  # staff have coarse role NULL, so the suite models members exactly like
  # production (NULL coarse role, the production role bundles and scope
  # shapes). It proves board moves by case.update.append per case, curator
  # assignment working again for the Admin only, the requirements save for
  # document.manage holders, lead cabinet preparation for the Sales Manager on
  # accessible leads only, deletion requests for the Admin only, and
  # board/queue/counts/summary reads unchanged for staff and refused for
  # students, callers without a membership and anonymous callers.
  if [[ "$(basename "$migration")" == 244_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_access_by_permissions.sql
  fi

  # Migration 245 («Требуют действия» и «Ждём студента» по правде, owner
  # decision 26.09): «Требуют действия» counts an active case with no next
  # step and a case whose chat waits for staff; each queue row returns
  # needs_reply; a staff post sets awaiting_student (an explicit state in the
  # same command wins) and a student post keeps setting needs_reply. Members
  # modelled like production (coarse role NULL, the production bundles, as in
  # 244's suite): counts equal rows, no visibility widening, both chat
  # transitions, unchanged post idempotency and authority.
  if [[ "$(basename "$migration")" == 245_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_work_signals.sql
  fi

  # Migration 246 («Закрыть лид» и «Завершить дело», owner decision 26.09):
  # members modelled like production (coarse role NULL, the production
  # bundles, as in 244's suite). A Sales Manager closes and returns a lead of
  # the own department (another department, a handed-off lead, Admissions,
  # the Student, no membership and anon refused); the closed lead leaves the
  # board, chips and funnel and returns at its previous stage. The curator,
  # a department Admissions Manager and the Admin finish and return a case
  # (another curator, Sales, the Student, no membership and anon refused);
  # it moves between the active views and «Закрытые». Replay, request-id
  # reuse, version and state conflicts, and the 137 playbook guard.
  if [[ "$(basename "$migration")" == 246_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_case_closure.sql
  fi

  # Migration 247 (Э2 «Честные числа», owner decisions 26.09): one stage
  # resolver and one completed-handoff definition for the board, the funnel,
  # Lead 360 and the period «Переданы»; one «Продажи» count (non-archived
  # records by sale date). Members modelled like production (coarse role
  # NULL, the production bundles, as in 244's suite) on data that mirrors
  # production: one handed-off lead with an archived record, a cabinet
  # without a sale, records in and out of the archive, with and without a
  # sale date. The four numbers that disagreed now agree; the count
  # reconciles with the report month; no widening; refusals.
  if [[ "$(basename "$migration")" == 247_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_one_truth.sql
  fi

  # Migration 248 (owner decisions B and C of 26.09, access by permissions
  # after 244): members modelled like production with the 244 fixtures
  # (coarse role NULL, the production bundles and scope shapes). It proves,
  # both ways, that the Admissions Manager reads, lists curators for and
  # assigns a case a curator of its department declined — and nobody else
  # gains it — and that the Sales Manager prepares, reissues and finalizes the
  # cabinet invite of its own department's lead while the other department,
  # Admissions, the Student and anonymous callers are refused.
  if [[ "$(basename "$migration")" == 248_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_access_owner_defaults.sql
  fi

  # Migration 249 (a curator's decline commits; plan S3 and 248's rule B):
  # 042's case guard admits exactly 182's decline shape with the curator's
  # recorded decline. Members modelled like production (coarse role NULL, the
  # production bundles, as in 244's suite): the real 182 command commits the
  # decline (case, scopes, response, event, audit), only the current curator
  # declines, every other transition keeps its 042 refusal, a playbook-bound
  # case stays refused (137), and the Admissions Manager then sees and assigns
  # the declined case by migration 248's rule. 248's own suite keeps
  # asserting the pre-249 refusal at its checkpoint.
  if [[ "$(basename "$migration")" == 249_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_decline_guard.sql
  fi

  # Migration 250 (Э3 «Заявки», owner-accepted redesign plan 25.09): the
  # requests queue v2 with the lead owner, «take», «Ждут разбора / Все», every
  # tab's count and the newest request. Members modelled like production
  # (coarse role NULL, the production bundles, as in 244's suite): rows and
  # counts equal v1 for «Все», each tab's count equals its rows, «take»
  # appears exactly where the real mutate_sales_lead_workflow accepts the
  # actor as the owner (the command refuses the department Sales Manager and
  # Admissions; a stale take is a version conflict), no visibility widening,
  # students, callers without a membership and anon refused.
  if [[ "$(basename "$migration")" == 250_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_requests_queue_triage.sql
  fi

  # Migration 251 (Э7 «Отменить» на доске поступления с проверкой версии,
  # owner-accepted redesign plan 25.09): pipeline_version with its trigger and
  # move_case_pipeline_v2 beside the untouched v1. Members modelled like
  # production (coarse role NULL, the production bundles, as in 244's suite):
  # allowed and refused exactly like v1, request-id replay shared with v1, the
  # undo accepted when nobody moved the case and refused with
  # case_pipeline_moved (PT409) and the current position when someone did —
  # also away and back — with nothing written; v1 bumps the version; only
  # position changes bump and a direct write of the version is put back.
  if [[ "$(basename "$migration")" == 251_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_pipeline_move_undo.sql
  fi

  # Migration 252 (Э8.5 «Одна проверка документов — в EVO Docs», owner
  # decisions 28.09): each case queue row's documents object gains
  # oldest_submitted_at — the oldest current-version upload among waiting
  # checklist slots. Members modelled like production (coarse role NULL, the
  # production bundles, as in 244's suite): the wait counts from a re-upload,
  # never from older versions, other statuses or removed slots, and is NULL
  # when nothing waits; the six counts and the key set are exact; visibility,
  # the document gate, counts equal rows, refusals, definer and grants unchanged.
  if [[ "$(basename "$migration")" == 252_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_queue_document_wait.sql
  fi

  # Migration 253 (Э8.6 «Отчёт продаж», owner decisions 28.09):
  # «Оплачено в валюте договора» as columns (never `fields`), row v2 with the
  # reasons of a flag and the import's flag strings (never the snapshot),
  # read_sales_register_v4 with the manager key and options, manage v2 and
  # «Менеджеры в отчёте». Members modelled like production (coarse role NULL,
  # the production bundles, the 208 Sales Manager binding): v1/v2/v3 keep
  # their row keys, a currency difference flags only while the contract
  # amount is missing, the same gates as v1, the mapping only with
  # sales.register.import, and every other caller refused.
  if [[ "$(basename "$migration")" == 253_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_register_v4.sql
  fi

  # Migration 254 (Э8.7 «Отчёт продаж»: связь строк отчёта с лидами, owner
  # decision 28.09.2026): a plain context link (linked_lead_id), never a
  # pipeline sale. Members modelled like production (coarse role NULL, the
  # production bundles, the 208 Sales Manager binding, as in 253's suite):
  # search excludes a lead with a pipeline sale or an existing link and
  # out-of-scope leads; link/unlink share manage_sales_register_v2's gates
  # plus lead.read on the touched lead; refuses a manual or archived record, a
  # lead with a pipeline sale, a double link and a caller without lead.read;
  # optimistic version, replay, conflict; the panel read never guesses a name
  # without lead.read; strip v2 prefers a pipeline sale over a linked row and
  # v1 keeps its exact six record keys.
  if [[ "$(basename "$migration")" == 254_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_record_lead_link.sql
  fi

  # Migration 256 («Договор и оплата»: файл договора, PLAN_CHANGES
  # 01.10.2026): 189's contract-file metadata command audits the dotted
  # 'case.contract.file.upload', as 230 did for receipts. Replaying the
  # contract upload route, the case's own Sales rep (coarse role NULL) reads a
  # writable block, the service role records the stored file and the block
  # shows it: exactly one current row and one system audit event, replay
  # without a second write, a reused request_id refused, a newer contract
  # superseding the old, a direct Admin call refused 42501, and the function's
  # owner, grants, definer, search_path and volatility unchanged.
  if [[ "$(basename "$migration")" == 256_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_contract_file_audit_action.sql
  fi

  # Migration 258 (issue #1075, owner decision 01.10.2026, option 1): a sale
  # saved from the report into an already open cabinet writes the same
  # completed 088 handoff as the ordinary branch. Members modelled like
  # production (coarse role NULL, the production bundles, the 208 Sales Manager
  # binding); every case is created by the REAL sale command and answered by
  # the REAL 182 command: the 088 row, three starter tasks and audit exist, one
  # report record and no second record-creating audit, the curator accepts /
  # clarifies / declines, replay and a second sale are safe, the ordinary
  # branch is unchanged, the helper refuses a foreign case or a lead without a
  # sale, and the backfill restores exactly the receipt-proven cases once.
  if [[ "$(basename "$migration")" == 258_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_pending_case_handoff.sql
  fi

  # Migration 259: the direct WAHA -> CRM ingress keeps the whole sales
  # WhatsApp correspondence in the CRM. Real enqueue/claim/project/finish
  # chain with a synthetic organization: @lid chats (no phone made of LID
  # digits, one client for a LID chat and the same person's phone chat), typed
  # media markers, messages sent from the phone (own identity, no duplicate of
  # the CRM's own sends, deferred until the customer's first message), ACKs,
  # the new CHECK/trigger evidence and the private-routine catalog. Both engine
  # payload shapes are exercised: WEBJS (from = own, to = customer for a message
  # sent from the phone) and GOWS (from = the chat in both directions, to = null,
  # `_data.Info`), with the own number never taken for a customer or a phone.
  if [[ "$(basename "$migration")" == 259_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_lid_phone_media.sql
  fi

  # Migration 260: the WhatsApp history import, database lane. Real service
  # RPCs (begin, page, finish, preview) and the real live projection chain with
  # a synthetic organization: a window of REST history becomes live-shaped
  # conversations under history.message / missing / api_history evidence and the
  # private_waha_history_binding identity (never a verified webhook, never the
  # phone-sent identity), message times as created_at, no client, lead or
  # handoff, typed media markers; skipped and counted (outbound-only chats,
  # groups, own chat, CRM sends, API inbound, empty, out of window, malformed,
  # ids already bound); idempotent re-runs; import-then-live (promotion to
  # exactly one client and lead from the LIVE event, lead readers list the
  # conversation, an imported raw id arriving live is tolerated) and
  # live-then-import; the owner's go-live run (include_outbound_only + promote:
  # outbound-only chats become conversations without client or lead, the phone-sent
  # messages deferred before the import are projected into them once, later live
  # messages join them and the customer's first message promotes exactly once);
  # lead_mode none never promotes; forgery guards; a counts-only
  # preview that equals the import; Inbox order by last message; one summary
  # realtime invalidation per page; the same advisory lock keys as live; the
  # service-only catalog and the revoked v1 routines.
  if [[ "$(basename "$migration")" == 260_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_waha_history_import.sql
  fi

  # Migration 261 (owner decision 06.10.2026, «нет, все могут»): every member who
  # holds communication.read.full / communication.manual.send sees the SALES
  # WhatsApp conversations and answers them, not only their owner (the head of
  # sales). Members modelled like production (coarse role NULL, the production
  # bundles at own/department/organization scope); the conversations come from
  # the REAL WAHA projection chain and the replies go through the REAL manual-send
  # chain (request, authority trigger, exact claim, finish). The suite first
  # reverts 261 inside its own transaction to show the problem (no sales chat, no
  # send for a non-owner), then proves: the queue/snapshot/transcript/context/
  # latest-attempt readers and direct RLS selects for Admissions (own),
  # Admissions Manager and a non-admin Sales Manager (department), a role
  # without AI review and a read-only role; refusals for a keyless member, the
  # Student, another organization's Admin, no membership and anon; a record-scoped
  # reader sees one chat; the handed-off (curator-queue) chat, every other
  # conversation permission, the lead and the Student Case stay owner-scoped; the
  # sender recorded for a non-owner's reply is that member (participant, audit,
  # access version); the evaluator stays a hardened definer nobody can execute.
  if [[ "$(basename "$migration")" == 261_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_team_inbox.sql
  fi

  # Migration 262 (приём заявок сайта, PLAN_CHANGES 06.10.2026): 240's
  # receive_website_lead with the PL/pgSQL variable normalized_phone renamed
  # to contact_phone. Replaying the website route as the service role with an
  # owner modelled like production (coarse role NULL, a department Sales
  # Manager role): a valid enquiry is accepted with one client, one open
  # 'website' lead, one receipt and one audit event, the owner reads the
  # submission, a replay writes nothing, a reused requestId with another
  # payload is a conflict, the same phone attaches to the open lead, an
  # unknown country is still refused 22023, an owner without the Sales
  # permissions gets 'unavailable', and the body, definer, search_path and
  # service-only ACL differ from 240 by the rename only.
  if [[ "$(basename "$migration")" == 262_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_website_lead_intake_fix.sql
  fi

  # Migrations 263-265 («Маркетинг» М1, docs/archive/plans/2026-10-06-marketing-plan.md):
  # append-only attribution touches and the optional marks of the website
  # form (receive_website_lead's single signature, legacy payload unchanged,
  # bad marks dropped, replay keeps one touch), instagram / whatsapp_manual in
  # the manual list, the one channel rule and record_lead_touch, and the
  # admin-only overview, leads list and manual spend. Members modelled like
  # production (coarse role NULL, the production bundles, as in 247's suite),
  # on the real intake, manual-lead and workflow commands: admin reads; the
  # NULL-role Sales Manager, Admissions, coarse roles, a Student, no
  # membership, anon and service_role refused (42501); touches and spend only
  # appended; the overview reconciles with staff_sales_count_v1; the list pages
  # by (created_at, id) with no private field.
  if [[ "$(basename "$migration")" == 265_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_marketing_m1.sql
  fi

  # Migration 266 («Продажи → WhatsApp» as a full chat, owner decision
  # 06.10.2026): several CRM replies in a row (a v2 business key per click, v1
  # still one reply per inbound), the per-conversation queue head of the exact
  # claim, the duplicate guard for an unresolved unknown attempt, the
  # reconciliation of an OLDER attempt, the chat state and the message page
  # with origins. Real WAHA projection chain and real manual-send chain
  # (request -> authority trigger -> exact claim -> finish -> readback), members
  # modelled like production; the author is the sender; read-only, keyless,
  # other-organization and anon callers refused; grants of every new routine.
  if [[ "$(basename "$migration")" == 266_* ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_chat_replies.sql
  fi

  # «ИИ-агент» P1 (docs/archive/plans/2026-10-06-ai-agent-plan.md, ADR 0032): schema,
  # role evo_ai_agent, rights, queue and RPCs. Matched by name, not number, so
  # a renumbering at merge keeps the hook. The three migrations are applied a
  # SECOND time first (production-safe re-run: no new bundle, queue, price or
  # error), then the suite proves on the real chain: the role reads no table and
  # executes only the 19 agent functions; the rights grant (new bundle
  # versions, moved assignments, idempotent); tickets (consent, access,
  # single use, 60 s, purpose, 60 per member per minute); no dialog text
  # without a redemption for every agent function; the admin-only seed
  # allowlist; worker indexing through the queue; hybrid search; one generator
  # per answer, citations to live client documents only, supersede/409, stale
  # insert and a follow-up stale after a newer staff message; 20/min rate
  # limit; spend sums, prices by day and the budget cap, which an unpriced
  # model cannot bypass; a reservation released before any Gemini call
  # returns the headroom, a settled one is never touched.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_rpc.sql ]]; then
    while IFS= read -r ai_agent_migration; do
      docker exec "$container_name" \
        psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -f "/workspace/$ai_agent_migration" >/dev/null
    done < <(
      cd "$repo_root"
      find supabase/migrations -maxdepth 1 -type f \
        \( -name '*_platform_ai_agent_schema.sql' -o -name '*_platform_ai_agent_rights.sql' \
        -o -name '*_platform_ai_agent_rpc.sql' \) | sort
    )
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p1.sql
    # Slice 6: the exact SQL blocks of docs/runbooks/ai-agent-seed.md (preview,
    # the admin seed of client and internal pages and of «Правила общения»,
    # rehearsal by rollback, the read-only checks, the guards) and the
    # reversible trash of the «ИИ-ассистент» folder on a synthetic knowledge
    # base in the production shape.
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_seed_runbook.sql
  fi

  # «ИИ-агент» P1, срез 5 (окно ИИ в чате): the saved answer shows its sources
  # from the database — chunk text, document title, audience and pages — never
  # the quote/title/audience the agent stored; open «Лист сверки» items mark a
  # source, superseded documents are not live, deleted or foreign chunks are
  # missing with no text; access and the 15-function staff inventory are
  # unchanged. Matched by name, like the hook above.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_answer_sources.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_answer_sources.sql
  fi

  # «ИИ-агент» P2 (docs/archive/plans/2026-10-06-ai-agent-plan.md §4.5, §7, §8, §13,
  # §15 P2): files, «Лист сверки», Laboratory. Matched by name, not number.
  # Each of the three migrations is applied a SECOND time right after itself
  # (production-safe re-run at its own point of the chain: no new bucket,
  # policy, column, constraint or error). After the Laboratory migration a
  # stale re-run of the review migration must be refused by its exact
  # function inventory (it would otherwise downgrade search_v1), and the suite
  # proves on the real chain: the private bucket and its RESTRICTIVE policy
  # even under a permissive probe policy; 27 staff and 30 agent functions,
  # hardened, the broker authorization for service_role only, the agent role
  # with no table privilege; uploads (rights, company-material and client
  # confirmations, type, ClamAV proof, duplicate PT409 with the title, replay,
  # replacement rules); content/pages/review items only under the lease; the
  # broker authorization per object; swap-when-ready including a failed new
  # version; the personal-document stop and its override; deletion mid-
  # processing; the viewer; the review sheet (rights, expected status,
  # confirm/correct/dismiss/reopen, applying unverified in search and
  # sources); reindex on the base SHA with reused chunk IDs and vectors and
  # anchor_ambiguous; Laboratory ticket isolation both ways, the 20/min limit,
  # session revisions, `before` exactly once, apply of a document edit, a new
  # fragment, rules and an example, conflict PT409 and status, «Не менять»,
  # example validity by rules, model and document versions, maintenance.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_files.sql \
    || "$(basename "$migration")" == *_platform_ai_agent_review.sql \
    || "$(basename "$migration")" == *_platform_ai_agent_lab.sql ]]; then
    docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >/dev/null
  fi
  if [[ "$(basename "$migration")" == *_platform_ai_agent_lab.sql ]]; then
    ai_agent_review_migration="$(
      cd "$repo_root"
      find supabase/migrations -maxdepth 1 -type f -name '*_platform_ai_agent_review.sql' | sort | head -n 1
    )"
    if docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$ai_agent_review_migration" >"$ai_agent_p2_stale_rerun_log" 2>&1; then
      echo "the AI agent review migration re-ran after the Laboratory migration" >&2
      exit 1
    fi
    if ! grep -Fq "ai_agent_function_inventory_drift" "$ai_agent_p2_stale_rerun_log"; then
      echo "the stale AI agent review re-run failed for the wrong reason" >&2
      sed -n '1,40p' "$ai_agent_p2_stale_rerun_log" >&2
      exit 1
    fi
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p2.sql
  fi

  # «ИИ-агент» P3 (docs/archive/plans/2026-10-06-ai-agent-plan.md §5.2–5.4, §6.1, §9,
  # §13, §15 P3): client memory and media in context. Matched by name, not
  # number. The migration is applied a SECOND time right after itself
  # (production-safe re-run: no new table, constraint, pointer or error); a
  # stale re-run of the Laboratory migration after it must be refused by its
  # exact function inventory (it would otherwise downgrade maintenance_v1).
  # Then the suite proves on the real chain (WAHA projection for every
  # message, members modelled like production): the table is FORCE RLS
  # without policies or grants; 30 staff and 34 agent functions, hardened;
  # the four agent functions refuse while memory is off or consent is missing,
  # and enabled they serve sales conversations only; pointers carry no text;
  # the inbound cursor stays 5 minutes back (a late projection is returned);
  # due rules (> 20 messages and 6 uncovered; +3 do not refresh, +6 do), the
  # 80-message batch, interest once a minute, rebuild after an older message;
  # the put guards (lease, version, boundary, caps, phones and e-mails); media
  # markers (259/060/061) become kinds with the caption only and no file
  # names; the staff view, clear (ai.agent.use, audit without text, rebuild
  # pointer) and toggle (PT412, PT409, enable enqueues long chats, disable
  # purges); a consent revoke turns memory off and purges it; maintenance;
  # the answer context carries memory.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_memory.sql ]]; then
    docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >/dev/null
    ai_agent_lab_migration="$(
      cd "$repo_root"
      find supabase/migrations -maxdepth 1 -type f -name '*_platform_ai_agent_lab.sql' | sort | head -n 1
    )"
    if docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$ai_agent_lab_migration" >"$ai_agent_p3_stale_rerun_log" 2>&1; then
      echo "the AI agent Laboratory migration re-ran after the memory migration" >&2
      exit 1
    fi
    if ! grep -Fq "ai_agent_function_inventory_drift" "$ai_agent_p3_stale_rerun_log"; then
      echo "the stale AI agent Laboratory re-run failed for the wrong reason" >&2
      sed -n '1,40p' "$ai_agent_p3_stale_rerun_log" >&2
      exit 1
    fi
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p3.sql
  fi

  # «ИИ-агент» P4 (docs/archive/plans/2026-10-06-ai-agent-plan.md §11, §15 P4, ADR 0031):
  # the night autoresponder, shipped off. Matched by name, not number. Each of
  # the three migrations is applied a SECOND time right after itself
  # (production-safe re-run: no new column, constraint, trigger, row or
  # error); a stale re-run of the memory migration after the RPC migration
  # must be refused by its exact function inventory (it would otherwise
  # downgrade inbound_since_v1 and maintenance_v1). Then the suite proves on
  # the real chain (WAHA projection for every client message, the canonical
  # authorize -> exact claim -> finish chain for the send, members modelled
  # like production) every row of the plan's «Где проверяется» table at
  # commit and at authorize, the final-phrase day rules, the window, the
  # stop words and links, one decision per message, the service-role-only
  # authorize/record, the insert guard and the one-source CHECK, the
  # «autoreply» transcript origin, pauses, summaries and the «Позвонить
  # клиенту» task (once, none in shadow), three shadow nights before live,
  # staff readers that hide client text, and unchanged manual sends. Finally
  # the 266 (chat replies) and 261 (team inbox) suites run again on the
  # post-P4 chain: the manual WhatsApp send path behaves exactly as before.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_autosend_schema.sql \
    || "$(basename "$migration")" == *_platform_ai_agent_autosend_send_path.sql \
    || "$(basename "$migration")" == *_platform_ai_agent_autosend_rpc.sql ]]; then
    docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >/dev/null
  fi
  # A database that applied an earlier 275 has no ai_autosend_log
  # final_reason_code (CREATE TABLE IF NOT EXISTS skips the table). Simulated
  # in one rolled-back transaction: drop the column, re-run 275 (without its
  # own BEGIN/COMMIT), and require the column and both CHECKs back with their
  # exact definitions.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_autosend_schema.sql ]]; then
    {
      cat <<'SQL'
BEGIN;
CREATE TEMP TABLE ai275_final_reason_before ON COMMIT DROP AS
  SELECT c.conname, pg_catalog.pg_get_constraintdef(c.oid) AS def FROM pg_catalog.pg_constraint c
  WHERE c.conrelid = 'platform_private.ai_autosend_log'::REGCLASS
    AND c.conname IN ('ai_autosend_log_final_reason_code_check', 'ai_autosend_log_final_reason_check');
ALTER TABLE platform_private.ai_autosend_log DROP COLUMN final_reason_code;
SQL
      sed -e '/^BEGIN;$/d' -e '/^COMMIT;$/d' "$repo_root/$migration"
      cat <<'SQL'
DO $ai275_earlier_rerun$
BEGIN
  IF (SELECT count(*) FROM ai275_final_reason_before) <> 2
    OR (SELECT count(*) FROM pg_catalog.pg_attribute a WHERE a.attrelid = 'platform_private.ai_autosend_log'::REGCLASS
      AND a.attname = 'final_reason_code' AND NOT a.attisdropped AND a.atttypid = 'text'::REGTYPE) <> 1
    OR EXISTS (SELECT b.conname, b.def FROM ai275_final_reason_before b
      EXCEPT SELECT c.conname, pg_catalog.pg_get_constraintdef(c.oid) FROM pg_catalog.pg_constraint c
      WHERE c.conrelid = 'platform_private.ai_autosend_log'::REGCLASS) THEN
    RAISE EXCEPTION 'ai275_final_reason_code_not_restored';
  END IF;
END
$ai275_earlier_rerun$;
ROLLBACK;
SQL
    } | docker exec -i "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" >/dev/null
  fi
  if [[ "$(basename "$migration")" == *_platform_ai_agent_autosend_rpc.sql ]]; then
    ai_agent_memory_migration="$(
      cd "$repo_root"
      find supabase/migrations -maxdepth 1 -type f -name '*_platform_ai_agent_memory.sql' | sort | head -n 1
    )"
    if docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$ai_agent_memory_migration" >"$ai_agent_p4_stale_rerun_log" 2>&1; then
      echo "the AI agent memory migration re-ran after the autoresponder migrations" >&2
      exit 1
    fi
    if ! grep -Fq "ai_agent_function_inventory_drift" "$ai_agent_p4_stale_rerun_log"; then
      echo "the stale AI agent memory re-run failed for the wrong reason" >&2
      sed -n '1,40p' "$ai_agent_p4_stale_rerun_log" >&2
      exit 1
    fi
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p4.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_chat_replies.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_team_inbox.sql
  fi

  # «Продажи → WhatsApp»: имя из профиля WhatsApp и больше цифр номера (просьба
  # владельца 07.10.2026). Matched by name, not number, so a renumbering at merge
  # keeps the hook. On the REAL projection chain and the REAL history import:
  # the profile name (GOWS PushName, WEBJS notifyName, a LID chat with its phone
  # in SenderAlt) renames only a placeholder client, never a typed name; a «.»
  # name is no name; the sales phone's own profile name names nobody; a history
  # chat without a client gets its number from the history evidence and its name
  # at the first live message; the reader masks the number in the database
  # («+996 ••• 12 46 64»), separates chats ending in the same four digits,
  # shows a client's name only under client.read (a sales-chat reader without
  # it sees the profile name), and refuses a keyless member, another
  # organization, anon and service_role; a rename the database refuses never
  # fails the projection and a locked client row is skipped, not waited on;
  # the backfill is idempotent. Then the 266 (chat replies), 261 (team inbox) and P4 (AI
  # autoresponder) suites run again on the post-278 chain: the capture
  # triggers leave the live WhatsApp and AI paths unchanged.
  if [[ "$(basename "$migration")" == *_platform_whatsapp_contact_identity.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_contact_identity.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_chat_replies.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_team_inbox.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p4.sql
  fi

  # «Продажи → WhatsApp»: «Сортировка» — «Сначала новые» / «Неотвеченные»
  # (owner request 08.10.2026). Matched by name, not number, so a renumbering
  # at merge keeps the hook. 122's queue reader re-created with two optional
  # arguments: one reader per schema (no ambiguous overload), the 16 keys,
  # definer/invoker split and grants of 122; on chats of the REAL WAHA chain
  # (customer messages and answers from the sales phone) the default order and
  # cursor are unchanged, «Неотвеченные» puts chats awaiting our answer first
  # (freshest first) and the rest after, page by page with no duplicate and no
  # gap, chats move between the groups as messages arrive, search and «only
  # awaiting» agree, an incomplete cursor is refused, the snapshot reader still
  # resolves, refusals unchanged. Then the 261 (team inbox), 266 (chat replies)
  # and P4 (AI autoresponder) suites run again on the post-279 chain: the
  # running application's 9-argument calls keep working.
  if [[ "$(basename "$migration")" == *_platform_inbox_unanswered_first.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_unanswered_first.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_team_inbox.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_chat_replies.sql
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_p4.sql
  fi

  # «Удаление аккаунта по запросу» (решения владельца 07.10.2026, упрощение
  # для 1.0 от 08.10.2026). Matched by name, not number, so a renumbering at
  # merge keeps the hook. Accounts come through the real анкета path; the
  # suite proves who may ask and who may process (the system Admin only),
  # that processing a simple account changes no row outside its own
  # foreign-key set (full md5 snapshot) and leaves none of it, that every
  # non-simple kind is refused, the manual «Отметить выполненным» rules,
  # idempotency, the one-transaction guard bypass and the timing on volume.
  if [[ "$(basename "$migration")" == *_platform_account_deletion.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_account_deletion.sql
  fi

  # «Добавить студента» без отдела продаж и импорт клиентов (решения владельца
  # 16.10.2026). Matched by name, not number, so a renumbering at merge keeps
  # the hook. Members are modelled like production (coarse role NULL, the 244
  # bundles) and receive case.create.direct through the migration's own
  # publication function; the suite proves who may create (a curator only for
  # itself, the manager within its department or without a curator, the Admin
  # for anyone; Sales, the Student, no membership and anon refused),
  # idempotency, stage, profile and money, «Ждут куратора» and the assignment
  # of a curator-less case (the e1 portal-activation fix), the service-only
  # import (refused to authenticated and anon, idempotent by external
  # reference), and that no sales record, handoff, open lead or marketing
  # cohort row appears.
  if [[ "$(basename "$migration")" == *_platform_admissions_direct_student.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_direct_student.sql
  fi

  # «Один список стран» (282): the same suite after the migration proves the
  # DB source equals src/lib/study-countries.json and the six-country literals
  # of 118/190/214 equal it; the website receiver accepts exactly what it
  # accepted before (current and legacy site values, same lead directions,
  # same refusals, payload unchanged, service-only); the student catalog,
  # favourites, by-ids, recent universities and a new consultation show only
  # CN, MY, AE, TR, IT, CZ while the staff catalog sees every country, and the
  # hidden favourites are counted for their owner; the анкета RPC still
  # accepts the legacy codes old clients send and a lone «undecided» (seen by
  # the Admin and the review department, not a CN curator, approved with no
  # direction), refuses «undecided» with a country, and a stored PL анкета
  # stays valid, replayable, decidable and resubmittable; the new helpers are
  # closed to every client role.
  if [[ "$(basename "$migration")" == *_platform_single_country_list.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_single_country_list.sql
  fi
  # «Университеты v2: география и стоимость» (283): the same suite after the
  # migration proves the prior catalogue RPCs are byte-identical and keep
  # their shape; the student index and detail show only published data of
  # the six countries of the student's organization (another organization's
  # student, staff and anon 42501, notModified, one-call detail equal to the
  # four reads it replaces, agency name and URL hidden); staff RPCs by the
  # catalogue publication right or the system Admin, agency confirmation
  # Admin only, the service role only with a named live Admin; the agency
  # CHECK; request_id idempotency; city rules; no client table access.
  if [[ "$(basename "$migration")" == *_platform_catalog_geography_costs.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "n283_old_rpcs_md5=$n283_old_rpcs" \
      -f /workspace/supabase/tests/platform_catalog_geography_costs.sql
  fi

  # «Выбор страны студента» (284, PLAN_CHANGES 16.10.2026, «Путь поступления
  # на «Главной»»): matched by name, so a renumbering keeps the hook. Right
  # after the migration: free-text country recognition, the default choice
  # (анкета, then case, then none), the Student's own idempotent write (six
  # codes or UNDECIDED), refusals of staff, an applicant, service_role and
  # anon with nothing written, no client grants and no audit_events, and the
  # choice counted as own rows of a simple account for deletion (280).
  if [[ "$(basename "$migration")" == *_platform_student_country_choice.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_country_choice.sql
  fi

  # «Подготовка к CSCA» (S5.1): the engine and its first math content. Matched
  # by name, not number, so a renumbering at merge keeps the hook. Runs after
  # the content migration: learning_modules_v1 equals the original 198 English
  # projection and never lists CSCA, the English write path keeps its key sets,
  # the content validators, item answers through the 198 path, timed tests
  # (server deadline, grace, no early finish for the mock, review hidden until
  # completion, automatic completion on read), spaced review, progress, error
  # reports, the privacy matrix and account deletion of the new state. The
  # byte-for-byte before/after v1 snapshot runs in
  # scripts/test-runners/test-csca-learning-postgres.sh.
  if [[ "$(basename "$migration")" == *_platform_csca_math_part1.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_csca_learning.sql
  fi

  # CSCA physics and chemistry stay closed until the owner's release row (31.12.2026):
  # the lists are empty and lesson/test reads and writes by id answer 42501. Matched by
  # name, not number, so a renumbering at merge keeps the hook.
  if [[ "$(basename "$migration")" == *_platform_csca_subject_releases.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_csca_subject_releases.sql
  fi

  # «Дописать и закрыть дела прямого импорта» (поручение владельца 17.10.2026):
  # matched by name, not number, so a renumbering at merge keeps the hook.
  # Members are modelled like production (coarse role NULL, the 244 bundles)
  # and receive case.create.direct through 281's own publication function; the
  # suite proves the service-only boundary (a user JWT, authenticated, anon, a
  # non-Admin actor, a Student refused), that only cases created by the import
  # are touched, the strict payload (every extra or forbidden key named, money
  # and country included), the overwrite of the name, phone, e-mail and birth
  # date and that an absent or blank value changes nothing, the contact of
  # another client reported without personal data, parents, education, route,
  # the board stage, the curator, the amoCRM lead id (a repeat and a conflict
  # that applies nothing), the note, the closure for every outcome (an already
  # closed case, a case without a curator, the curator in the same call),
  # replay and PT409, the journal principals and request ids, that money,
  # sales and 281's receipts are untouched, and the posture of the new objects.
  if [[ "$(basename "$migration")" == *_platform_admissions_direct_update.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_direct_update.sql
  fi

  # Phone and interest direction of a lead edited after creation (owner 11.12.2026, WhatsApp side panel).
  # Matched by name, not number, so a renumbering at merge keeps the hook. The suite proves the access gate
  # (Admin allowed; a Student, a member without the lead sales permission, no membership, anon and service_role
  # refused), the canonical +country phone, invalid input, the stale expected value (PT409), a number of
  # another active client refused in any spelling while an inactive client's number is free, that conversation
  # links are not touched, the five directions and clearing, idempotent replay and request-id conflicts, the
  # audit event with the last four digits only, and the posture of the new objects.
  if [[ "$(basename "$migration")" == *_platform_lead_phone_direction_edit.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_phone_direction_edit.sql
  fi

  # «Телефония Beeline KG», срез T1a (схема и RLS; docs/EVO_TELEPHONY_PLAN_
  # 2026-10-16.md §5.2, §6, §7.1; ADR 0033). Matched by name, not number, so a
  # renumbering at merge keeps the hook. The suite proves, with no telephony
  # function yet: eleven FORCE-RLS tables and seven check helpers with no policy
  # and no grant for any client role (catalog and 275 refused statements);
  # every flag ships OFF with the plan's defaults and every bound refuses what
  # it must; the recording link exists in one column (the leg, https only) and
  # nowhere else, the evidence refuses token/link-like keys and link-like values
  # and accepts the 19 documented PBX fields; the evidence and the chronology
  # are append-only; the state, outcome, match, result, dial, leg, grant and
  # task-link rules; a lead belongs to its client and follows it in a client
  # merge; every foreign key is ON DELETE RESTRICT.
  if [[ "$(basename "$migration")" == *_platform_telephony_schema.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_schema.sql
  fi

  # «Телефония Beeline KG», срез T1b (приём, проекция, ноги, окно успокоения,
  # очередь, сопоставление телефона; docs/archive/plans/2026-10-16-telephony-plan.md §5.1,
  # §5.2, §6.1, §6.2). Matched by name, not number, so a renumbering at merge
  # keeps the hook. Right after the migration the suite proves: four
  # service-only public functions and closed private helpers; the flag (no
  # settings row = off: evidence and queued work only, claim/project/settle
  # refuse); evidence (white list, token and link never stored, soft validation,
  # idempotency by the plan's key, request replay); the fields lock (23514)
  # answered as a rejected form row, never as an error; legs and calls by the
  # plan's rules 1-8 (employee answers, greeting is not an answer, answer is
  # irreversible, precedence, group and transfer, internal calls, out-of-order
  # messages, the leg key transition) with the recording link in the leg only;
  # phone matching; the queue (backoff, lease, dead letter) and the writer's
  # error capture (a NOT NULL, CHECK and UNIQUE violation leave only SQLSTATE and
  # a name); the 90-second quiet window.
  if [[ "$(basename "$migration")" == *_platform_telephony_ingest.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_ingest.sql
  fi

  # «Телефония Beeline KG», срез T2 (права и роли, allowlist журнала;
  # docs/archive/plans/2026-10-16-telephony-plan.md §11). Matched by name, not number, so
  # a renumbering at merge keeps the hook. Right after the migration the suite
  # proves: the six organization-level definitions; the two roles per active
  # organization (exact keys, bundle 1, nobody assigned, no access version
  # moved, an administrator-made role of the same label left alone, a second
  # run changing nothing, the function closed to every client role); that no
  # other role carries a telephony key; the rights matrix through the real
  # assignment RPC for manager, supervisor, a common-sections role, no role and
  # a Student, own scope and another organization refused, an inactive member
  # and an archived role losing the keys; every system admin holding all six
  # with no role, and the final check refusing a drifted catalog or a missing
  # admin key; the journal allowlist as the previous list plus exactly six
  # actions and three resource types, with closed ACLs.
  if [[ "$(basename "$migration")" == *_platform_telephony_rights.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_rights.sql
  fi

  # «Телефония Beeline KG», срез T4a (сверка по истории ВАТС, первичный импорт,
  # справочник сотрудников ВАТС, состояние и здоровье фоновой работы;
  # docs/archive/plans/2026-10-16-telephony-plan.md §5.3, §5.4). Matched by name, not
  # number, so a renumbering at merge keeps the hook. Right after the migration
  # the suite proves: five new service-only public functions and three closed
  # private helpers; the import flag shipping OFF and the shape locks of the new
  # state columns; the directory sync (by login without case, never assigning an
  # EVO employee, partial vs complete lists, reactivation and the one-employee
  # conflict); the plan (no settings row = nothing that writes calls, the
  # windows by the database clock, the daily window, the import floor); the
  # history apply (closed by the projection flag, the import by its own flag;
  # the pull outcome and the answer rule, a webhook outcome never overwritten,
  # an answer irreversible, the link only in the leg, the 360-day rule, the
  # import dropping unmatched numbers without a trace, a failing row costing
  # only itself with a coded error); the run mark (forward-only reconcile
  # cursor, backward-only import cursor with its floor); the health data.
  if [[ "$(basename "$migration")" == *_platform_telephony_reconcile.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_reconcile.sql
  fi

  # «Телефония Beeline KG», срез T5 (строки звонков в «Ленте» лида и результат
  # звонка одним нажатием; docs/archive/plans/2026-10-16-telephony-plan.md §9.4, §11, §12).
  # Matched by name, not number, so a renumbering at merge keeps the hook. Right
  # after the migration the suite proves: the two public functions (SECURITY
  # DEFINER, empty search_path, authenticated only) and the two closed helpers;
  # the callback day exists exactly with result «callback»; the switch (no
  # settings row or ui_enabled = false shows nothing and answers 42501 to the
  # unauthorised first); the row's exact keys, the masked phone, no number, no
  # link and no https text anywhere, newest first, leg participants, the client's
  # calls from before the lead, nothing of another client or organization,
  # hasMore, the since/until window; visibility by lead.read (department manager,
  # other department, supervisor, plain reader, Student, no roles, another
  # organization); who may set a result (dial_enabled and the dial right, own
  # calls for a manager, any visible call for the supervisor and the Admin, the
  # 7-day offer and 24-hour change windows, backfill and unanswered calls closed);
  # the command's error matrix without an existence leak, saved / unchanged /
  # changed results, the audit rows without number or name, and that nothing but
  # the result columns changes.
  if [[ "$(basename "$migration")" == *_platform_telephony_lead_feed.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_lead_feed.sql
  fi

  # «Данные продажи» и направление на деле прямого студента (290, PLAN_CHANGES
  # 17.10.2026). Matched by name, not number, so a renumbering at merge keeps the
  # hook. Members are modelled like production (coarse role NULL, the 244
  # bundles); cases come through 281's own command. The suite proves: the case
  # snapshot keeps its 33 columns in order and gains admissions_direction last
  # (full access only; the needs-curator reader still gets the row); the new
  # read answers the Admin and the case's own curator in the 32-key shape of
  # staff_lead_sale_conditions_v1 (equal to the lead read for the same lead), the
  # blank card for a case created without money, NULL for a sales-origin case
  # even to the Admin, and blank money keys without a finance section on the
  # case; it refuses (42501, no existence leak) another curator, Sales, the
  # Student, no membership, another organization, an unknown case, NULL
  # arguments and the reader of a needs-curator case; anon and service_role have
  # no EXECUTE; owner, definer, search_path, STABLE and ACL of both functions.
  if [[ "$(basename "$migration")" == *_platform_case_sale_conditions.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_sale_conditions.sql
  fi

  # «Задать направление» делу студента (292, PLAN_CHANGES 17.10.2026). Matched by
  # name, not number, so a renumbering at merge keeps the hook. Members are
  # modelled like production (coarse role NULL, the 244 bundles); cases come
  # through 281's own command, the ones no command can make (no direction,
  # closed, bound to a playbook) are written as the table owner. The suite
  # proves: the Admin sets a direction on a case that has none and changes a set
  # one; the Admissions Manager of the department changes its department's case;
  # the receipt is the committed row, admissions_version rises by one, one
  # audit_events row `case.direction.set` carries only the codes and versions, and
  # nothing else changes (the case row but the direction, version and updated_at,
  # tasks, assignments, lifecycle, money, applications, admissions events, the
  # lead's interest_direction, the audit count +1); the same value is a no-op even
  # with a stale version; the exact replay returns the original receipt and the
  # same request id with another payload, case or actor is a conflict; a stale or
  # overflowing version is PT409; IT, CZ and made-up values are 22023; a case
  # bound to a playbook refuses every value and a closed case is refused; the
  # curator of the case, another curator, Sales, the Student, no membership,
  # another organization, an unknown case and anon/service_role are refused; a
  # CN-scoped manager cannot move a CN case away from itself (rolled back) and
  # sees a case only while its direction is CN; owner, definer, search_path,
  # VOLATILE, ACL and the unchanged five-value CHECK.
  if [[ "$(basename "$migration")" == *_platform_case_direction.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_direction.sql
  fi

  # «Телефония Beeline KG», срез T11a (стирание телефонии по человеку и очистка
  # доказательств по сроку; docs/archive/plans/2026-10-16-telephony-plan.md §13). Matched
  # by name, not number, so a renumbering at merge keeps the hook. Right after
  # the migration the suite proves: six public functions (service-only) and six
  # closed private helpers; the receipt table closed to every client role; the
  # phone_match_keys column (the keys of the client match for every spelling,
  # none for an extension, an unreadable number or a rejected form); the lock
  # (UPDATE and DELETE refused with the shared text, TRUNCATE on the shared
  # guard, migration 280's account erasure still opens it, and a forged,
  # finished, foreign-organization or wrong-kind telephony receipt does not);
  # erasure by person with an md5 snapshot of every row of the six schemas
  # (by number, client and lead; by number alone; by client alone; by lead
  # alone; by a number nobody owns): exactly that person's calls, legs,
  # chronology, grants, task links, dial requests, evidence and work are gone
  # and no other row changed, including a bystander and the same number in
  # another organization; dry run, replay and conflicts; who may erase (a named
  # active system Admin of the organization only); and the 12-month evidence
  # purge in batches that keeps younger evidence and evidence with open work.
  if [[ "$(basename "$migration")" == *_platform_telephony_erasure.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_erasure.sql
  fi

  # «Телефония Beeline KG», срез T4b («Настройки → Телефония»: чтение, правка
  # настроек, сопоставление пользователей ВАТС; docs/archive/plans/2026-10-16-telephony-plan.md
  # §5.5, §6.3, §6.4, §9.1, §11, §12). Matched by name, not number, so a
  # renumbering at merge keeps the hook. Right after the migration the suite
  # proves: three authenticated-only staff functions and four closed private
  # helpers, the service health function (293) unchanged in posture and answer;
  # who may call them (the Admin and a «Телефония — руководитель» holder without
  # admin rights, through the real role assignment; the manager role, a member
  # without a role, a Student, an inactive member, another organization, anon,
  # service_role and a session without claims refused); the overview (default OFF
  # settings row created on the first read, PBX users with the count of legs
  # without a staff member, the staff list, no phone, link or token); versioned
  # saving (PT409, replay and conflict by request id, unchanged writes nothing,
  # CHECKs answered with the constraint name only, automation and import need
  # the projection flag, the escalation recipient must hold telephony.manage,
  # the ceiling stop mark cleared only by enabling automation); the journal rows
  # without a name, login or phone; the mapping confirmed against what the person
  # saw, one member per active PBX user, a switched-off PBX user not assignable,
  # past legs not reassigned.
  if [[ "$(basename "$migration")" == *_platform_telephony_settings.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_settings.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T6 (выдача и погашение права слушать запись,
  # учёт ответов источника, список записей звонков лида;
  # docs/archive/plans/2026-10-16-telephony-plan.md §6.4, §7, §11, §12). Matched by name,
  # not number, so a renumbering at merge keeps the hook. Right after the
  # migration the suite proves: four public functions (grant and list for
  # authenticated, consume and report for service_role only, the role check
  # inside) and a closed scope helper; the whole telephony catalog; the switch
  # (no settings row or ui_enabled = false refuses everyone, the Admin included);
  # the rights (listen.all any recording, listen.own a call he is on ANY leg of,
  # nobody else; an unknown leg looks like «not allowed» to everyone but a
  # listen.all holder); expired / unavailable / no-recording legs; the grant
  # (15 minutes, 40 uses, reused while valid, replaced after expiry or exhaustion,
  # one journal row per NEW grant and none per Range request, no number, name or
  # link in it, 30 new grants an hour per employee); consume (exact keys, the link
  # only here, the use counted atomically, wrong employee / organization / expired
  # / exhausted refused, a leg that stopped being available refused without
  # counting the use); report (a 404 on a call younger than 360 days keeps the
  # link and counts, three answers over six hours make it unavailable, 360 days
  # clear the link and expire it, the call follows its legs, ok resets); the lead
  # list (visibility by lead.read, who may listen, no link or number in it); and
  # that the link is read by consume only.
  if [[ "$(basename "$migration")" == *_platform_telephony_recordings.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_recordings.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T8 (задача «Перезвонить» по пропущенному, «Недозвон»
  # с каденсом, автозакрытие, задачи по результату звонка, потолки автоматики;
  # docs/archive/plans/2026-10-16-telephony-plan.md §6.1, §9.1, §9.2, §9.4). Matched by name, not
  # number, so a renumbering at merge keeps the hook. Right after the migration the suite
  # proves: the full catalog of twenty-one public telephony functions (one new, service-only)
  # and 22 closed private helpers; the automation mark and the new link kind; the
  # working-hours math as pure rules (19:55 -> tomorrow 10:10, 03:00 -> 10:15, Sunday,
  # closing edge, the local day across UTC midnight, the cadence units); the switches
  # (no settings row, projection off, automation flag off: nothing written); missed
  # inbound calls (the responsible person and every fallback, one decision per call,
  # repeats raising a counter, a task a person finished, chain / later-answered /
  # unmatched / ambiguous / age / backfill / unsettled / no-assignee rules); auto-close by
  # an answered call (same client, later than the task's call, the explicit day, a
  # reconciled call); unanswered outbound calls (the «Недозвон» result without an author,
  # the cadence and its replacement, the hint after five misses, refused and pull rows);
  # the result button («Перезвонить» + day, a changed day, a taken-back result, «Не
  # интересно»); the hourly and daily ceilings (both flags off, version, stop state,
  # journal, the unmarked call, merges and button tasks not counted); isolation of
  # organizations; a failing call costing only itself with a coded error; and no phone,
  # link or name in anything the automation wrote.
  if [[ "$(basename "$migration")" == *_platform_telephony_missed_tasks.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_missed_tasks.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T7 (кнопка «Позвонить»: проверки набора в базе,
  # идемпотентность, лимиты, журнал; docs/archive/plans/2026-10-16-telephony-plan.md §5.4, §6.5,
  # §9.1, §12). Matched by name, not number, so a renumbering at merge keeps the hook.
  # Right after the migration the suite proves: four public functions (options and
  # begin for authenticated, target and finish for service_role only, the role check
  # inside) and two closed helpers; the whole telephony catalog; the switch (no
  # settings row, ui_enabled alone, dial_enabled alone and outbound_paused all refuse
  # begin and hide the button, the Admin included); the rights (a plain lead reader, a
  # Student, a member without roles, another organization and anon refused); lead
  # visibility by lead.read (an unknown lead answers like an invisible one); the number
  # from the card only (no phone, a bare national number, a country outside the
  # allowed prefixes, short / service / premium ranges refused with a code, recorded as
  # a row without number or PBX login and one journal row; an added prefix opens its
  # country); the PBX mapping (not_mapped); the limits (gap, employee day, organization
  # hour and day, sliding windows, refusals not counted); idempotency (replay returns the
  # earlier result and writes nothing, another lead under the same id is PT409, another
  # employee has his own id space, a request without a result becomes unconfirmed once);
  # target (the number is read only here, by the right employee, status requested,
  # fresh) and finish (the single transition, the shape of every outcome, a repeat
  # changes nothing); and the journal (ids and codes only — no number, PBX login or call id).
  if [[ "$(basename "$migration")" == *_platform_telephony_dial.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_dial.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T7b: набор для звонка из «Позвонить» и окно первичного
  # импорта в 30 суток (подробности — у проверки якорей перед применением выше). Matched by
  # name, not number.
  if [[ "$(basename "$migration")" == *_platform_telephony_dial_bind.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_dial_bind.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T9 (неизвестный входящий номер -> клиент и лид
  # «Звонок», известный клиент без открытого лида -> задача последнему владельцу,
  # потолки автоматики, очередь «Заявок» v3 с вкладкой «Звонки»;
  # docs/archive/plans/2026-10-16-telephony-plan.md §6.2, §9.1, §9.3, §12, §18.2). Matched by
  # name, not number, so a renumbering at merge keeps the hook. Right after the
  # migration the suite proves: the service-only tick and the closed private
  # helpers (the whole telephony catalog, the missed-call tick included when that
  # slice is in the chain); the switches (no settings row, projection, the
  # unknown-lead flag); an unknown inbound number (answered or missed) made a
  # client «Звонок» + mask and a phone_call lead (stage new, no owner, channel
  # unknown, provenance, bound to the call id), the same number again and a client
  # that appeared in between attached instead of duplicated, and anonymous,
  # outbound, ambiguous, no-outcome, reconciled-duplicate, old, unsettled and
  # imported calls creating nothing; one decision per call; a known client with no
  # open lead giving ONE task to the last lead owner (escalation recipient, then an
  # Admin as fallbacks) and a missed call left to T8; the lead and task ceilings
  # (hour, day, shared with T8's links) stopping both flags with the journal event;
  # a failing call costing only itself; and the queue v3 (v2 plus phone_call leads,
  # the «Звонки» tab only with telephony ui_enabled, paging with cursor version 3,
  # roles without lead.read, other organizations, v2 untouched).
  if [[ "$(basename "$migration")" == *_platform_telephony_unknown_leads.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_unknown_leads.sql </dev/null
  fi

  # «Телефония Beeline KG», срез T10 (блок «Звонки» в «Отчёте продаж»;
  # docs/archive/plans/2026-10-16-telephony-plan.md §6.1, §9.1, §10, §11, §12). Matched by
  # name, not number, so a renumbering at merge keeps the hook. Right after the
  # migration the suite proves: one STABLE SECURITY DEFINER report for
  # authenticated only and two closed helpers; the whole telephony catalog; the
  # helpers on fixed dates (working seconds across a night, a Sunday, the 400-day
  # cap; the callback deadline); the switch (no settings row or ui_enabled =
  # false answers {"enabled": false} to the authorised only) and the rights
  # (report.read.all and report.read.own served, everyone else 42501, anon and
  # service_role cannot execute); the figures on a hand-built fixture (calls
  # once per call and employee, a leg cancelled by a colleague's answer not
  # counted, answered by talking, talk time, the result strip, the time to the
  # first touch of new leads in working seconds, the missed block with callback
  # in time / late / none / pending, the unassigned row, the zero row, the
  # Asia/Bishkek period bounds); the «own» scope (one row, no team, own missed
  # list only); other organizations never leak; and no raw number, link or
  # email in any answer.
  if [[ "$(basename "$migration")" == *_platform_telephony_report.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_report.sql </dev/null
  fi

  # Смена направления в «Журнале действий» и «Истории» дела (миграция «аудит
  # направления», migration 302, PLAN_CHANGES 17.10.2026). Matched by name, not
  # number. Real 292 command as the Admin on cases made by 281's command, plus
  # owner-written rows no command produces. The suite proves: the journal row of
  # case.direction.set has exactly one extra key, case_direction {from, to} (the
  # first set has from null), null for a code outside CN/MY/EUROPE/AE/TR; no other
  # action's row has it; the case history has direction_change on the same events
  # only; neither leaks a version, raw before/after or an unknown code; the helper
  # and the wrapped functions are owner-only; the allowlist gained the action once.
  if [[ "$(basename "$migration")" == *_platform_case_direction_audit.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_direction_audit.sql
  fi

  # «Телефоны: остаточные случаи сопоставления после 281» (issue #1198,
  # PLAN_CHANGES 17.10.2026). Matched by name, not number (a renumbering at
  # merge keeps the hook; the migration is 303). Members are
  # modelled like production (coarse role NULL, the 244 bundles); cases come
  # through 281's own command and import. Right after the migration the suite
  # proves: a number of another country typed without «+» (10-15 digits) has the
  # keys the direct path searches (+N, N, 00N) while the Kyrgyz spellings,
  # numbers with «+», short numbers and national prefixes (8 701 ..., 0532 ...)
  # keep what they had; a manual sales lead in any spelling of a stored +7 / +90
  # number is a duplicate and creates nothing, the website lands on that client;
  # a website enquiry on a client whose direct case is waiting for a curator or
  # active joins the lead of that case (receipt, repeat touch, journal row with
  # the case) and opens no sales lead, client or case, keeps the direction of
  # the lead, replays and conflicts as before; an open lead still wins; a closed
  # case opens a new lead as before; posture and refusals unchanged.
  if [[ "$(basename "$migration")" == *_platform_phone_match_followup.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_phone_match_followup.sql
  fi

  # «Отчёт продаж»: служебный перенос строк с созданием и связыванием карточек
  # лидов (import_sales_report_row_v1; PLAN_CHANGES 18.10.2026). Matched by name,
  # not number, so a renumbering at merge keeps the hook. The suite proves: the
  # service-only boundary (authenticated, anon, a service role carrying a user
  # identity, every actor who is not the Admin of the organization); the strict
  # payload (every refusal names its key, nothing is written by a refused call);
  # insert (the row, the answer, the journal, the receipt; a replay writes
  # nothing; PT409 for another body, another actor, another source); refresh
  # (an untouched import row brought up to a new source with its previous values
  # in the receipt, again and again while only the import wrote it; an archived,
  # owned or hand-edited row, or a missing one, refused); link_lead and link_only
  # by 254's rules (one lead one row, a pipeline sale, a foreign lead, an
  # archived row; every refusal rolls the whole call back); create_lead (client
  # and lead, E.164 phone, converted and ownerless, provenance, the note in the
  # receipt, outside the marketing cohort; lead_exists / case_exists create
  # nothing; a phone-spelling duplicate candidate); a journal without personal
  # data; isolation of organizations; the posture of the new objects. Written on
  # 18.10.2026 (as migration 299) and run in the integration pass as 304.
  if [[ "$(basename "$migration")" == *_platform_sales_report_import.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_report_import.sql </dev/null
  fi

  # «Отчёт продаж»: «Убрать» продажу с отметкой отказа (владелец, 18.10.2026;
  # PLAN_CHANGES 18.10.2026, migration 307). Matched by name, not number, so a
  # renumbering at merge keeps the hook. Members are modelled like production (coarse
  # role NULL, the department Sales Manager role bound to the 208 workflow key); the
  # service calls are made as the service path makes them. The suite proves: the
  # catalog and posture of every new function and of the closed receipts table
  # (append-only, forced RLS, no client privilege), the released reads and commands
  # byte-identical and the four edited bodies (staff_sales_count_v1, current_sales_funnel,
  # marketing_cohort, marketing_overview_v1) different only by the refusal condition; the interface
  # command set_sales_register_withdrawal_v1 (partial / unpaid, the change of kind,
  # «Вернуть», the version at every step, the stored columns, the gates of
  # manage_sales_register_v2: the system Admin without the Sales Manager role, another
  # department, another scope, a reader, a Sales Manager whose read role is wider than his
  # manage scope, the Student, anon, another organization;
  # stale, replay, conflict, an archived record, a missing or unchanged mark, invalid
  # kind or note, a journal without free text, the money untouched, an ordinary edit
  # and archive / restore that keep the mark); read_sales_register_v5 (exact key sets,
  # the `withdrawal` object, refused rows listed but out of the totals, the unresolved
  # counts and the sale slices, the `withdrawn` block with the paid amount per currency,
  # visibility as in v4, v1-v4 untouched); «Продажи» and the marketing reconciliation
  # (a refused record leaves staff_sales_count_v1 and its slices, the funnel's count and
  # the cohort's contract, comes back after «Вернуть», the reconciliation keeps matching); the
  # service calls mark_sales_report_row_withdrawn_v1 and archive_sales_report_row_v1
  # (the service-only boundary and the Admin actor, strict parameters, set / change /
  # clear / unchanged, an archived or missing row, replay and conflicts, the receipts
  # with the state before, a journal without personal data, isolation of organizations)
  # and create_sales_report_student_case_v1 (a case on a lead the report sold: no new
  # client or lead, the client row untouched, the профиль fields, the money, the receipt
  # with its import source and client_reused, case_exists, every refusal: a lead that is
  # not from the report or whose client is not active, a fingerprint that holds the lead,
  # the receipt key shared with 281's imports; the contact and client advisory locks, the
  # locked lead row and the organization limit of the existing-case search) with migration
  # 287's update completing and closing such a case while the lead stays a converted
  # report lead.
  if [[ "$(basename "$migration")" == *_platform_sales_report_withdrawal.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_report_withdrawal.sql </dev/null
  fi

  # Подсказка «Похоже на» (#1198, пункт 2; решение владельца 18.10.2026 и его
  # дополнение после review). Matched by name, not number (the migration is 306),
  # so a renumbering at merge keeps the hook. The suite creates cases through the
  # real «Добавить студента» command and leads through the manual command and the
  # website receiver, then proves the match across spellings (+996, national 0…,
  # digits-only), the relation mother | father | both, the ordering, that the same
  # person is no lookalike (and not a hidden match), that nothing is written or
  # merged, the two levels of the answer {matches, restricted, more} (the cases the
  # caller reads in full with their анкета are listed; for every other match the
  # answer says only restricted = true, the same bytes for one and for seven
  # cases), the cap of five (five answers more = false, seven more = true, the cap
  # counts readable cases only), the authorization matrix (the lead by who reads the
  # lead, the case by who reads the case; the Sales Manager, a profile-only reader,
  # a curator of another case, the Student, no membership, anon, service_role and
  # another organization are refused or shown only the fact) and the routine's
  # contract (one subject, constant messages, definer, read only).
  if [[ "$(basename "$migration")" == *_platform_parent_phone_lookalikes.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_parent_phone_lookalikes.sql </dev/null
  fi

  # Склейка подтверждённых дублей клиентов и закрытие лида «уже студент» служебными
  # функциями (владелец, 18.10.2026; PLAN_CHANGES 18.10.2026, migration 308). Matched by
  # name, not number, so a renumbering at merge keeps the hook. The suite proves: the
  # catalog and posture of both service calls, the helpers and the closed receipts; the
  # public resolve_client_duplicate as before (the old answer, replay, 23505, a non-Admin,
  # a foreign pair, a closed candidate) now over the shared merge; the merge call's boundary
  # (a `sub`, authenticated, anon), actor (only an active system Admin of the organization),
  # strict parameters, clients of another organization, a missing client, a client that is
  # not live, a closed candidate, two student cabinets, a lead a pipeline sale pins; its
  # effect (leads, case, conversation, a call on a moved lead; the merged client `merged`
  # and an alias; the bystander candidate stale; the candidate made `owner_confirmed` or the
  # open one used) and its contacts (an empty phone / e-mail filled with the unique index of
  # active clients untroubled, a differing one noted on the active case and kept in the
  # receipt, the same number written differently no conflict, two merges into one kept
  # client, a pair another active client holds not copied); replay, PT409 for another body,
  # actor or operation, a dry-run by ROLLBACK that leaves nothing; the lead closure (boundary,
  # actor, parameters, a case in work / pending / finished as «Поступил», every refusal,
  # 246's own reads and command over the closed lead, replay and conflicts); and a journal
  # without names, phones, e-mails or note text.
  if [[ "$(basename "$migration")" == *_platform_client_merge_service.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_client_merge_service.sql </dev/null
  fi

  # Лёгкий опрос кабинета студента и колокольчика CRM (срез A4 плана скорости; решение
  # владельца 19.10.2026, PLAN_CHANGES 19.10.2026, migration 309). Matched by name, not
  # number, so a renumbering at merge keeps the hook. Members are modelled like production
  # (coarse role NULL, the Admissions and Sales Manager roles with the production keys),
  # the Student cabinets are activated-case snapshots, and every change goes through the
  # real command. The suite proves: the catalog and posture of both functions (STABLE /
  # VOLATILE, definer, empty search_path, EXECUTE for authenticated only); the answer of
  # student_portal_poll_v1 {access, unread, version} (exactly three keys, unread = the
  # unread rows of the bell's source, a 32-hex version that repeats on a second call and
  # does not depend on the session time zone); what moves the version of which section
  # (a notification and a mark-as-read move every section, a stage change moves every
  # section, a payment obligation moves payments / home / admission, a document slot and a
  # review move documents / home / admission, a cabinet chat message moves «messages»
  # alone, the unrelated sections stay put); the pending Student (a version for every
  # section but «messages», where the chat's 42501 becomes version = null); everyone else
  # (staff, another organization, no membership, a suspended membership, a blocked profile,
  # a fresh and an old token) gets {"access": false}; neighbours and another organization
  # neither see nor move each other's versions; the 22023 for an invalid section, anon /
  # service_role / supabase_auth_admin / evo_ai_agent refused, the call inside a READ ONLY
  # transaction, and no data value in any answer. For staff_notifications_state_v1: access
  # for Admin, Sales Manager and Curator with unread = the page's unread_count and version
  # = md5 of the page; a new notification and a mark-as-read move the version; the poll
  # itself creates the due-tomorrow and the timed reminders once and neutralizes them when
  # the task is done (the side effect of staff_notifications_page_v2 it calls); a Student
  # and a session without membership get {"access": false}; it cannot run READ ONLY.
  if [[ "$(basename "$migration")" == *_platform_portal_light_poll.sql ]]; then
    docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_light_poll.sql </dev/null
  fi
  # «Права актора один раз на запрос» (SQL-оптимизация 19.10.2026, решение владельца;
  # PLAN_CHANGES 19.10.2026, migration 310). Matched by name, not number, so a renumbering at
  # merge keeps the hook. Run right after the migration, on the chain exactly as it was
  # released. The suite keeps the released bodies of the nine replaced functions under
  # private.pw310_old_* (their md5 is the migration's anchor) and proves, for every role and
  # scope (Admin, Sales Manager of a department, Sales «own», Admissions Manager of a
  # department, Admissions «own», a direction, record scopes, an organization reader, mixed
  # scopes, a Student, another organization, a member with no role, no membership), that the new
  # set of visible ids equals the per-row answer of the released staff_can_access /
  # platform_can_read_* functions on every lead, conversation, case and register record, that
  # every replaced function returns the same rows, order, fields and errors as its released
  # body, and that a suspension, a blocked profile, a revoked assignment, an archived role and a
  # changed department take effect on the very next call inside one transaction.
  if [[ "$(basename "$migration")" == *_platform_permission_once.sql ]]; then
    run_permission_once_suite ""
  fi
  # «Подключение WhatsApp» пишет в журнал платформы (migration 311, PLAN_CHANGES 20.10.2026).
  # Matched by name, not number. Run right after the migration, insisting on the suite's marker
  # (a psql exit code alone would pass a file that stopped early). The suite proves: the grants
  # (definer, empty search_path, one parameter, authenticated only), the Admin's one row per call
  # with the actor, organization, action, object and {kind} only, the refusal of everyone else
  # (42501) and of a bad kind (22023) with nothing written, the separation of organizations, and
  # the journal (allowlist plus exactly two, the ten safe keys, the other organization's rows hidden).
  if [[ "$(basename "$migration")" == *_platform_whatsapp_connect_audit.sql ]]; then
    whatsapp_connect_audit_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_connect_audit.sql </dev/null)"
    printf '%s\n' "$whatsapp_connect_audit_log"
    if ! grep -q 'W311_WHATSAPP_CONNECT_AUDIT_SUITE_PASSED' <<<"$whatsapp_connect_audit_log"; then
      echo "platform_whatsapp_connect_audit.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Восстановление пароля студента спрашивает у базы, не сотрудник ли пользователь Auth (migration 314,
  # задача #1195, PLAN_CHANGES 21.10.2026). Matched by name, not number. Run right after the migration,
  # insisting on the suite's marker. The suite proves: the grants of both service-only functions (definer,
  # empty search_path, STABLE, EXECUTE for service_role only; a staff session, anon and supabase_auth_admin
  # refused with 42501); staff membership in ANY status (a bootstrap Admin without an Auth marker, a member
  # without a role, invited / inactive / blocked memberships, a blocked profile) is TRUE, a Student, a profile
  # without a membership, a user without a profile, an unknown id and NULL are FALSE; the exact lookup by
  # address (case and spaces, the eight keys and the two staff markers only, UTC times, NULL for nobody,
  # 21000 for two users with one address, 22023 for a malformed address).
  if [[ "$(basename "$migration")" == *_platform_password_recovery_staff_check.sql ]]; then
    password_recovery_staff_check_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_password_recovery_staff_check.sql </dev/null)"
    printf '%s\n' "$password_recovery_staff_check_log"
    if ! grep -q 'PASSWORD_RECOVERY_STAFF_CHECK_SUITE_PASSED' <<<"$password_recovery_staff_check_log"; then
      echo "platform_password_recovery_staff_check.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Удаление аккаунта (280): доработки P3» (migration 315), after the migration. Matched by name.
  # The suite proves, through the real анкета path: the result of the Auth journal erasure is kept
  # (erased / not_erased, in the summary, the journal row and the Admin's detail; also with the
  # privilege taken away from the function owner), a soft-deleted login closes an automatic
  # request, a started request that stopped being simple reads as manual and is closed by the
  # manual path (a simple one is still refused), the queue says whether an applicant had an
  # анкета, the open count is the Admin's only, and the journal allowlist gets exactly five actions
  # and one object type. Insisting on the suite's marker (a psql exit code alone would pass a file
  # that stopped early).
  if [[ "$(basename "$migration")" == *_platform_account_deletion_p3.sql ]]; then
    account_deletion_p3_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_account_deletion_p3.sql </dev/null)"
    printf '%s\n' "$account_deletion_p3_log"
    if ! grep -q 'P315_ACCOUNT_DELETION_P3_SUITE_PASSED' <<<"$account_deletion_p3_log"; then
      echo "platform_account_deletion_p3.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Хвосты переноса отчёта продаж и склейки клиентов (migration 316, PLAN_CHANGES 21.10.2026).
  # Matched by name, not number. Run right after the migration, insisting on the suite's marker (a psql
  # exit code alone would pass a file that stopped early). The suite proves: the posture of everything
  # added or replaced; the erasure of the sales-report import receipts (service boundary, actor, strict
  # parameters, dry run, by client / lead / report row / a client merged away, the empty receipt left on
  # every key so a repeated import is refused, replay and conflict, the other organization and the
  # bystander untouched, the lock and its marker); the WhatsApp intake joining a student of a direct case
  # (and the old path for everything else) through the real projection chain; the journal showing a
  # client merge; and the call feed, the recordings list and the result for the calls of merged clients.
  if [[ "$(basename "$migration")" == *_platform_sales_import_tails.sql ]]; then
    sales_import_tails_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_import_tails.sql </dev/null)"
    printf '%s\n' "$sales_import_tails_log"
    if ! grep -q 'T316_SALES_IMPORT_TAILS_SUITE_PASSED' <<<"$sales_import_tails_log"; then
      echo "platform_sales_import_tails.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты» на Claude Managed Agents (migration 317, PLAN_CHANGES 22.10.2026). Matched by name, not
  # number. Right after the migration: a second apply refuses (a317_already_applied), then the suite,
  # insisting on its marker (a psql exit code alone would pass a file that stopped early). The suite proves:
  # the posture of the nine closed tables and the 50 functions; the seed (the contract catalog) and the
  # responsible member; the staff permission matrix, settings only for the system Admin, the version token,
  # replay and conflict, every validation, a journal row without texts; the runtime (sync record, token
  # stage / previous window / restore / clear, MCP auth, run reserve / update / get / open / scheduled
  # upsert / dispatch targets, the action log and its argument summary); the 24 tools one by one (the
  # schemas enforced by the database, masks, black list, cursors, organization separation, writes with
  # idempotency); send_message: drafts and the three-draft cap, staff decisions, the canonical WhatsApp
  # chain up to the work item, the exact claim and finish with a synthetic provider id, direct portal and
  # WhatsApp sending with Auto and with an authority code, every fuse in the database, the insert guard;
  # the file grants; the journal allowlist and the real journal reader.
  if [[ "$(basename "$migration")" == *_platform_ai_agents_managed.sql ]]; then
    t317_again_log="$(mktemp -t evo-t317-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t317_again_log" 2>&1; then
      echo "migration 317 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a317_already_applied" "$t317_again_log"; then
      echo "a second apply of migration 317 failed for the wrong reason" >&2
      sed -n '1,60p' "$t317_again_log" >&2
      exit 1
    fi
    rm -f "$t317_again_log"
    ai_agents_managed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_managed.sql </dev/null)"
    printf '%s\n' "$ai_agents_managed_log"
    if ! grep -q 'A317_AI_AGENTS_MANAGED_SUITE_PASSED' <<<"$ai_agents_managed_log"; then
      echo "platform_ai_agents_managed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты видят настоящее состояние WhatsApp» (migration 479, 27.12.2026). Matched by name, not number. A second
  # apply refuses (a479_already_applied), then the suite: receive_only under Wazzup, the WAHA session health otherwise.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_whatsapp_state_wazzup.sql ]]; then
    t479_again_log="$(mktemp -t evo-t479-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t479_again_log" 2>&1; then
      echo "migration 479 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a479_already_applied" "$t479_again_log"; then
      echo "a second apply of migration 479 failed for the wrong reason" >&2
      sed -n '1,60p' "$t479_again_log" >&2
      exit 1
    fi
    rm -f "$t479_again_log"
    agent_whatsapp_state_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_whatsapp_state.sql </dev/null)"
    printf '%s\n' "$agent_whatsapp_state_log"
    if ! grep -q 'A479_AI_AGENT_WHATSAPP_STATE_SUITE_PASSED' <<<"$agent_whatsapp_state_log"; then
      echo "platform_ai_agent_whatsapp_state.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Одобрить и отправить» (27.12.2026): одобрение черновика агента — обычная ручная отправка утвердившего. Matched by
  # name, not number. A second apply refuses (a481_already_applied), then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_draft_approve_send.sql ]]; then
    draft_send_again_log="$(mktemp -t evo-draft-send-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$draft_send_again_log" 2>&1; then
      echo "the approve-and-send migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a481_already_applied" "$draft_send_again_log"; then
      echo "a second apply of the approve-and-send migration failed for the wrong reason" >&2
      sed -n '1,60p' "$draft_send_again_log" >&2
      exit 1
    fi
    rm -f "$draft_send_again_log"
    draft_send_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_draft_approve_send.sql </dev/null)"
    printf '%s\n' "$draft_send_log"
    if ! grep -q 'A481_DRAFT_APPROVE_SEND_SUITE_PASSED' <<<"$draft_send_log"; then
      echo "platform_ai_agent_draft_approve_send.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: три мелкие правки по ревью #1290 (migration 318, PLAN_CHANGES 23.10.2026). Matched by name,
  # not number. Right after the migration: a second apply refuses (a318_already_applied), then the suite,
  # insisting on its marker. The suite proves: the posture of what 318 adds; a failed or pending re-sync does
  # not block an agent that has a Claude configuration (run_authorize and dispatch_targets) while a never-synced,
  # half-created, credential-less or adopted agent is still refused; send_message without an idempotency key
  # (derived per target, text and agent, the 10-minute window, one chat message under Auto, the replay of
  # needs_dispatch by draft state); the environment lease (known / claimed / busy, release by token, expiry,
  # organizations apart, the CHECK, the closed functions).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_followups.sql ]]; then
    t318_again_log="$(mktemp -t evo-t318-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t318_again_log" 2>&1; then
      echo "migration 318 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a318_already_applied" "$t318_again_log"; then
      echo "a second apply of migration 318 failed for the wrong reason" >&2
      sed -n '1,60p' "$t318_again_log" >&2
      exit 1
    fi
    rm -f "$t318_again_log"
    ai_agents_followups_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_followups.sql </dev/null)"
    printf '%s\n' "$ai_agents_followups_log"
    if ! grep -q 'A318_AI_AGENTS_FOLLOWUPS_SUITE_PASSED' <<<"$ai_agents_followups_log"; then
      echo "platform_ai_agents_followups.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Описание задачи по делу» (migration 480, 27.12.2026). Matched by name, not number. Right after the migration: a
  # second apply refuses (a480_already_applied), then the suite: the agent tool stores the description, the task panel
  # and the personal calendar return it, and a task without one looks exactly as before.
  if [[ "$(basename "$migration")" == *_platform_case_task_description.sql ]]; then
    t480_again_log="$(mktemp -t evo-t480-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t480_again_log" 2>&1; then
      echo "migration 480 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a480_already_applied" "$t480_again_log"; then
      echo "a second apply of migration 480 failed for the wrong reason" >&2
      sed -n '1,60p' "$t480_again_log" >&2
      exit 1
    fi
    rm -f "$t480_again_log"
    case_task_description_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_task_description.sql </dev/null)"
    printf '%s\n' "$case_task_description_log"
    if ! grep -q 'A480_CASE_TASK_DESCRIPTION_SUITE_PASSED' <<<"$case_task_description_log"; then
      echo "platform_case_task_description.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: два пункта аудита стека 24.10.2026 (migration 319, PLAN_CHANGES 24.10.2026). Matched by name,
  # not number. Right after the migration: a second apply refuses (a319_already_applied), then the suite,
  # insisting on its marker. The suite proves: the posture of what 319 adds and replaces (three closed helpers,
  # grants and the number of functions unchanged, the bodies carry the audit / the key / no audit in the log);
  # create_task, add_note and post_digest without a model key (the same call is one row and the first answer,
  # whitespace and case apart; every other part of the call, another agent, the 11th minute and the model's own
  # key are new or separate; a refused call is not cached; the lock on the key); the audit of the six sensitive
  # reads written by the read itself (object, actor, after_state as before; none for other or refused reads; a
  # failing journal insert fails the read with no data and no file link); the action log with its row and no audit.
  if [[ "$(basename "$migration")" == *_platform_ai_agents_hardening.sql ]]; then
    t319_again_log="$(mktemp -t evo-t319-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t319_again_log" 2>&1; then
      echo "migration 319 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a319_already_applied" "$t319_again_log"; then
      echo "a second apply of migration 319 failed for the wrong reason" >&2
      sed -n '1,60p' "$t319_again_log" >&2
      exit 1
    fi
    rm -f "$t319_again_log"
    ai_agents_hardening_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_hardening.sql </dev/null)"
    printf '%s\n' "$ai_agents_hardening_log"
    if ! grep -q 'A319_AI_AGENTS_HARDENING_SUITE_PASSED' <<<"$ai_agents_hardening_log"; then
      echo "platform_ai_agents_hardening.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Согласие студента на ИИ-помощников» (migration 320, PLAN_CHANGES 25.10.2026). Matched by name, not
  # number. Right after the migration: a second apply refuses (a320_already_applied), then the suite,
  # insisting on its marker. The suite proves: the posture (the closed table, the three definer RPCs for
  # authenticated only, the six closed helpers, the 24 tools and 3 MCP functions unchanged); the student
  # RPCs (only about oneself, the account deletion's identity incl. an applicant, one journal event per
  # change, idempotent and stale replays, conflicts, wrong input); the enforcement helper for every state
  # (not asked, declined, granted, older version; with and without a portal account; a suspended
  # membership; unknown and foreign cases; the chat helper by case, client and lead); the tools (case chat,
  # file link and WhatsApp chat refused with ai_consent_missing and no data, grant or read audit row; the
  # list withholds the preview; case metadata, client card and lead stay readable; an issued file link stops
  # working after a decline); the staff read; the account deletion (the account stays simple, the
  # automatic processing erases the row and its journal events, the Auth user delete cascades the row);
  # the journal allowlist and the ai.% field codes; and the Gemini / document recognition paths (section 8):
  # no P1 ticket and no redeemed read after a decline, the P3 memory not queued, read or stored, the P4
  # night autoresponder skipped on every stage and left out of the night summary, no recognition enqueue,
  # claim, source grant or upload, the legacy U9 proposals refused - with a chat that has no student and a
  # student without a portal account unchanged in each.
  if [[ "$(basename "$migration")" == *_platform_student_ai_consent.sql ]]; then
    t320_again_log="$(mktemp -t evo-t320-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t320_again_log" 2>&1; then
      echo "migration 320 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a320_already_applied" "$t320_again_log"; then
      echo "a second apply of migration 320 failed for the wrong reason" >&2
      sed -n '1,60p' "$t320_again_log" >&2
      exit 1
    fi
    rm -f "$t320_again_log"
    student_ai_consent_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_ai_consent.sql </dev/null)"
    printf '%s\n' "$student_ai_consent_log"
    if ! grep -q 'A320_STUDENT_AI_CONSENT_SUITE_PASSED' <<<"$student_ai_consent_log"; then
      echo "platform_student_ai_consent.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Проверка согласия по чату — только дела этого чата» (migration 478, 27.12.2026). Matched by name, not number. A second
  # apply refuses (a478_already_applied), then the suite: the same answers for every way a chat reaches a case, and the
  # consent read only for the cases of the chat.
  if [[ "$(basename "$migration")" == *_platform_ai_chat_consent_speed.sql ]]; then
    t478_again_log="$(mktemp -t evo-t478-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t478_again_log" 2>&1; then
      echo "migration 478 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a478_already_applied" "$t478_again_log"; then
      echo "a second apply of migration 478 failed for the wrong reason" >&2
      sed -n '1,60p' "$t478_again_log" >&2
      exit 1
    fi
    rm -f "$t478_again_log"
    chat_consent_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_chat_consent_speed.sql </dev/null)"
    printf '%s\n' "$chat_consent_speed_log"
    if ! grep -q 'A478_AI_CHAT_CONSENT_SPEED_SUITE_PASSED' <<<"$chat_consent_speed_log"; then
      echo "platform_ai_chat_consent_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Студент узнаёт о новом сообщении» (migration 330, PLAN_CHANGES 02.11.2026). Matched by name, not number. Right after the
  # migration: a second apply refuses (a330_already_applied), then the suite, insisting on its marker. The suite proves: one
  # notification per unread without the message text, the list and the real read command, nobody notified without a live
  # portal, and that the curator is still notified as before.
  if [[ "$(basename "$migration")" == *_platform_case_chat_student_notification.sql ]]; then
    t330_again_log="$(mktemp -t evo-t330-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t330_again_log" 2>&1; then
      echo "migration 330 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a330_already_applied" "$t330_again_log"; then
      echo "a second apply of migration 330 failed for the wrong reason" >&2
      sed -n '1,60p' "$t330_again_log" >&2
      exit 1
    fi
    rm -f "$t330_again_log"
    case_chat_student_notification_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat_student_notification.sql </dev/null)"
    printf '%s\n' "$case_chat_student_notification_log"
    if ! grep -q 'A330_CASE_CHAT_STUDENT_NOTIFICATION_SUITE_PASSED' <<<"$case_chat_student_notification_log"; then
      echo "platform_case_chat_student_notification.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Чтение чата снимает уведомление только своего дела» (migration 331, issue #1331). Matched by name, not number. Right after
  # the migration: a second apply refuses (a331_already_applied), then the suite, insisting on its marker. The suite proves: a
  # student with two portal cases clears nothing by reading (42501), the single remaining portal case clears only its own
  # notification with event and audit row, another student and Staff clear nothing, and the posture of the command is unchanged.
  if [[ "$(basename "$migration")" == *_platform_case_chat_read_scope.sql ]]; then
    t331_again_log="$(mktemp -t evo-t331-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t331_again_log" 2>&1; then
      echo "migration 331 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a331_already_applied" "$t331_again_log"; then
      echo "a second apply of migration 331 failed for the wrong reason" >&2
      sed -n '1,60p' "$t331_again_log" >&2
      exit 1
    fi
    rm -f "$t331_again_log"
    case_chat_read_scope_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat_read_scope.sql </dev/null)"
    printf '%s\n' "$case_chat_read_scope_log"
    if ! grep -q 'A331_CASE_CHAT_READ_SCOPE_SUITE_PASSED' <<<"$case_chat_read_scope_log"; then
      echo "platform_case_chat_read_scope.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Тревога о связи WhatsApp продаж» (migration 321, PLAN_CHANGES 26.10.2026). Matched by name, not number.
  # Additive migration: it replaces nothing, so there are no pre-image anchors to tamper with. Right after the
  # migration: a second apply refuses (a321_already_applied), then the suite, insisting on its marker. The suite
  # proves: the posture (two closed tables, four definer functions for service_role only, five closed helpers, every
  # other role and a missing service claim refused, argument errors 22023); the read (the last customer inbound is the
  # newest verified message.any with fromMe = false inside 30 days of the same organization); the run of observations;
  # the open (one task per active system admin who can receive tasks plus the optional sales head, event / receipt /
  # notification / system journal row, copy by kind and status, no phone number, one open alert per kind, no recipient
  # is an error that leaves nothing); and the resolve (open tasks done with event and journal row, human-closed tasks
  # untouched, the reason recorded, a second resolve finds nothing, the next case is a new alert, isolation).
  if [[ "$(basename "$migration")" == *_platform_whatsapp_health_alerts.sql ]]; then
    t321_again_log="$(mktemp -t evo-t321-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t321_again_log" 2>&1; then
      echo "migration 321 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a321_already_applied" "$t321_again_log"; then
      echo "a second apply of migration 321 failed for the wrong reason" >&2
      sed -n '1,60p' "$t321_again_log" >&2
      exit 1
    fi
    rm -f "$t321_again_log"
    whatsapp_health_alerts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_health_alerts.sql </dev/null)"
    printf '%s\n' "$whatsapp_health_alerts_log"
    if ! grep -q 'A321_WHATSAPP_HEALTH_ALERTS_SUITE_PASSED' <<<"$whatsapp_health_alerts_log"; then
      echo "platform_whatsapp_health_alerts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Студент без кабинета: честный сигнал» (migration 329, PLAN_CHANGES 02.11.2026). Matched by name, not number. Right after
  # the migration: a second apply refuses (a329_already_applied), then the suite, insisting on its marker. The suite proves
  # the flag in the staff chat page and in get_case, and that send_message refuses no_student_portal with nothing written.
  if [[ "$(basename "$migration")" == *_platform_student_without_portal_signals.sql ]]; then
    t329_again_log="$(mktemp -t evo-t329-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t329_again_log" 2>&1; then
      echo "migration 329 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a329_already_applied" "$t329_again_log"; then
      echo "a second apply of migration 329 failed for the wrong reason" >&2
      sed -n '1,60p' "$t329_again_log" >&2
      exit 1
    fi
    rm -f "$t329_again_log"
    student_without_portal_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_without_portal_signals.sql </dev/null)"
    printf '%s\n' "$student_without_portal_log"
    if ! grep -q 'A329_STUDENT_WITHOUT_PORTAL_SUITE_PASSED' <<<"$student_without_portal_log"; then
      echo "platform_student_without_portal_signals.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: расход агента за сутки по Бишкеку для дневного лимита на WhatsApp (migration 322, PLAN_CHANGES
  # 26.10.2026). Matched by name, not number. Right after the migration: a second apply refuses
  # (a322_already_applied), then the suite, insisting on its marker. The suite proves: the posture of the one new
  # runtime function (definer, empty search_path, service_role only, the family counts), the input rules, that the
  # day is the Bishkek calendar day (the 23:59:59.999 / 00:00:00 edges, dayStart), what is added up (every status and
  # trigger kind of the asked agent, no leak from another agent or organization), the open list (runs in work of any
  # age, the look-back before the start of the day, kind, order, cap of 50), that the read writes nothing, and the "limit reached" record through the existing reserve / update
  # path (one visible row per agent and day).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_daily_spend.sql ]]; then
    t322_again_log="$(mktemp -t evo-t322-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t322_again_log" 2>&1; then
      echo "migration 322 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a322_already_applied" "$t322_again_log"; then
      echo "a second apply of migration 322 failed for the wrong reason" >&2
      sed -n '1,60p' "$t322_again_log" >&2
      exit 1
    fi
    rm -f "$t322_again_log"
    ai_agents_daily_spend_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_daily_spend.sql </dev/null)"
    printf '%s\n' "$ai_agents_daily_spend_log"
    if ! grep -q 'A322_AI_AGENTS_DAILY_SPEND_SUITE_PASSED' <<<"$ai_agents_daily_spend_log"; then
      echo "platform_ai_agents_daily_spend.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: «мозг компании» - проверенные факты со сроком годности (migration 381, PLAN_CHANGES 28.11.2026). Matched by
  # name, not number. Right after the migration: a second apply refuses (a381_already_applied), then the suite, insisting on
  # its marker. The suite proves: the posture of the closed table, the three staff functions and the tool, the journal
  # allowlist; the idempotent seed from the agent instructions; who may read and who may write; create, versions
  # (the old row retired, the new one supersedes it), stale saves, replay by request id; retire and list with validity
  # marks; the tool giving only active, unexpired facts of the organization (the last valid day counts), `agent_disabled`
  # and invalid arguments; the journal rows without statement texts.
  if [[ "$(basename "$migration")" == *_platform_company_facts.sql ]]; then
    t381_again_log="$(mktemp -t evo-t381-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t381_again_log" 2>&1; then
      echo "migration 381 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a381_already_applied" "$t381_again_log"; then
      echo "a second apply of migration 381 failed for the wrong reason" >&2
      sed -n '1,60p' "$t381_again_log" >&2
      exit 1
    fi
    rm -f "$t381_again_log"
    company_facts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_facts.sql </dev/null)"
    printf '%s\n' "$company_facts_log"
    if ! grep -q 'A381_COMPANY_FACTS_SUITE_PASSED' <<<"$company_facts_log"; then
      echo "platform_company_facts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Вернуть документ без кабинета» (migration 328, PLAN_CHANGES 02.11.2026). Matched by name, not number. Right after the
  # migration: a second apply refuses (a328_already_applied), then the suite, insisting on its marker. The suite proves: a case
  # with no activated portal saves the decision and notifies nobody, the reason stays required, staff without the case are
  # refused, and a case with a portal behaves as before (publication off or a suspended student refuses, on notifies once).
  if [[ "$(basename "$migration")" == *_platform_document_review_without_portal.sql ]]; then
    t328_again_log="$(mktemp -t evo-t328-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t328_again_log" 2>&1; then
      echo "migration 328 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a328_already_applied" "$t328_again_log"; then
      echo "a second apply of migration 328 failed for the wrong reason" >&2
      sed -n '1,60p' "$t328_again_log" >&2
      exit 1
    fi
    rm -f "$t328_again_log"
    document_review_without_portal_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_review_without_portal.sql </dev/null)"
    printf '%s\n' "$document_review_without_portal_log"
    if ! grep -q 'A328_DOCUMENT_REVIEW_WITHOUT_PORTAL_SUITE_PASSED' <<<"$document_review_without_portal_log"; then
      echo "platform_document_review_without_portal.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Отчёты Looker Studio» (migration 323, PLAN_CHANGES 27.10.2026). Matched by name, not number. Additive migration:
  # it replaces nothing, so there are no pre-image anchors to tamper with. Right after the migration: a second apply
  # refuses (a323_already_applied), then the suite, insisting on its marker. The suite proves: the posture (one closed
  # table, two staff functions for authenticated only - the read STABLE, the save VOLATILE - and one closed helper); who
  # reads "marketing" (the Admin only) and "finance" (the Admin and finance.read.full over the WHOLE organization; the
  # same right with the scope own / direction / department / record, a revoked assignment, finance.read.summary, no
  # finance, no role, a Student and an inactive member are refused); the foreign / NULL organization and the unknown key;
  # the empty read (configured false, version 0, nothing written); the save (Admin only, version 0 -> 1, a second "first"
  # save and a stale version PT409, bad identifiers 22023, replay, 23505 for a reused request id, unchanged, remove,
  # separate keys and organizations); the journal action report.link.change; and the closed direct access.
  if [[ "$(basename "$migration")" == *_platform_report_links.sql ]]; then
    t323_again_log="$(mktemp -t evo-t323-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t323_again_log" 2>&1; then
      echo "migration 323 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a323_already_applied" "$t323_again_log"; then
      echo "a second apply of migration 323 failed for the wrong reason" >&2
      sed -n '1,60p' "$t323_again_log" >&2
      exit 1
    fi
    rm -f "$t323_again_log"
    report_links_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_report_links.sql </dev/null)"
    printf '%s\n' "$report_links_log"
    if ! grep -q 'A323_REPORT_LINKS_SUITE_PASSED' <<<"$report_links_log"; then
      echo "platform_report_links.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Долги студентов» (migration 332, вкладка «Финансы», решение владельца 06.11.2026). Matched by name, not number. Additive
  # migration: one read-only function, nothing replaced. Right after it: a second apply refuses (a332_already_applied), then the
  # suite, insisting on its marker. The suite proves: the function's posture (definer, STABLE, empty search_path, authenticated
  # only); who reads (the Admin and finance.read.full over the WHOLE organization; own scope, a sales report reader, a Student, no
  # role, a foreign or NULL organization, anon, service_role and no claims are refused); cost - paid = debt per case and currency
  # with refunds, only debt > 0, largest first, currencies never added, the curator by name, nothing from another organization,
  # totals per currency; that nothing is written; and the 500-row limit with the true case count.
  if [[ "$(basename "$migration")" == *_platform_student_debts.sql ]]; then
    t332_again_log="$(mktemp -t evo-t332-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t332_again_log" 2>&1; then
      echo "migration 332 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a332_already_applied" "$t332_again_log"; then
      echo "a second apply of migration 332 failed for the wrong reason" >&2
      sed -n '1,60p' "$t332_again_log" >&2
      exit 1
    fi
    rm -f "$t332_again_log"
    student_debts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_debts.sql </dev/null)"
    printf '%s\n' "$student_debts_log"
    if ! grep -q 'A332_STUDENT_DEBTS_SUITE_PASSED' <<<"$student_debts_log"; then
      echo "platform_student_debts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ раскладывает файлы из amoCRM по чек-листу» (migration 333, решение владельца 06.11.2026). Matched by name, not number.
  # Additive migration: two closed tables, four service functions, two staff functions, nothing replaced. Right after it: a
  # second apply refuses (a333_already_applied), then the suite, insisting on its marker. The suite proves: the posture; the dry-run
  # plan by the 320 consent rule (no portal / allowed take the AI path, declined / undecided the manual path, the strict flag);
  # the candidate set and its limits; consent re-checked at write time; idempotent record (a repeat never overwrites a result,
  # failures retried up to three times); the staff read hidden without consent; the curator decision stored apart from the
  # suggestion (accepted / corrected / chosen without a suggestion), replay and conflict; append-only guards; the shared budget.
  if [[ "$(basename "$migration")" == *_platform_document_classification.sql ]]; then
    t333_again_log="$(mktemp -t evo-t333-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t333_again_log" 2>&1; then
      echo "migration 333 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a333_already_applied" "$t333_again_log"; then
      echo "a second apply of migration 333 failed for the wrong reason" >&2
      sed -n '1,60p' "$t333_again_log" >&2
      exit 1
    fi
    rm -f "$t333_again_log"
    document_classification_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_classification.sql </dev/null)"
    printf '%s\n' "$document_classification_log"
    if ! grep -q 'A333_DOCUMENT_CLASSIFICATION_SUITE_PASSED' <<<"$document_classification_log"; then
      echo "platform_document_classification.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Анкета приглашённого студента видна в деле» (migration 334, решение владельца 03.11.2026). Matched by name, not number.
  # Anchored replace of one read: right after it a second apply refuses (a334_already_applied), then the suite, insisting on
  # its marker. The suite proves: the invite case (no public_application_id) returns the invited Student's анкета pending and
  # after approval into that case; the ordinary public_application_id path is unchanged; no анкета is NULL; a Student and an
  # unknown case are refused 42501; the posture (STABLE, SECURITY DEFINER, search_path '', authenticated only) is unchanged.
  if [[ "$(basename "$migration")" == *_platform_invited_case_application_read.sql ]]; then
    t334_again_log="$(mktemp -t evo-t334-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t334_again_log" 2>&1; then
      echo "migration 334 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a334_already_applied" "$t334_again_log"; then
      echo "a second apply of migration 334 failed for the wrong reason" >&2
      sed -n '1,60p' "$t334_again_log" >&2
      exit 1
    fi
    rm -f "$t334_again_log"
    invited_case_application_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_invited_case_application_read.sql </dev/null)"
    printf '%s\n' "$invited_case_application_log"
    if ! grep -q 'A334_INVITED_CASE_APPLICATION_READ_SUITE_PASSED' <<<"$invited_case_application_log"; then
      echo "platform_invited_case_application_read.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Куратор страны подставляется в продаже сам» (migration 335, решение владельца 06.11.2026). Matched by name, not number.
  # Additive: a closed table, three functions, the journal action country.curator.change (rename-and-union). Right after it:
  # a second apply refuses (a335_already_applied), then the suite, insisting on its marker. The suite proves: why the setting is
  # explicit (a curator scoped to one direction is not in the 174 list); read and save by the system Admin only (replay, request
  # conflict, stale version, unchanged input, curators that may not be chosen); the sales form read keeps 174 and adds the
  # country curator and the анкета country of a lead; the posture.
  if [[ "$(basename "$migration")" == *_platform_sales_intake_country_curator.sql ]]; then
    t335_again_log="$(mktemp -t evo-t335-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t335_again_log" 2>&1; then
      echo "migration 335 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a335_already_applied" "$t335_again_log"; then
      echo "a second apply of migration 335 failed for the wrong reason" >&2
      sed -n '1,60p' "$t335_again_log" >&2
      exit 1
    fi
    rm -f "$t335_again_log"
    country_curator_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_sales_intake_country_curator.sql </dev/null)"
    printf '%s\n' "$country_curator_log"
    if ! grep -q 'A335_SALES_INTAKE_COUNTRY_CURATOR_SUITE_PASSED' <<<"$country_curator_log"; then
      echo "platform_sales_intake_country_curator.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агент видит анкету студента» (migration 336, решение владельца 03.11.2026). Matched by name, not number. Fragment-anchored
  # replace of get_case plus its schema row: right after it a second apply refuses (a336_already_applied), then the suite,
  # insisting on its marker. The suite proves: the section «questionnaire» for the ordinary approval, an invite and an approval into
  # the case; no phone and no service fields; null without an анкета; default sections unchanged; unknown sections still 22023;
  # every read audited.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_case_questionnaire.sql ]]; then
    t336_again_log="$(mktemp -t evo-t336-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t336_again_log" 2>&1; then
      echo "migration 336 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a336_already_applied" "$t336_again_log"; then
      echo "a second apply of migration 336 failed for the wrong reason" >&2
      sed -n '1,60p' "$t336_again_log" >&2
      exit 1
    fi
    rm -f "$t336_again_log"
    agent_questionnaire_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_ai_agent_case_questionnaire.sql </dev/null)"
    printf '%s
' "$agent_questionnaire_log"
    if ! grep -q 'A336_AI_AGENT_CASE_QUESTIONNAIRE_SUITE_PASSED' <<<"$agent_questionnaire_log"; then
      echo "platform_ai_agent_case_questionnaire.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Досье лида и дела одним вызовом для ИИ-агентов» (migration 382, план «ИИ-агенты: мозг компании», 28.11.2026). Matched by name,
  # not number. Only additions (two tools, their schema rows, closed helpers): right after it a second apply refuses
  # (a382_already_applied), then the suite, insisting on its marker. The suite proves: stage in words with the key only in `keys`;
  # the channel apart from source_key; three stages of a case apart with the mismatch flag; money in three blocks, the archived
  # tranche never summed, currencies apart; intake identity; no file data; consent declined = no chat text; foreign organization
  # not_found; every read audited; the size ceiling on a huge lead and a huge case.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_dossiers.sql ]]; then
    t382_again_log="$(mktemp -t evo-t382-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t382_again_log" 2>&1; then
      echo "migration 382 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a382_already_applied" "$t382_again_log"; then
      echo "a second apply of migration 382 failed for the wrong reason" >&2
      sed -n '1,60p' "$t382_again_log" >&2
      exit 1
    fi
    rm -f "$t382_again_log"
    agent_dossiers_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_ai_agent_dossiers.sql </dev/null)"
    printf '%s\n' "$agent_dossiers_log"
    if ! grep -q 'A382_AI_AGENT_DOSSIERS_SUITE_PASSED' <<<"$agent_dossiers_log"; then
      echo "platform_ai_agent_dossiers.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Предложение агента, которое принимает человек» (migration 383, план «ИИ-агенты: мозг компании», 28.11.2026). Matched by name,
  # not number. Only additions (a closed table, the tool propose_next_step, three staff RPCs): right after it a second apply refuses
  # (a383_already_applied), then the suite, insisting on its marker. The suite proves: propose = pending, a repeat returns the first
  # answer, a new proposal expires the old one; closed case, foreign organization, disabled agent and forbidden wording are refused;
  # «Принять» writes the step through set_case_next_action_v1 with the staff version (stale = conflict, suggestion stays pending),
  # «Не то» dismisses, rights and organizations are enforced; the handoff note is the latest «Передача дела»; the table is closed.
  if [[ "$(basename "$migration")" == *_platform_agent_suggestions.sql ]]; then
    t383_again_log="$(mktemp -t evo-t383-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t383_again_log" 2>&1; then
      echo "migration 383 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a383_already_applied" "$t383_again_log"; then
      echo "a second apply of migration 383 failed for the wrong reason" >&2
      sed -n '1,60p' "$t383_again_log" >&2
      exit 1
    fi
    rm -f "$t383_again_log"
    agent_suggestions_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_agent_suggestions.sql </dev/null)"
    printf '%s\n' "$agent_suggestions_log"
    if ! grep -q 'A383_AGENT_SUGGESTIONS_SUITE_PASSED' <<<"$agent_suggestions_log"; then
      echo "platform_agent_suggestions.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «При одобрении анкеты в дело копируется вся анкета» (migration 337, решение владельца 03.11.2026). Matched by name, not number.
  # Fragment-anchored replace in both approval branches: right after it a second apply refuses (a337_already_applied), then the
  # suite, insisting on its marker. The suite proves, by a real submit and approval: countries, study fields, levels, English and
  # the season land in the card fields for review; «Пока не решил» gives no country; the route of the case stays NULL.
  if [[ "$(basename "$migration")" == *_platform_application_approval_full_copy.sql ]]; then
    t337_again_log="$(mktemp -t evo-t337-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t337_again_log" 2>&1; then
      echo "migration 337 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a337_already_applied" "$t337_again_log"; then
      echo "a second apply of migration 337 failed for the wrong reason" >&2
      sed -n '1,60p' "$t337_again_log" >&2
      exit 1
    fi
    rm -f "$t337_again_log"
    approval_full_copy_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_application_approval_full_copy.sql </dev/null)"
    printf '%s
' "$approval_full_copy_log"
    if ! grep -q 'A337_APPLICATION_APPROVAL_FULL_COPY_SUITE_PASSED' <<<"$approval_full_copy_log"; then
      echo "platform_application_approval_full_copy.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Список документов по умолчанию» (migration 338, решение 06.11.2026). Matched by name, not number. New functions and a
  # deferred trigger on student_cases: right after it a second apply refuses (a338_already_applied), then the suite, insisting on
  # its marker. The suite proves: China gets its 10 items and Malaysia its 4 in order once the student has a portal (country from
  # the case or the анкета); nothing for a case that had an item, no portal, a closed case or another country; no repeats; the
  # student sees the items in the portal; the functions are closed to every role.
  if [[ "$(basename "$migration")" == *_platform_default_document_checklist.sql ]]; then
    t338_again_log="$(mktemp -t evo-t338-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t338_again_log" 2>&1; then
      echo "migration 338 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a338_already_applied" "$t338_again_log"; then
      echo "a second apply of migration 338 failed for the wrong reason" >&2
      sed -n '1,60p' "$t338_again_log" >&2
      exit 1
    fi
    rm -f "$t338_again_log"
    default_document_checklist_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_default_document_checklist.sql </dev/null)"
    printf '%s\n' "$default_document_checklist_log"
    if ! grep -q 'A338_DEFAULT_DOCUMENT_CHECKLIST_SUITE_PASSED' <<<"$default_document_checklist_log"; then
      echo "platform_default_document_checklist.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Продажа ученику, который сам заполнил анкету» (migration 339, 07.11.2026). Matched by name, not number. Three function
  # bodies and a one-time fill: right after it a second apply refuses (a339_already_applied), then the suite, insisting on
  # its marker. The suite proves: the approval writes the case's client; the sale form finds a lead without an owner; a
  # seller who may not assign owners is refused as before; the sale into the approved cabinet goes through and makes the
  # seller the lead's owner through the workflow command; the replay changes nothing; an owner is kept; the fill restores
  # the client once.
  if [[ "$(basename "$migration")" == *_platform_cabinet_case_sale.sql ]]; then
    t339_again_log="$(mktemp -t evo-t339-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t339_again_log" 2>&1; then
      echo "migration 339 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a339_already_applied" "$t339_again_log"; then
      echo "a second apply of migration 339 failed for the wrong reason" >&2
      sed -n '1,60p' "$t339_again_log" >&2
      exit 1
    fi
    rm -f "$t339_again_log"
    cabinet_case_sale_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_cabinet_case_sale.sql </dev/null)"
    printf '%s\n' "$cabinet_case_sale_log"
    if ! grep -q 'A339_CABINET_CASE_SALE_SUITE_PASSED' <<<"$cabinet_case_sale_log"; then
      echo "platform_cabinet_case_sale.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Вход студента по логину» (migration 340, решение 07.11.2026). Matched by name, not number. A closed login table and
  # three functions: right after it a second apply refuses (a340_already_applied), then the suite, insisting on its marker.
  # The suite proves: logins base, base2, ... and a kept login; the email is found only by the service, in any case, never
  # for a deleted or banned user; a user reads only the own login; browser roles can neither claim nor resolve.
  if [[ "$(basename "$migration")" == *_platform_student_logins.sql ]]; then
    t340_again_log="$(mktemp -t evo-t340-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t340_again_log" 2>&1; then
      echo "migration 340 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a340_already_applied" "$t340_again_log"; then
      echo "a second apply of migration 340 failed for the wrong reason" >&2
      sed -n '1,60p' "$t340_again_log" >&2
      exit 1
    fi
    rm -f "$t340_again_log"
    student_logins_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_student_logins.sql </dev/null)"
    printf '%s
' "$student_logins_log"
    if ! grep -q 'A340_STUDENT_LOGINS_SUITE_PASSED' <<<"$student_logins_log"; then
      echo "platform_student_logins.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Регистрация по ссылке» (migration 341, решение 07.11.2026). Matched by name, not number. A closed link table, three
  # functions and one fragment of the анкета submit: right after it a second apply refuses (a341_already_applied), then the
  # suite, insisting on its marker. The suite proves: staff makes a 7-day link that keeps only its hash; the server checks
  # and uses it once; the анкета of that account belongs to the link's lead and its approval opens the case there; a
  # person with a case gets no new link; browser roles can neither check nor use a link.
  if [[ "$(basename "$migration")" == *_platform_student_registration_links.sql ]]; then
    t341_again_log="$(mktemp -t evo-t341-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t341_again_log" 2>&1; then
      echo "migration 341 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a341_already_applied" "$t341_again_log"; then
      echo "a second apply of migration 341 failed for the wrong reason" >&2
      sed -n '1,60p' "$t341_again_log" >&2
      exit 1
    fi
    rm -f "$t341_again_log"
    registration_links_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_student_registration_links.sql </dev/null)"
    printf '%s
' "$registration_links_log"
    if ! grep -q 'A341_STUDENT_REGISTRATION_LINKS_SUITE_PASSED' <<<"$registration_links_log"; then
      echo "platform_student_registration_links.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Кабинеты студентов от администратора» (migration 342, решение 07.11.2026). Matched by name, not number. The migration
  # adds the closed provisioning table, three functions and the audit allowlist entry: right after it a second apply
  # refuses (a342_already_applied), then the suite, insisting on its marker. The suite proves: only an admin gets a
  # permission, a replay returns the same row and another admin cannot reuse it; only the server completes it within an
  # hour, claiming the name.surname login and writing one journal row; a failed permission cannot be completed; browser
  # roles can neither complete nor fail one.
  if [[ "$(basename "$migration")" == *_platform_student_accounts.sql ]]; then
    t342_again_log="$(mktemp -t evo-t342-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t342_again_log" 2>&1; then
      echo "migration 342 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a342_already_applied" "$t342_again_log"; then
      echo "a second apply of migration 342 failed for the wrong reason" >&2
      sed -n '1,60p' "$t342_again_log" >&2
      exit 1
    fi
    rm -f "$t342_again_log"
    student_accounts_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_student_accounts.sql </dev/null)"
    printf '%s
' "$student_accounts_log"
    if ! grep -q 'A342_STUDENT_ACCOUNTS_SUITE_PASSED' <<<"$student_accounts_log"; then
      echo "platform_student_accounts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Кабинет студенту, у которого уже есть дело» (migration 343, решение 07.11.2026). Matched by name, not number. The
  # migration adds the closed provisioning table, four functions and a second branch of the 215 case trigger: right after
  # it a second apply refuses (a343_already_applied), then the suite, insisting on its marker. The suite proves: only a
  # System Admin gets a permission, for an open case without a student or an invite; the server binds the case through a
  # Student membership and both scopes, opens the portal and the new student sees exactly that case; failed, expired and
  # changed-admin permissions stop; the trigger passes only a row marked in the same transaction and keeps its old branches.
  if [[ "$(basename "$migration")" == *_platform_student_case_accounts.sql ]]; then
    t343_again_log="$(mktemp -t evo-t343-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t343_again_log" 2>&1; then
      echo "migration 343 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a343_already_applied" "$t343_again_log"; then
      echo "a second apply of migration 343 failed for the wrong reason" >&2
      sed -n '1,60p' "$t343_again_log" >&2
      exit 1
    fi
    rm -f "$t343_again_log"
    student_case_accounts_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_student_case_accounts.sql </dev/null)"
    printf '%s
' "$student_case_accounts_log"
    if ! grep -q 'A343_STUDENT_CASE_ACCOUNTS_SUITE_PASSED' <<<"$student_case_accounts_log"; then
      echo "platform_student_case_accounts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Сброс пароля студента администратором» (migration 344, решение 07.11.2026). Matched by name, not number. The
  # migration adds the closed reset table and three functions and teaches the cabinet read the student's login: right
  # after it a second apply refuses (a344_already_applied), then the suite, insisting on its marker. The suite proves: only
  # a System Admin gets a permission, only for a case bound to a live Student; only the server completes it, once, within
  # ten minutes and while the admin keeps the same access, with one journal row and no password kept anywhere.
  if [[ "$(basename "$migration")" == *_platform_student_password_resets.sql ]]; then
    t344_again_log="$(mktemp -t evo-t344-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t344_again_log" 2>&1; then
      echo "migration 344 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a344_already_applied" "$t344_again_log"; then
      echo "a second apply of migration 344 failed for the wrong reason" >&2
      sed -n '1,60p' "$t344_again_log" >&2
      exit 1
    fi
    rm -f "$t344_again_log"
    student_password_resets_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_student_password_resets.sql </dev/null)"
    printf '%s
' "$student_password_resets_log"
    if ! grep -q 'A344_STUDENT_PASSWORD_RESETS_SUITE_PASSED' <<<"$student_password_resets_log"; then
      echo "platform_student_password_resets.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Согласия при регистрации» (migration 345, решение 07.11.2026). Matched by name, not number. The migration patches two
  # function bodies by checked fragments: right after it a second apply refuses (a345_already_applied), then the suite,
  # insisting on its marker. The suite proves: the анкета accepts the new consent version (with the Privacy Policy) and the
  # old one, refuses any other, and the approval records the version the student actually accepted.
  if [[ "$(basename "$migration")" == *_platform_registration_consents.sql ]]; then
    t345_again_log="$(mktemp -t evo-t345-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t345_again_log" 2>&1; then
      echo "migration 345 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a345_already_applied" "$t345_again_log"; then
      echo "a second apply of migration 345 failed for the wrong reason" >&2
      sed -n '1,60p' "$t345_again_log" >&2
      exit 1
    fi
    rm -f "$t345_again_log"
    registration_consents_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_registration_consents.sql </dev/null)"
    printf '%s
' "$registration_consents_log"
    if ! grep -q 'A345_REGISTRATION_CONSENTS_SUITE_PASSED' <<<"$registration_consents_log"; then
      echo "platform_registration_consents.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Удаление аккаунта знает таблицы входа по логину» (migration 346, 07.11.2026). Matched by name, not number. The
  # migration adds the login, cabinet and password-reset tables to the own list of the deletion closure: right after it a
  # second apply refuses (a346_already_applied), then the suite, insisting on its marker. The suite proves: a cabinet the
  # Admin made without a case is a simple account again, its login and creation record go with it, links stay outside.
  if [[ "$(basename "$migration")" == *_platform_account_deletion_login_tables.sql ]]; then
    t346_again_log="$(mktemp -t evo-t346-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t346_again_log" 2>&1; then
      echo "migration 346 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a346_already_applied" "$t346_again_log"; then
      echo "a second apply of migration 346 failed for the wrong reason" >&2
      sed -n '1,60p' "$t346_again_log" >&2
      exit 1
    fi
    rm -f "$t346_again_log"
    deletion_login_tables_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_account_deletion_login_tables.sql </dev/null)"
    printf '%s
' "$deletion_login_tables_log"
    if ! grep -q 'A346_ACCOUNT_DELETION_LOGIN_TABLES_SUITE_PASSED' <<<"$deletion_login_tables_log"; then
      echo "platform_account_deletion_login_tables.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Две мелочи с боевого» (migration 347, 07.11.2026). Matched by name, not number. The migration names the task after
  # a handoff in Russian and shows the login of an Admin-made cabinet in the deletion queue instead of its service
  # address: right after it a second apply refuses (a347_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_wording_fixes.sql ]]; then
    t347_again_log="$(mktemp -t evo-t347-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t347_again_log" 2>&1; then
      echo "migration 347 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a347_already_applied" "$t347_again_log"; then
      echo "a second apply of migration 347 failed for the wrong reason" >&2
      sed -n '1,60p' "$t347_again_log" >&2
      exit 1
    fi
    rm -f "$t347_again_log"
    wording_fixes_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_wording_fixes.sql </dev/null)"
    printf '%s
' "$wording_fixes_log"
    if ! grep -q 'A347_WORDING_FIXES_SUITE_PASSED' <<<"$wording_fixes_log"; then
      echo "platform_wording_fixes.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Виды документов дела: Договор, Чек об оплате, Не нужное, Другое» (migration 348, решение владельца 08.11.2026). Matched by name,
  # not number. 348 widens the curator decision list and adds the finance source; 349 (matched below) adds the pending receipts and the
  # suite runs right after 349. A second apply of 348 refuses (a348_already_applied).
  if [[ "$(basename "$migration")" == *_platform_document_finance_kinds.sql ]]; then
    t348_again_log="$(mktemp -t evo-t348-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t348_again_log" 2>&1; then
      echo "migration 348 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a348_already_applied" "$t348_again_log"; then
      echo "a second apply of migration 348 failed for the wrong reason" >&2
      sed -n '1,60p' "$t348_again_log" >&2
      exit 1
    fi
    rm -f "$t348_again_log"
  fi
  # «Чек об оплате из разбора документов ждёт оплату» (migration 349). Matched by name. A second apply refuses (a349_already_applied), then the
  # suite of 348-349, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_pending_receipts.sql ]]; then
    t349_again_log="$(mktemp -t evo-t349-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t349_again_log" 2>&1; then
      echo "migration 349 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a349_already_applied" "$t349_again_log"; then
      echo "a second apply of migration 349 failed for the wrong reason" >&2
      sed -n '1,60p' "$t349_again_log" >&2
      exit 1
    fi
    rm -f "$t349_again_log"
    document_finance_kinds_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_document_finance_kinds.sql </dev/null)"
    printf '%s
' "$document_finance_kinds_log"
    if ! grep -q 'A348_DOCUMENT_FINANCE_KINDS_SUITE_PASSED' <<<"$document_finance_kinds_log"; then
      echo "platform_document_finance_kinds.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Предел программ в карточке вуза 30 -> 300» (migration 350, 08.11.2026). Matched by name, not number. The migration
  # replaces one fragment of `valid_university_content`: right after it a second apply refuses (a350_already_applied),
  # then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_programme_limit.sql ]]; then
    t350_again_log="$(mktemp -t evo-t350-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t350_again_log" 2>&1; then
      echo "migration 350 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a350_already_applied" "$t350_again_log"; then
      echo "a second apply of migration 350 failed for the wrong reason" >&2
      sed -n '1,60p' "$t350_again_log" >&2
      exit 1
    fi
    rm -f "$t350_again_log"
    programme_limit_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_university_programme_limit.sql </dev/null)"
    printf '%s
' "$programme_limit_log"
    if ! grep -q 'A350_UNIVERSITY_PROGRAMME_LIMIT_SUITE_PASSED' <<<"$programme_limit_log"; then
      echo "platform_university_programme_limit.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключи фото новых карточек Малайзии» (migration 353, 08.11.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content`: right after it a second apply refuses (a353_already_applied), then
  # the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys.sql ]]; then
    t353_again_log="$(mktemp -t evo-t353-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t353_again_log" 2>&1; then
      echo "migration 353 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a353_already_applied" "$t353_again_log"; then
      echo "a second apply of migration 353 failed for the wrong reason" >&2
      sed -n '1,60p' "$t353_again_log" >&2
      exit 1
    fi
    rm -f "$t353_again_log"
    photo_keys_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys.sql </dev/null)"
    printf '%s\n' "$photo_keys_log"
    if ! grep -q 'A353_UNIVERSITY_PHOTO_KEYS_SUITE_PASSED' <<<"$photo_keys_log"; then
      echo "platform_university_photo_keys.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключи фото новых карточек Китая» (migration 365, 20.11.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content` by the C8 keys: right after it a second apply refuses
  # (a365_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_china.sql ]]; then
    t365_again_log="$(mktemp -t evo-t365-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t365_again_log" 2>&1; then
      echo "migration 365 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a365_already_applied" "$t365_again_log"; then
      echo "a second apply of migration 365 failed for the wrong reason" >&2
      sed -n '1,60p' "$t365_again_log" >&2
      exit 1
    fi
    rm -f "$t365_again_log"
    photo_keys_china_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_china.sql </dev/null)"
    printf '%s\n' "$photo_keys_china_log"
    if ! grep -q 'A365_UNIVERSITY_PHOTO_KEYS_CHINA_SUITE_PASSED' <<<"$photo_keys_china_log"; then
      echo "platform_university_photo_keys_china.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Имена скачиваемых файлов» (migration 366, 21.11.2026). Matched by name, not number. Four new read functions give the data for
  # «<Тип документа> — <Фамилия>.<расширение>»: right after the migration a second apply refuses (a366_already_applied), then the
  # suite, insisting on its marker: the owner of a live grant / the authorized actor gets the fields, everyone else is refused.
  if [[ "$(basename "$migration")" == *_platform_download_file_names.sql ]]; then
    t366_again_log="$(mktemp -t evo-t366-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t366_again_log" 2>&1; then
      echo "migration 366 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a366_already_applied" "$t366_again_log"; then
      echo "a second apply of migration 366 failed for the wrong reason" >&2
      sed -n '1,60p' "$t366_again_log" >&2
      exit 1
    fi
    rm -f "$t366_again_log"
    download_file_names_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_download_file_names.sql </dev/null)"
    printf '%s\n' "$download_file_names_log"
    if ! grep -q 'A366_DOWNLOAD_FILE_NAMES_SUITE_PASSED' <<<"$download_file_names_log"; then
      echo "platform_download_file_names.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скорость Сегодня и Финансов» (migration 367, 21.11.2026). Matched by name, not number. The migration adds the batch read
  # `staff_task_lead_refs_v1` and replaces the per-row lead.read check of `staff_sales_handoff_facts` by the 310 set: right after
  # it a second apply refuses (a367_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_today_finance_speed.sql ]]; then
    t367_again_log="$(mktemp -t evo-t367-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t367_again_log" 2>&1; then
      echo "migration 367 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a367_already_applied" "$t367_again_log"; then
      echo "a second apply of migration 367 failed for the wrong reason" >&2
      sed -n '1,60p' "$t367_again_log" >&2
      exit 1
    fi
    rm -f "$t367_again_log"
    today_finance_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_today_finance_speed.sql </dev/null)"
    printf '%s\n' "$today_finance_speed_log"
    if ! grep -q 'A367_TODAY_FINANCE_SPEED_SUITE_PASSED' <<<"$today_finance_speed_log"; then
      echo "platform_today_finance_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Окно дат в сборщике личного календаря» (migration 369, 21.11.2026). Matched by name, not number. The migration moves the
  # mode and date window of `staff_personal_calendar_page_v1` into the rows builder, before the per-row permission checks:
  # right after it a second apply refuses (a369_already_applied), then the suite compares every page with a reference copy
  # of the pre-369 logic, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_personal_calendar_window.sql ]]; then
    t369_again_log="$(mktemp -t evo-t369-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t369_again_log" 2>&1; then
      echo "migration 369 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a369_already_applied" "$t369_again_log"; then
      echo "a second apply of migration 369 failed for the wrong reason" >&2
      sed -n '1,60p' "$t369_again_log" >&2
      exit 1
    fi
    rm -f "$t369_again_log"
    personal_calendar_window_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_personal_calendar_window.sql </dev/null)"
    printf '%s\n' "$personal_calendar_window_log"
    if ! grep -q 'A369_PERSONAL_CALENDAR_WINDOW_SUITE_PASSED' <<<"$personal_calendar_window_log"; then
      echo "platform_personal_calendar_window.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Чтение справочника городов для просмотра в CRM» (migration 354, 08.11.2026). Matched by name, not number. The migration
  # adds the read-only `staff_catalog_geography_read_v1` (published cities and links, catalog.read): right after it a second
  # apply refuses (a354_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_staff_catalog_geography_read.sql ]]; then
    t354_again_log="$(mktemp -t evo-t354-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t354_again_log" 2>&1; then
      echo "migration 354 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a354_already_applied" "$t354_again_log"; then
      echo "a second apply of migration 354 failed for the wrong reason" >&2
      sed -n '1,60p' "$t354_again_log" >&2
      exit 1
    fi
    rm -f "$t354_again_log"
    geography_read_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_staff_catalog_geography_read.sql </dev/null)"
    printf '%s\n' "$geography_read_log"
    if ! grep -q 'A354_STAFF_CATALOG_GEOGRAPHY_READ_SUITE_PASSED' <<<"$geography_read_log"; then
      echo "platform_staff_catalog_geography_read.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Источник android у согласия на ИИ-помощников» (migration 355, 09.11.2026). Matched by name, not number. The migration
  # widens the source list of the consent table's CHECK and of `portal_ai_consent_set_v1`: right after it a second apply
  # refuses (a355_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_ai_consent_android_source.sql ]]; then
    t355_again_log="$(mktemp -t evo-t355-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t355_again_log" 2>&1; then
      echo "migration 355 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a355_already_applied" "$t355_again_log"; then
      echo "a second apply of migration 355 failed for the wrong reason" >&2
      sed -n '1,60p' "$t355_again_log" >&2
      exit 1
    fi
    rm -f "$t355_again_log"
    ai_consent_android_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_consent_android_source.sql </dev/null)"
    printf '%s\n' "$ai_consent_android_log"
    if ! grep -q 'A355_AI_CONSENT_ANDROID_SOURCE_SUITE_PASSED' <<<"$ai_consent_android_log"; then
      echo "platform_ai_consent_android_source.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Экран согласий при первом входе» (migration 356, 09.11.2026). Matched by name, not number. The migration adds the
  # privacy-policy acceptance table and the two student RPCs: right after it a second apply refuses (a356_already_applied),
  # then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_student_consent_gate.sql ]]; then
    t356_again_log="$(mktemp -t evo-t356-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t356_again_log" 2>&1; then
      echo "migration 356 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a356_already_applied" "$t356_again_log"; then
      echo "a second apply of migration 356 failed for the wrong reason" >&2
      sed -n '1,60p' "$t356_again_log" >&2
      exit 1
    fi
    rm -f "$t356_again_log"
    consent_gate_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_consent_gate.sql </dev/null)"
    printf '%s\n' "$consent_gate_log"
    if ! grep -q 'A356_STUDENT_CONSENT_GATE_SUITE_PASSED' <<<"$consent_gate_log"; then
      echo "platform_student_consent_gate.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Чеки от студента и реквизиты для оплаты» (migration 358, 10.11.2026). Matched by name, not number. The migration adds the Student
  # receipt table, the payment-details versions and their RPCs: right after it a second apply refuses (a358_already_applied), then the
  # suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_student_payment_receipts.sql ]]; then
    t358_again_log="$(mktemp -t evo-t358-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t358_again_log" 2>&1; then
      echo "migration 358 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a358_already_applied" "$t358_again_log"; then
      echo "a second apply of migration 358 failed for the wrong reason" >&2
      sed -n '1,60p' "$t358_again_log" >&2
      exit 1
    fi
    rm -f "$t358_again_log"
    student_receipts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_payment_receipts.sql </dev/null)"
    printf '%s\n' "$student_receipts_log"
    if ! grep -q 'A358_STUDENT_PAYMENT_RECEIPTS_SUITE_PASSED' <<<"$student_receipts_log"; then
      echo "platform_student_payment_receipts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Чек студента к уже принятой оплате» (migration 360, 14.11.2026). Matched by name, not number. The migration adds the Student's
  # proof door (target check + server record), the proof notification helper, the `receipt_proof` mark on the staff notifications page and
  # the `finance.receipt.attach` journal action: right after it a second apply refuses (a360_already_applied), then the suite,
  # insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_student_payment_proof.sql ]]; then
    t360_again_log="$(mktemp -t evo-t360-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t360_again_log" 2>&1; then
      echo "migration 360 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a360_already_applied" "$t360_again_log"; then
      echo "a second apply of migration 360 failed for the wrong reason" >&2
      sed -n '1,60p' "$t360_again_log" >&2
      exit 1
    fi
    rm -f "$t360_again_log"
    student_proof_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_payment_proof.sql </dev/null)"
    printf '%s\n' "$student_proof_log"
    if ! grep -q 'A360_STUDENT_PAYMENT_PROOF_SUITE_PASSED' <<<"$student_proof_log"; then
      echo "platform_student_payment_proof.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скорость кабинета и CRM» (migration 351, 08.11.2026). Matched by name, not number. The migration rewrites the access
  # chain from LANGUAGE sql to plpgsql (and two hot callers): right after it a second apply refuses (a351_already_applied),
  # then the suite, insisting on its marker, proves no access decision moved.
  if [[ "$(basename "$migration")" == *_platform_portal_speed.sql ]]; then
    t351_again_log="$(mktemp -t evo-t351-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t351_again_log" 2>&1; then
      echo "migration 351 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a351_already_applied" "$t351_again_log"; then
      echo "a second apply of migration 351 failed for the wrong reason" >&2
      sed -n '1,60p' "$t351_again_log" >&2
      exit 1
    fi
    rm -f "$t351_again_log"
    portal_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_portal_speed.sql </dev/null)"
    printf '%s\n' "$portal_speed_log"
    if ! grep -q 'A351_PORTAL_SPEED_SUITE_PASSED' <<<"$portal_speed_log"; then
      echo "platform_portal_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скорость раздела Университеты в CRM» (migration 364, 20.11.2026). Matched by name, not number. The migration adds the
  # light staff catalogue read and the narrow card geography, and rebuilds staff_catalog_geography_v1 without a function per
  # row: right after it a second apply refuses (a364_already_applied), then the suite, insisting on its marker, proves that
  # no access decision moved and that every answer equals the old one.
  if [[ "$(basename "$migration")" == *_platform_university_catalog_speed.sql ]]; then
    t364_again_log="$(mktemp -t evo-t364-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t364_again_log" 2>&1; then
      echo "migration 364 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a364_already_applied" "$t364_again_log"; then
      echo "a second apply of migration 364 failed for the wrong reason" >&2
      sed -n '1,60p' "$t364_again_log" >&2
      exit 1
    fi
    rm -f "$t364_again_log"
    catalog_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_catalog_speed.sql </dev/null)"
    printf '%s\n' "$catalog_speed_log"
    if ! grep -q 'A364_UNIVERSITY_CATALOG_SPEED_SUITE_PASSED' <<<"$catalog_speed_log"; then
      echo "platform_university_catalog_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скорость «Студентов»: числа вкладок» (migration 370, 21.11.2026). Matched by name, not number. The migration moves the
  # counts of the «Студенты» queue from a row-by-row read check to the readable-case set: right after it a second apply
  # refuses (a370_already_applied), then the suite, insisting on its marker, proves that for several actors (admin, own-scope
  # curators, an organization-scope manager, a member without case read, another organization) and every view and filter the
  # answer equals the pre-370 definition kept in the suite.
  if [[ "$(basename "$migration")" == *_platform_student_queue_counts_speed.sql ]]; then
    t370_again_log="$(mktemp -t evo-t370-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t370_again_log" 2>&1; then
      echo "migration 370 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a370_already_applied" "$t370_again_log"; then
      echo "a second apply of migration 370 failed for the wrong reason" >&2
      sed -n '1,60p' "$t370_again_log" >&2
      exit 1
    fi
    rm -f "$t370_again_log"
    queue_counts_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_queue_counts_speed.sql </dev/null)"
    printf '%s\n' "$queue_counts_speed_log"
    if ! grep -q 'N370_QUEUE_COUNTS_SPEED_SUITE_PASSED' <<<"$queue_counts_speed_log"; then
      echo "platform_student_queue_counts_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «WhatsApp продаж через Wazzup: значение провайдера» (migration 324, план этапа 1 EVO_WAZZUP_WHATSAPP_PLAN_2026-10-27).
  # Matched by name, not number. The migration only adds the value `wazzup` to the provider enum, so it has no function
  # to tamper with: right after it a second apply refuses (a324_already_applied). What uses the value is proven by the
  # suite of migration 325 (below).
  if [[ "$(basename "$migration")" == *_platform_wazzup_provider.sql ]]; then
    t324_again_log="$(mktemp -t evo-t324-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t324_again_log" 2>&1; then
      echo "migration 324 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a324_already_applied" "$t324_again_log"; then
      echo "a second apply of migration 324 failed for the wrong reason" >&2
      sed -n '1,60p' "$t324_again_log" >&2
      exit 1
    fi
    rm -f "$t324_again_log"
  fi
  # «WhatsApp продаж через Wazzup: приём и запрет отправки» (migration 325, план этапа 1, срез W1). Matched by name, not
  # number. Right after the migration: a second apply refuses (a325_already_applied), then the suite, insisting on its
  # marker. The suite proves: the posture (eight closed tables, nine service functions for service_role only, the staff
  # read for authenticated only, the helpers for nobody, every other role refused); the model (the wazzup shapes of the
  # webhook events and the unchanged WAHA / kommo ones, one transport per conversation, the immutable channel, append-only
  # bindings, a message without its exact binding refused at commit); the operator commands (channel, transport, key in
  # Vault, state); the intake write (nothing unless the transport is wazzup, dedupe by message id, the variants of edits,
  # deletions and channel states, 150 elements in two portions, an unparsed element, another channel and other chat types
  # only counted, no QR code stored, a failing element not stopping the rest); the projection (a new number: conversation
  # and client without a lead, seller replies, automatic echoes left out, a reply before the conversation backfilled, the
  # 259 media marks, edits ignored, deletions hidden from the agent (also from the list preview), a deletion taking the
  # chat lock of the message projection, the sweep order / retries / age and its never waiting (busy chats and rows
  # left queued, automatic echoes counted once, a final outcome never overwritten by a failure record, a failure whose
  # own record cannot be written not aborting the pass), a curator conversation); the identity (rule 316, number match
  # with a single open lead, imports, two clients on a number, the student who declined the AI helpers); the send gates
  # on all six paths, with the real WAHA chain on the other side and a control for each; the Gemini gates and their
  # switch (the ambiguous conversation stays closed to Gemini with the switch on); what the agent reads; the connection alert of
  # the wazzup session, the gap kind and the new reasons, the transport switch closing the alerts; the chat-list
  # name and number; the staff transport read; the hidden origin of Wazzup traces.
  if [[ "$(basename "$migration")" == *_platform_wazzup_intake.sql ]]; then
    t325_again_log="$(mktemp -t evo-t325-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t325_again_log" 2>&1; then
      echo "migration 325 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a325_already_applied" "$t325_again_log"; then
      echo "a second apply of migration 325 failed for the wrong reason" >&2
      sed -n '1,60p' "$t325_again_log" >&2
      exit 1
    fi
    rm -f "$t325_again_log"
    wazzup_intake_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_intake.sql </dev/null)"
    printf '%s\n' "$wazzup_intake_log"
    if ! grep -q 'A325_WAZZUP_INTAKE_SUITE_PASSED' <<<"$wazzup_intake_log"; then
      echo "platform_wazzup_intake.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «WhatsApp продаж через Wazzup: дополнения этапа 1» (migration 326, план этапа 1, пробелы срезов W1-W3). Matched by name,
  # not number. Right after the migration: a second apply refuses (a326_already_applied), then the suite, insisting on its
  # marker. The suite proves: the posture (the two new functions are STABLE definers with an empty search_path for
  # service_role only, the staff read stays for authenticated only, every other role refused, argument errors 22023); the
  # transport read (none without a row, the bound channel with its id, kind and last four digits, the state word and time,
  # the path words and both switches as the operator command set them, another organization sees nothing, no hash or number
  # in the answer, nothing written); the staff read (the last four digits next to the three old keys and nothing more, the
  # five top-level keys unchanged, the readers refused as before); and the stored events by id (once each, in the order asked,
  # the exact shapes for a message, an echo, an edit, a deletion, a channel update without the QR code and an unparsed
  # event, other organizations / providers / unknown ids missing, nothing written) with a replay through the persist
  # function that deduplicates everything and moves no event, projection, binding or daily counter.
  if [[ "$(basename "$migration")" == *_platform_wazzup_followups.sql ]]; then
    t326_again_log="$(mktemp -t evo-t326-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t326_again_log" 2>&1; then
      echo "migration 326 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a326_already_applied" "$t326_again_log"; then
      echo "a second apply of migration 326 failed for the wrong reason" >&2
      sed -n '1,60p' "$t326_again_log" >&2
      exit 1
    fi
    rm -f "$t326_again_log"
    wazzup_followups_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_followups.sql </dev/null)"
    printf '%s\n' "$wazzup_followups_log"
    if ! grep -q 'A326_WAZZUP_FOLLOWUPS_SUITE_PASSED' <<<"$wazzup_followups_log"; then
      echo "platform_wazzup_followups.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скачивание договора» (migration 327, PLAN_CHANGES 02.11.2026). Matched by name, not number. Additive: a second apply
  # refuses (a327_already_applied), then the suite, insisting on its marker. The suite proves the defect (service_role has no
  # read of the contract table), the posture, the rep of the case getting the object name, and the refusals.
  if [[ "$(basename "$migration")" == *_platform_case_contract_download_target.sql ]]; then
    t327_again_log="$(mktemp -t evo-t327-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t327_again_log" 2>&1; then
      echo "migration 327 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a327_already_applied" "$t327_again_log"; then
      echo "a second apply of migration 327 failed for the wrong reason" >&2
      sed -n '1,60p' "$t327_again_log" >&2
      exit 1
    fi
    rm -f "$t327_again_log"
    case_contract_download_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_contract_download_target.sql </dev/null)"
    printf '%s\n' "$case_contract_download_log"
    if ! grep -q 'A327_CASE_CONTRACT_DOWNLOAD_SUITE_PASSED' <<<"$case_contract_download_log"; then
      echo "platform_case_contract_download_target.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Виды документов: доработки» (migration 352, 08.11.2026). Matched by name, not number. A second apply refuses
  # (a352_already_applied), then the suite, insisting on its marker: the document-only curator queues a receipt but cannot attach it,
  # finance can; the Student reads only own contract and receipts.
  if [[ "$(basename "$migration")" == *_platform_document_kind_followups.sql ]]; then
    t352_again_log="$(mktemp -t evo-t352-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t352_again_log" 2>&1; then
      echo "migration 352 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a352_already_applied" "$t352_again_log"; then
      echo "a second apply of migration 352 failed for the wrong reason" >&2
      sed -n '1,60p' "$t352_again_log" >&2
      exit 1
    fi
    rm -f "$t352_again_log"
    document_kind_followups_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_document_kind_followups.sql </dev/null)"
    printf '%s\n' "$document_kind_followups_log"
    if ! grep -q 'A352_DOCUMENT_KIND_FOLLOWUPS_SUITE_PASSED' <<<"$document_kind_followups_log"; then
      echo "platform_document_kind_followups.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Кабинет студенту открывает и его куратор» (migration 363, решение владельца 20.11.2026). Matched by name, not
  # number. The migration patches three 343 bodies by checked fragments: right after it a second apply refuses
  # (a363_already_applied), then the suite, insisting on its marker. The suite proves: the assigned curator opens a
  # cabinet for the own case only, the Admin keeps it, a reassigned curator is refused, the reset stays Admin-only.
  if [[ "$(basename "$migration")" == *_platform_curator_student_case_accounts.sql ]]; then
    t363_again_log="$(mktemp -t evo-t363-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t363_again_log" 2>&1; then
      echo "migration 363 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a363_already_applied" "$t363_again_log"; then
      echo "a second apply of migration 363 failed for the wrong reason" >&2
      sed -n '1,60p' "$t363_again_log" >&2
      exit 1
    fi
    rm -f "$t363_again_log"
    curator_case_accounts_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_curator_student_case_accounts.sql </dev/null)"
    printf '%s\n' "$curator_case_accounts_log"
    if ! grep -q 'A363_CURATOR_STUDENT_CASE_ACCOUNTS_SUITE_PASSED' <<<"$curator_case_accounts_log"; then
      echo "platform_curator_student_case_accounts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Скорость Заявок» (migration 368, 21.11.2026). Matched by name, not number. The migration replaces the queue
  # `staff_requests_queue_v3` and adds the sales-ledger guard and the batch read of call lines: right after it a second
  # apply refuses (a368_already_applied), then the suite, insisting on its marker, proves that every answer equals the
  # released one (rows, errors, every actor) and that the batch read equals the single read lead by lead.
  if [[ "$(basename "$migration")" == *_platform_requests_speed.sql ]]; then
    t368_again_log="$(mktemp -t evo-t368-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t368_again_log" 2>&1; then
      echo "migration 368 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a368_already_applied" "$t368_again_log"; then
      echo "a second apply of migration 368 failed for the wrong reason" >&2
      sed -n '1,60p' "$t368_again_log" >&2
      exit 1
    fi
    rm -f "$t368_again_log"
    requests_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_requests_speed.sql </dev/null)"
    printf '%s\n' "$requests_speed_log"
    if ! grep -q 'A368_REQUESTS_SPEED_SUITE_PASSED' <<<"$requests_speed_log"; then
      echo "platform_requests_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Список документов Китая по руководству куратора» (migration 371, 20.11.2026). Matched by name, not number. The 338
  # list function is replaced and a new extension function is added: right after it a second apply refuses
  # (a371_already_applied), then the suite, insisting on its marker. The suite proves: China is the 14 items of the guide,
  # Malaysia is unchanged; a case with the 338 China list gets only the guide items it never had (no label twice, active
  # or removed; no second language certificate), after the 338 items, without touching them; other cases get nothing.
  if [[ "$(basename "$migration")" == *_platform_cn_document_checklist_guide.sql ]]; then
    t371_again_log="$(mktemp -t evo-t371-again.XXXXXX)"
    if docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f "/workspace/$migration" >"$t371_again_log" 2>&1; then
      echo "migration 371 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a371_already_applied" "$t371_again_log"; then
      echo "a second apply of migration 371 failed for the wrong reason" >&2
      sed -n '1,60p' "$t371_again_log" >&2
      exit 1
    fi
    rm -f "$t371_again_log"
    cn_document_checklist_guide_log="$(docker exec "$container_name"       psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database"       -f /workspace/supabase/tests/platform_cn_document_checklist_guide.sql </dev/null)"
    printf '%s\n' "$cn_document_checklist_guide_log"
    if ! grep -q 'A371_CN_DOCUMENT_CHECKLIST_GUIDE_SUITE_PASSED' <<<"$cn_document_checklist_guide_log"; then
      echo "platform_cn_document_checklist_guide.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Главная»: лиды и задачи одним чтением (migration 372, 21.11.2026). Matched by name, not number. The migration adds two
  # reads that walk the pages of staff_sales_lead_page and staff_task_list inside the database: right after it a second apply
  # refuses (a372_already_applied), then the suite, insisting on its marker. The suite proves: for every participant, filter
  # and page limit the one read equals the old page-by-page read (rows, truncation and refusals); limits refuse with 22023;
  # both functions are stable SECURITY INVOKER reads that only authenticated may execute.
  if [[ "$(basename "$migration")" == *_platform_board_pages_one_read.sql ]]; then
    t372_again_log="$(mktemp -t evo-t372-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t372_again_log" 2>&1; then
      echo "migration 372 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a372_already_applied" "$t372_again_log"; then
      echo "a second apply of migration 372 failed for the wrong reason" >&2
      sed -n '1,60p' "$t372_again_log" >&2
      exit 1
    fi
    rm -f "$t372_again_log"
    board_pages_one_read_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_board_pages_one_read.sql </dev/null)"
    printf '%s\n' "$board_pages_one_read_log"
    if ! grep -q 'A372_BOARD_PAGES_ONE_READ_SUITE_PASSED' <<<"$board_pages_one_read_log"; then
      echo "platform_board_pages_one_read.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Страна своего дела для справки к документам» (migration 373, 23.11.2026). Matched by name, not number. The migration
  # adds the 338 country rule as one closed function and a student read of their own portal cases with that country:
  # right after it a second apply refuses (a373_already_applied), then the suite, insisting on its marker. The suite
  # proves: the 338 rule (direction, target code, case application, else NULL); a student reads only their own portal
  # cases, closed included, without a portal not; staff read nothing; anon may not execute; posture and grants.
  if [[ "$(basename "$migration")" == *_platform_student_case_direction.sql ]]; then
    t373_again_log="$(mktemp -t evo-t373-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t373_again_log" 2>&1; then
      echo "migration 373 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a373_already_applied" "$t373_again_log"; then
      echo "a second apply of migration 373 failed for the wrong reason" >&2
      sed -n '1,60p' "$t373_again_log" >&2
      exit 1
    fi
    rm -f "$t373_again_log"
    student_case_direction_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_case_direction.sql </dev/null)"
    printf '%s\n' "$student_case_direction_log"
    if ! grep -q 'A373_STUDENT_CASE_DIRECTION_SUITE_PASSED' <<<"$student_case_direction_log"; then
      echo "platform_student_case_direction.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Пароль студента сбрасывает и его куратор» (migration 374, решение владельца 25.11.2026). Matched by name, not number.
  # The migration patches two 344 bodies by checked fragments: right after it a second apply refuses
  # (a374_already_applied), then the suite, insisting on its marker. The suite proves: the assigned curator with full
  # access resets the password of the student of the own case only, the Admin keeps it, a reassigned curator, a changed
  # access version or a demoted Admin is refused at completion, the journal names who reset it, the card is unchanged,
  # the patched bodies keep no admin-only check, the helpers are closed.
  if [[ "$(basename "$migration")" == *_platform_curator_student_password_resets.sql ]]; then
    t374_again_log="$(mktemp -t evo-t374-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t374_again_log" 2>&1; then
      echo "migration 374 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a374_already_applied" "$t374_again_log"; then
      echo "a second apply of migration 374 failed for the wrong reason" >&2
      sed -n '1,60p' "$t374_again_log" >&2
      exit 1
    fi
    rm -f "$t374_again_log"
    curator_student_password_resets_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_curator_student_password_resets.sql </dev/null)"
    printf '%s\n' "$curator_student_password_resets_log"
    if ! grep -q 'A374_CURATOR_STUDENT_PASSWORD_RESETS_SUITE_PASSED' <<<"$curator_student_password_resets_log"; then
      echo "platform_curator_student_password_resets.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Поиск и фильтр по стране дела» (migration 375, 25.11.2026). Matched by name, not number. The migration adds two closed
  # functions (the countries a typed word means, from platform.study_countries and study_country_from_text; the spellings
  # one organization's cases hold for them) and patches four reads by checked fragments: right after it a second apply
  # refuses (a375_already_applied), then the suite, insisting on its marker. The suite proves: the words and aliases of a
  # country; the «Студенты» page, queue and counts find a case by the word of its country and keep every older match; the
  # board country filter takes one country however it is written; a curator without access gets nothing, a seller with
  # summary access nothing beyond his list, another organization only its own cases; posture and grants.
  if [[ "$(basename "$migration")" == *_platform_case_country_search.sql ]]; then
    t375_again_log="$(mktemp -t evo-t375-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t375_again_log" 2>&1; then
      echo "migration 375 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a375_already_applied" "$t375_again_log"; then
      echo "a second apply of migration 375 failed for the wrong reason" >&2
      sed -n '1,60p' "$t375_again_log" >&2
      exit 1
    fi
    rm -f "$t375_again_log"
    case_country_search_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_country_search.sql </dev/null)"
    printf '%s\n' "$case_country_search_log"
    if ! grep -q 'A375_CASE_COUNTRY_SEARCH_SUITE_PASSED' <<<"$case_country_search_log"; then
      echo "platform_case_country_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «История» дела называет записанный платёж суммой и названием (migration 376, 27.11.2026). Matched by name, not number. The
  # migration patches two bodies by checked fragments (first the knowledge-base export, then the case history read): right
  # after it a second apply refuses (a376_export_anchor_drift), then the suite, insisting on its marker. The suite proves: the
  # history read gives `payment_detail` to the administrator and to the reader with finance.read.summary and to nobody else; the
  # knowledge-base export page «История дела» stays what it was before 376 (the history events without that one key, on one page
  # and on two, no amount and no title of a payment); posture of both functions.
  if [[ "$(basename "$migration")" == *_platform_case_history_payment_detail.sql ]]; then
    t376_again_log="$(mktemp -t evo-t376-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t376_again_log" 2>&1; then
      echo "migration 376 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a376_export_anchor_drift" "$t376_again_log"; then
      echo "a second apply of migration 376 failed for the wrong reason" >&2
      sed -n '1,60p' "$t376_again_log" >&2
      exit 1
    fi
    rm -f "$t376_again_log"
    case_history_payment_detail_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_history_payment_detail.sql </dev/null)"
    printf '%s\n' "$case_history_payment_detail_log"
    if ! grep -q 'A376_CASE_HISTORY_PAYMENT_DETAIL_SUITE_PASSED' <<<"$case_history_payment_detail_log"; then
      echo "platform_case_history_payment_detail.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Сторож сроков» (migration 380, 28.11.2026). Matched by name, not number. Right after the migration a second apply refuses
  # (a380_already_applied), then the suite, insisting on its marker. The suite proves: the posture (the run is service_role
  # only, the helpers and the key table closed); the rules row by row on a fixed day (slot in the past, in 3 and in exactly
  # 7 days, none for 8 and 10 days, empty deadline, approved, removed, retired requirement, closed case, step today, paid and
  # archived tranche); the dry run (the default) writes nothing; the real run (curator or responsible administrator, exact
  # Russian title, priority, task event, audit row, key); repeats (same run, next day, closed task, moved date).
  if [[ "$(basename "$migration")" == *_platform_case_deadline_watch.sql ]]; then
    t380_again_log="$(mktemp -t evo-t380-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t380_again_log" 2>&1; then
      echo "migration 380 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a380_already_applied" "$t380_again_log"; then
      echo "a second apply of migration 380 failed for the wrong reason" >&2
      sed -n '1,60p' "$t380_again_log" >&2
      exit 1
    fi
    rm -f "$t380_again_log"
    case_deadline_watch_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_deadline_watch.sql </dev/null)"
    printf '%s\n' "$case_deadline_watch_log"
    if ! grep -q 'A380_CASE_DEADLINE_WATCH_SUITE_PASSED' <<<"$case_deadline_watch_log"; then
      echo "platform_case_deadline_watch.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: два предохранителя базы (migration 379, ночь 28.11.2026). Matched by name, not number. The migration
  # replaces two function bodies by checked fragments and the reservation function by a new signature: right after it a second
  # apply refuses (a379_already_applied), then the suite, insisting on its marker. The suite proves: the posture (two target
  # columns and their CHECKs, one eleven-argument reservation for service_role only, the family counts unchanged); a disabled
  # agent has no Auto (switching off clears it, Auto cannot be turned on while off, a stored leftover is cleared by the next
  # write); the send authority code belongs to a target (named at the reservation or bound by the first right use; another
  # chat with the same code is a draft, not an error; a case target does not send to a chat; the agent's own Auto is not
  # touched; no code, a wrong code and a finished run behave as before).
  if [[ "$(basename "$migration")" == *_platform_ai_agents_safeguards.sql ]]; then
    t379_again_log="$(mktemp -t evo-t379-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t379_again_log" 2>&1; then
      echo "migration 379 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a379_already_applied" "$t379_again_log"; then
      echo "a second apply of migration 379 failed for the wrong reason" >&2
      sed -n '1,60p' "$t379_again_log" >&2
      exit 1
    fi
    rm -f "$t379_again_log"
    ai_agents_safeguards_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_safeguards.sql </dev/null)"
    printf '%s\n' "$ai_agents_safeguards_log"
    if ! grep -q 'A379_AI_AGENTS_SAFEGUARDS_SUITE_PASSED' <<<"$ai_agents_safeguards_log"; then
      echo "platform_ai_agents_safeguards.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Тестовый лид» (migration 385, ночь 28.11.2026). Matched by name, not number. The migration adds platform.leads.is_test,
  # the staff write and reader, the service hook that tells whether the lead of an agent event is a test lead, and patches
  # four bodies by checked fragments (list_leads, funnel_stats, list_conversations of the agent; current_sales_funnel). Right
  # after it a second apply refuses (a385_already_applied), then the suite, insisting on its marker. The suite proves: the
  # posture; the write (journal row, replay, conflict, unchanged, no right, archived); the reader; the hook for a website
  # request and a chat; the agent tools and the sales funnel without the test lead, and back with it once unmarked.
  if [[ "$(basename "$migration")" == *_platform_leads_is_test.sql ]]; then
    t385_again_log="$(mktemp -t evo-t385-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t385_again_log" 2>&1; then
      echo "migration 385 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a385_already_applied" "$t385_again_log"; then
      echo "a second apply of migration 385 failed for the wrong reason" >&2
      sed -n '1,60p' "$t385_again_log" >&2
      exit 1
    fi
    rm -f "$t385_again_log"
    leads_is_test_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_leads_is_test.sql </dev/null)"
    printf '%s\n' "$leads_is_test_log"
    if ! grep -q 'A385_LEADS_IS_TEST_SUITE_PASSED' <<<"$leads_is_test_log"; then
      echo "platform_leads_is_test.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Доска — единственная правда о прогрессе дела» (migration 386, 03.12.2026). Matched by name, not number. The migration adds
  # platform_private.case_portal_stage (board column -> portal stage) and patches by checked fragments the three student portal
  # reads, the two agent dossiers and the case closure. Right after it a second apply refuses (a386_already_applied), then the
  # suite, insisting on its marker. The suite proves: the mapping and its closed grants; the portal reads follow the board;
  # «Поступил» moves the card to «Прибыл» and reopening puts it back; the dossier stage and mismatch flag.
  if [[ "$(basename "$migration")" == *_platform_case_stage_from_board.sql ]]; then
    t386_again_log="$(mktemp -t evo-t386-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t386_again_log" 2>&1; then
      echo "migration 386 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a386_already_applied" "$t386_again_log"; then
      echo "a second apply of migration 386 failed for the wrong reason" >&2
      sed -n '1,60p' "$t386_again_log" >&2
      exit 1
    fi
    rm -f "$t386_again_log"
    case_stage_from_board_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_stage_from_board.sql </dev/null)"
    printf '%s\n' "$case_stage_from_board_log"
    if ! grep -q 'A386_CASE_STAGE_FROM_BOARD_SUITE_PASSED' <<<"$case_stage_from_board_log"; then
      echo "platform_case_stage_from_board.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: автосинхронизация с Claude (03.12.2026). Matched by name, not number. The migration adds the sync lock and the
  # auto-sync pause to the agent row and three service-only functions (states, claim, release); right after it a second apply
  # refuses (a387_already_applied), then the suite, insisting on its marker. The suite proves: the posture; the states; the
  # manual lock (busy, release by token, expiry); the auto skips (disabled, in sync, backoff), the pause counting up, a new
  # attempt, the reset on success; bad input.
  if [[ "$(basename "$migration")" == *_platform_ai_agents_auto_sync.sql ]]; then
    t387_again_log="$(mktemp -t evo-t387-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t387_again_log" 2>&1; then
      echo "the auto-sync migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a387_already_applied" "$t387_again_log"; then
      echo "a second apply of the auto-sync migration failed for the wrong reason" >&2
      sed -n '1,60p' "$t387_again_log" >&2
      exit 1
    fi
    rm -f "$t387_again_log"
    auto_sync_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_auto_sync.sql </dev/null)"
    printf '%s\n' "$auto_sync_log"
    if ! grep -q 'A387_AI_AGENTS_AUTO_SYNC_SUITE_PASSED' <<<"$auto_sync_log"; then
      echo "platform_ai_agents_auto_sync.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: поиск по базе знаний (migration 384, ночь 28.11.2026). Matched by name, not number. The migration adds the
  # generated `fts_simple` column with its GIN index, a closed helper and a four-argument `search_knowledge` (query vector);
  # right after it a second apply refuses (a384_already_applied), then the suite, insisting on its marker. The suite proves:
  # the posture; a Russian question keeps its first result; Kyrgyz and English questions are found through `simple` (also
  # the wiki); no draft, superseded text, raw area, deleted page, secret, other organization or wrong audience comes out,
  # by text and by vector; the query vector finds the nearest fragment, merges with text hits once, adds nothing below the
  # threshold, and a vector of the wrong length is refused.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_knowledge_search.sql ]]; then
    t384_again_log="$(mktemp -t evo-t384-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t384_again_log" 2>&1; then
      echo "migration 384 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a384_already_applied" "$t384_again_log"; then
      echo "a second apply of migration 384 failed for the wrong reason" >&2
      sed -n '1,60p' "$t384_again_log" >&2
      exit 1
    fi
    rm -f "$t384_again_log"
    ai_agent_knowledge_search_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_knowledge_search.sql </dev/null)"
    printf '%s\n' "$ai_agent_knowledge_search_log"
    if ! grep -q 'A384_AI_AGENT_KNOWLEDGE_SEARCH_SUITE_PASSED' <<<"$ai_agent_knowledge_search_log"; then
      echo "platform_ai_agent_knowledge_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Карточка дела: когда студент последний раз входил» (migration 388, решение владельца 03.12.2026). Matched by name, not
  # number. The migration patches the body of `staff_student_case_cabinet_v1` by one checked fragment (adds the key
  # `last_sign_in_at`): right after it a second apply refuses (a388_already_applied), then the suite, insisting on its
  # marker. The suite proves: the key is always there and null until the first sign-in; the Admin reads exactly the instant
  # the Auth service wrote, a later sign-in replaces it, each case shows its own student; the other keys are unchanged; a
  # seller is refused; posture and grants did not move.
  if [[ "$(basename "$migration")" == *_platform_student_case_cabinet_sign_in.sql ]]; then
    t388_again_log="$(mktemp -t evo-t388-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t388_again_log" 2>&1; then
      echo "migration 388 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a388_already_applied" "$t388_again_log"; then
      echo "a second apply of migration 388 failed for the wrong reason" >&2
      sed -n '1,60p' "$t388_again_log" >&2
      exit 1
    fi
    rm -f "$t388_again_log"
    student_case_cabinet_sign_in_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_case_cabinet_sign_in.sql </dev/null)"
    printf '%s\n' "$student_case_cabinet_sign_in_log"
    if ! grep -q 'A388_STUDENT_CASE_CABINET_SIGN_IN_SUITE_PASSED' <<<"$student_case_cabinet_sign_in_log"; then
      echo "platform_student_case_cabinet_sign_in.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «История» дела называет автора и показывает документы с названием и временем (migration 389, 03.12.2026). Matched by name,
  # not number. The migration replaces the case history read whole (guarded by the md5 of the body it was written against) and
  # patches the knowledge-base export by a checked fragment; right after it a second apply refuses (a389_activity_anchor_drift),
  # then the suite, insisting on its marker. The suite proves: the reader of the case's documents gets `author` and
  # `document_detail` (time, title, decision) on document events, every reader gets `author` on the other events, the reader
  # without document.read.full gets document events exactly as before; the export page «История дела» stays as before.
  if [[ "$(basename "$migration")" == *_platform_case_history_author_documents.sql ]]; then
    t389_again_log="$(mktemp -t evo-t389-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t389_again_log" 2>&1; then
      echo "migration 389 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a389_activity_anchor_drift" "$t389_again_log"; then
      echo "a second apply of migration 389 failed for the wrong reason" >&2
      sed -n '1,60p' "$t389_again_log" >&2
      exit 1
    fi
    rm -f "$t389_again_log"
    case_history_author_documents_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_history_author_documents.sql </dev/null)"
    printf '%s\n' "$case_history_author_documents_log"
    if ! grep -q 'A389_CASE_HISTORY_AUTHOR_DOCUMENTS_SUITE_PASSED' <<<"$case_history_author_documents_log"; then
      echo "platform_case_history_author_documents.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Видео в шагах пути» (migration 390, 03.12.2026). Matched by name, not number. Right after it a second apply refuses
  # (a390_already_applied), then the suite, insisting on its marker. The suite proves: the public bucket portal-videos (50 MiB,
  # video/mp4) is closed to browser writes; only the system administrator lists, records and retires (42501 for the rest);
  # a file is published only when its object is in the bucket with the same size and type; replay by request_id, conflict,
  # replacement naming the previous object, «keep», the immutable key, retire; the published read for service_role and own
  # staff, refused to anon and another organization; one journal row per real change.
  if [[ "$(basename "$migration")" == *_platform_timeline_videos.sql ]]; then
    t390_again_log="$(mktemp -t evo-t390-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t390_again_log" 2>&1; then
      echo "migration 390 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a390_already_applied" "$t390_again_log"; then
      echo "a second apply of migration 390 failed for the wrong reason" >&2
      sed -n '1,60p' "$t390_again_log" >&2
      exit 1
    fi
    rm -f "$t390_again_log"
    timeline_videos_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_timeline_videos.sql </dev/null)"
    printf '%s\n' "$timeline_videos_log"
    if ! grep -q 'A390_TIMELINE_VIDEOS_SUITE_PASSED' <<<"$timeline_videos_log"; then
      echo "platform_timeline_videos.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Свои направления сотрудника» (migration 393, 04.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a393_already_applied), then the suite, insisting on its marker. The suite proves: EXECUTE to authenticated only;
  # a staff member reads exactly their own staff-card directions, sorted, [] without a card or directions; a student, another
  # organization, no organization and anon get 42501; the read writes nothing.
  if [[ "$(basename "$migration")" == *_platform_staff_own_directions.sql ]]; then
    t393_again_log="$(mktemp -t evo-t393-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t393_again_log" 2>&1; then
      echo "migration 393 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a393_already_applied" "$t393_again_log"; then
      echo "a second apply of migration 393 failed for the wrong reason" >&2
      sed -n '1,60p' "$t393_again_log" >&2
      exit 1
    fi
    rm -f "$t393_again_log"
    own_directions_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_staff_own_directions.sql </dev/null)"
    printf '%s\n' "$own_directions_log"
    if ! grep -q 'A393_STAFF_OWN_DIRECTIONS_SUITE_PASSED' <<<"$own_directions_log"; then
      echo "platform_staff_own_directions.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Теги дела и сведения доски» (migration 397, 04.12.2026). Matched by name, not number. Right after it a second apply refuses
  # (a397_already_applied), then the suite, insisting on its marker. The suite proves: forced RLS and no grants on both tables;
  # adding and removing a tag needs case.update.append on the case; one name per organization; replay and conflict by request_id;
  # the tag list and board facts for staff with case.read.full only; the cabinet state only for the administrator and the case's
  # curator; the journal allowlist has case.tag.change.
  if [[ "$(basename "$migration")" == *_platform_case_tags.sql ]]; then
    t397_again_log="$(mktemp -t evo-t397-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t397_again_log" 2>&1; then
      echo "migration 397 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a397_already_applied" "$t397_again_log"; then
      echo "a second apply of migration 397 failed for the wrong reason" >&2
      sed -n '1,60p' "$t397_again_log" >&2
      exit 1
    fi
    rm -f "$t397_again_log"
    case_tags_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_tags.sql </dev/null)"
    printf '%s\n' "$case_tags_log"
    if ! grep -q 'A397_CASE_TAGS_SUITE_PASSED' <<<"$case_tags_log"; then
      echo "platform_case_tags.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Кто дал поручение — постоянным id» (migration 391, 04.12.2026). Matched by name, not number. Right after it a second
  # apply refuses (a391_run_json_anchor_drift), then the suite, insisting on its marker. The suite proves: the run row names
  # its starter by membership id (null for runs nobody started), every key of 317 keeps its value, exactly one key is new, and
  # the function keeps SECURITY DEFINER with the empty search_path.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_run_starter.sql ]]; then
    t391_again_log="$(mktemp -t evo-t391-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t391_again_log" 2>&1; then
      echo "migration 391 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a391_run_json_anchor_drift" "$t391_again_log"; then
      echo "a second apply of migration 391 failed for the wrong reason" >&2
      sed -n '1,60p' "$t391_again_log" >&2
      exit 1
    fi
    rm -f "$t391_again_log"
    run_starter_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_run_starter.sql </dev/null)"
    printf '%s\n' "$run_starter_log"
    if ! grep -q 'A391_RUN_STARTER_SUITE_PASSED' <<<"$run_starter_log"; then
      echo "platform_ai_agent_run_starter.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Агент роли проверяется в базе» (migration 421, пакет безопасности «Г», 09.12.2026). Matched by name, not number. Right
  # after it a second apply refuses (a421_already_applied), then the suite, insisting on its marker. The suite proves: the two
  # private helpers are closed to API roles; the hub, drafts, runs, digests, the agent page and the run authorization give each
  # role only its own agents (admin all, Sales only sales, a curator its direction, no direction - all curators, a member with
  # only ai.agent.use none); a foreign draft can be neither approved nor discarded.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_role_scope.sql ]]; then
    t421_again_log="$(mktemp -t evo-t421-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t421_again_log" 2>&1; then
      echo "migration 421 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a421_already_applied" "$t421_again_log"; then
      echo "a second apply of migration 421 failed for the wrong reason" >&2
      sed -n '1,60p' "$t421_again_log" >&2
      exit 1
    fi
    rm -f "$t421_again_log"
    role_scope_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_role_scope.sql </dev/null)"
    printf '%s\n' "$role_scope_log"
    if ! grep -q 'A421_AI_AGENT_ROLE_SCOPE_SUITE_PASSED' <<<"$role_scope_log"; then
      echo "platform_ai_agent_role_scope.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Выбор «вуз + программа» без набора» (migration 392, решение владельца 04.12.2026). Matched by name, not number. Right
  # after it a second apply refuses (a392_already_applied), then the suite, insisting on its marker. The suite proves: a
  # programme choice without an intake (application in preparation, no catalogue deadline, binding without intake, one
  # event, journal rows); replay, reopen, conflict and the named refusals; staff choice and reopening an old intake
  # choice; v2 readers in the programme shape while v1 readers keep only intake rows; the insert guard; the package
  # snapshot and the requirements editor for a programme choice; grants.
  if [[ "$(basename "$migration")" == *_platform_catalog_program_selection.sql ]]; then
    t392_again_log="$(mktemp -t evo-t392-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t392_again_log" 2>&1; then
      echo "migration 392 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a392_already_applied" "$t392_again_log"; then
      echo "a second apply of migration 392 failed for the wrong reason" >&2
      sed -n '1,60p' "$t392_again_log" >&2
      exit 1
    fi
    rm -f "$t392_again_log"
    program_selection_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_catalog_program_selection.sql </dev/null)"
    printf '%s\n' "$program_selection_log"
    if ! grep -q 'A392_CATALOG_PROGRAM_SELECTION_SUITE_PASSED' <<<"$program_selection_log"; then
      echo "platform_catalog_program_selection.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Курсы валют: источник необязателен» (migration 394, 04.12.2026). Matched by name, not number. Right after it the
  # suite proves: a rate saves without a source name and URL (NULL), a KGS rate saves, replay by request_id; an empty or
  # padded name, an http URL, USD and a future date are still refused and the CHECK refuses an empty name; the student
  # cost block names a rate without a source 'EVO' and keeps its USD estimate; the grants did not move.
  if [[ "$(basename "$migration")" == *_platform_catalog_fx_rate_optional_source.sql ]]; then
    fx_optional_source_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_catalog_fx_rate_optional_source.sql </dev/null)"
    printf '%s\n' "$fx_optional_source_log"
    if ! grep -q 'A394_FX_OPTIONAL_SOURCE_SUITE_PASSED' <<<"$fx_optional_source_log"; then
      echo "platform_catalog_fx_rate_optional_source.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Наборы уходят из каталога» (migration 395, решение владельца 04.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a395_already_applied), then the suite, insisting on its marker. The suite proves: a card without
  # intakes is staged and published; a card with an intake is refused at staging and a draft with an intake cannot be
  # published (it can be rejected); stored publications with intakes still pass the content CHECK; the «Номера наборов»
  # command is gone; the helper is callable by no client role.
  if [[ "$(basename "$migration")" == *_platform_catalog_without_intakes.sql ]]; then
    t395_again_log="$(mktemp -t evo-t393-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t395_again_log" 2>&1; then
      echo "migration 395 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a395_already_applied" "$t395_again_log"; then
      echo "a second apply of migration 395 failed for the wrong reason" >&2
      sed -n '1,60p' "$t395_again_log" >&2
      exit 1
    fi
    rm -f "$t395_again_log"
    catalog_without_intakes_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_catalog_without_intakes.sql </dev/null)"
    printf '%s\n' "$catalog_without_intakes_log"
    if ! grep -q 'A395_CATALOG_WITHOUT_INTAKES_SUITE_PASSED' <<<"$catalog_without_intakes_log"; then
      echo "platform_catalog_without_intakes.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Факты компании без срока годности» (migration 396, owner decision 04.12.2026). Matched by name, not number. Right after it
  # a second apply refuses (a396_already_applied), then the suite, insisting on its marker. The suite proves: the expiry column,
  # its date check, the 381 seed and the dated helper are gone; the tool gives agents every active fact however old, never a
  # draft, a retired fact or another organization, and no valid_until; the staff list has no expiry keys and counts only
  # active facts; save works without a date and refuses validUntil as an unknown key; the journal carries no expiry.
  if [[ "$(basename "$migration")" == *_platform_company_facts_no_expiry.sql ]]; then
    t396_again_log="$(mktemp -t evo-t396-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t396_again_log" 2>&1; then
      echo "migration 396 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a396_already_applied" "$t396_again_log"; then
      echo "a second apply of migration 396 failed for the wrong reason" >&2
      sed -n '1,60p' "$t396_again_log" >&2
      exit 1
    fi
    rm -f "$t396_again_log"
    company_facts_no_expiry_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_facts_no_expiry.sql </dev/null)"
    printf '%s\n' "$company_facts_no_expiry_log"
    if ! grep -q 'A396_COMPANY_FACTS_NO_EXPIRY_SUITE_PASSED' <<<"$company_facts_no_expiry_log"; then
      echo "platform_company_facts_no_expiry.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Факты компании» по Италии для агента «Куратор Европа» (migration 398, решение владельца 04.12.2026). Matched by name,
  # not number. Right after it a second apply refuses (a398_already_applied), then the suite, insisting on its marker. The
  # suite proves: the seed helper is a closed definer function; an organization gets the 15 Italy facts once (owner source,
  # document reference, dates, audiences, no phone, e-mail or link), a topic already kept on «Факты» is left as it is; the
  # real get_company_facts tool returns them to an enabled «Куратор Европа» by the prefixes its instruction names.
  if [[ "$(basename "$migration")" == *_platform_company_facts_italy.sql ]]; then
    t398_again_log="$(mktemp -t evo-t398-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t398_again_log" 2>&1; then
      echo "migration 398 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a398_already_applied" "$t398_again_log"; then
      echo "a second apply of migration 398 failed for the wrong reason" >&2
      sed -n '1,60p' "$t398_again_log" >&2
      exit 1
    fi
    rm -f "$t398_again_log"
    company_facts_italy_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_facts_italy.sql </dev/null)"
    printf '%s\n' "$company_facts_italy_log"
    if ! grep -q 'A398_COMPANY_FACTS_ITALY_SUITE_PASSED' <<<"$company_facts_italy_log"; then
      echo "platform_company_facts_italy.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Польша возвращается в список стран» (migration 399, 04.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a399_already_applied), then the suite, insisting on its marker. The suite proves: the DB list, website values and
  # country cards equal src/lib/study-countries.json with PL seventh in the EUROPE direction; the student catalogue shows a
  # published Polish card and still hides Great Britain (staff see both); the student's own choice accepts PL and refuses GB;
  # the website receiver accepts «Poland» as a current value (direction EU) and the legacy values, and refuses the rest; an
  # application may name PL and not GB; the helpers stay closed to every client role. The suites of 282 and 283 compare the
  # file as it was at their migration (without PL), this one compares all of it.
  if [[ "$(basename "$migration")" == *_platform_poland_country.sql ]]; then
    t399_again_log="$(mktemp -t evo-t399-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t399_again_log" 2>&1; then
      echo "migration 399 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a399_already_applied" "$t399_again_log"; then
      echo "a second apply of migration 399 failed for the wrong reason" >&2
      sed -n '1,60p' "$t399_again_log" >&2
      exit 1
    fi
    rm -f "$t399_again_log"
    poland_country_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_poland_country.sql </dev/null)"
    printf '%s\n' "$poland_country_log"
    if ! grep -q 'A399_POLAND_COUNTRY_SUITE_PASSED' <<<"$poland_country_log"; then
      echo "platform_poland_country.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Импорт: не разобрано» (migration 400, 05.12.2026). Matched by name, not number. Right after it a second apply refuses
  # (a400_already_applied), then the suite, insisting on its marker. The suite proves: the label and the old prefix equal
  # src/lib/import-review-group.json; the unsorted set of 333 takes the new group and both old «Из amoCRM…» groups, never an
  # ordinary group, a removed item or an item without a file; the rename moves only active old-group items (group and version),
  # keeps removed items, repeats as a no-op; the same files stay unsorted; the functions stay closed to every API role.
  if [[ "$(basename "$migration")" == *_platform_import_review_group.sql ]]; then
    t400_again_log="$(mktemp -t evo-t400-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t400_again_log" 2>&1; then
      echo "migration 400 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a400_already_applied" "$t400_again_log"; then
      echo "a second apply of migration 400 failed for the wrong reason" >&2
      sed -n '1,60p' "$t400_again_log" >&2
      exit 1
    fi
    rm -f "$t400_again_log"
    import_review_group_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_import_review_group.sql </dev/null)"
    printf '%s\n' "$import_review_group_log"
    if ! grep -q 'A400_IMPORT_REVIEW_GROUP_SUITE_PASSED' <<<"$import_review_group_log"; then
      echo "platform_import_review_group.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Шаги досок Европы» (migration 401, 05.12.2026): Стипендия, DDV и Мед. страховка — три новых ключа шага. Matched by name,
  # not number. Right after it a second apply refuses (a401_already_applied), then the suite, insisting on its marker. The
  # suite proves: the CHECK takes the twelve keys; staff move an Italy case into each new column; the Student's portal stage
  # for them is «visa_and_predeparture»; the «Студенты» queue filters and orders them; the dossier knows their words.
  if [[ "$(basename "$migration")" == *_platform_admissions_europe_stage_keys.sql ]]; then
    t401_again_log="$(mktemp -t evo-t401-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t401_again_log" 2>&1; then
      echo "migration 401 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a401_already_applied" "$t401_again_log"; then
      echo "a second apply of migration 401 failed for the wrong reason" >&2
      sed -n '1,60p' "$t401_again_log" >&2
      exit 1
    fi
    rm -f "$t401_again_log"
    europe_stage_keys_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_europe_stage_keys.sql </dev/null)"
    printf '%s\n' "$europe_stage_keys_log"
    if ! grep -q 'A401_EUROPE_STAGE_KEYS_SUITE_PASSED' <<<"$europe_stage_keys_log"; then
      echo "platform_admissions_europe_stage_keys.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Факты компании» по Чехии и Польше для агента «Куратор Европа» (migration 402, решение владельца 05.12.2026). Matched by
  # name, not number. Right after it a second apply refuses (a402_already_applied), then the suite, insisting on its marker.
  # The suite proves: the seed helper is a closed definer function; an organization gets the 22 facts once (13 Czech, 7 Polish,
  # 2 Italian; owner source, document reference, no phone, e-mail or personal contact, the only link is the public e-konsulat
  # site), a topic already kept on «Факты» is left as it is; the real get_company_facts tool returns them to an enabled
  # «Куратор Европа» by the prefixes its instruction names.
  if [[ "$(basename "$migration")" == *_platform_company_facts_czech_poland.sql ]]; then
    t402_again_log="$(mktemp -t evo-t402-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t402_again_log" 2>&1; then
      echo "migration 402 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a402_already_applied" "$t402_again_log"; then
      echo "a second apply of migration 402 failed for the wrong reason" >&2
      sed -n '1,60p' "$t402_again_log" >&2
      exit 1
    fi
    rm -f "$t402_again_log"
    company_facts_czech_poland_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_facts_czech_poland.sql </dev/null)"
    printf '%s\n' "$company_facts_czech_poland_log"
    if ! grep -q 'A402_COMPANY_FACTS_CZECH_POLAND_SUITE_PASSED' <<<"$company_facts_czech_poland_log"; then
      echo "platform_company_facts_czech_poland.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Факты компании» забирают данные из инструкций кураторов Малайзии и Китая (migration 403, решение владельца 07.12.2026).
  # Matched by name, not number. Right after it a second apply refuses (a403_already_applied), then the suite, insisting on its
  # marker. The suite proves: both helpers are closed definer functions; a fact with the 381 seed wording gets a new active
  # version (old one retired, supersedes_id, same audience, source and verified date), a second run changes nothing, a fact
  # edited on «Факты» is kept with a warning, a retired or missing topic is not recreated; the real get_company_facts tool
  # returns the new wording to an enabled «Куратор Малайзия» (internal) and «Куратор Китай».
  if [[ "$(basename "$migration")" == *_platform_company_facts_prompt_dedupe.sql ]]; then
    t403_again_log="$(mktemp -t evo-t403-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t403_again_log" 2>&1; then
      echo "migration 403 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a403_already_applied" "$t403_again_log"; then
      echo "a second apply of migration 403 failed for the wrong reason" >&2
      sed -n '1,60p' "$t403_again_log" >&2
      exit 1
    fi
    rm -f "$t403_again_log"
    company_facts_prompt_dedupe_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_facts_prompt_dedupe.sql </dev/null 2>&1)"
    printf '%s\n' "$company_facts_prompt_dedupe_log"
    if ! grep -q 'A403_COMPANY_FACTS_PROMPT_DEDUPE_SUITE_PASSED' <<<"$company_facts_prompt_dedupe_log"; then
      echo "platform_company_facts_prompt_dedupe.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Автор ролика» в «Видео в шагах пути» (migration 404, решение владельца 07.12.2026). Matched by name, not number. Right
  # after it a second apply refuses (a404_already_applied), then the suite, insisting on its marker. The suite proves: the
  # optional credit column and its CHECK; record_timeline_video_v2 open to authenticated only and only to the system
  # administrator (42501 for the rest); the trimmed author is stored and read back by the staff list and the published read; a
  # replay keeps the first outcome; «keep» with an empty author clears it; over 120 characters or a control character is 22023;
  # v1 still records and leaves the author alone.
  if [[ "$(basename "$migration")" == *_platform_timeline_video_credit.sql ]]; then
    t404_again_log="$(mktemp -t evo-t404-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t404_again_log" 2>&1; then
      echo "migration 404 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a404_already_applied" "$t404_again_log"; then
      echo "a second apply of migration 404 failed for the wrong reason" >&2
      sed -n '1,60p' "$t404_again_log" >&2
      exit 1
    fi
    rm -f "$t404_again_log"
    timeline_video_credit_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_timeline_video_credit.sql </dev/null)"
    printf '%s\n' "$timeline_video_credit_log"
    if ! grep -q 'A404_TIMELINE_VIDEO_CREDIT_SUITE_PASSED' <<<"$timeline_video_credit_log"; then
      echo "platform_timeline_video_credit.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключи фото карточек Китая с сайта агентства» (migration 405, 07.12.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content` by the agency-photo keys: right after it a second apply refuses
  # (a405_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_agency.sql ]]; then
    t405_again_log="$(mktemp -t evo-t405-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t405_again_log" 2>&1; then
      echo "migration 405 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a405_already_applied" "$t405_again_log"; then
      echo "a second apply of migration 405 failed for the wrong reason" >&2
      sed -n '1,60p' "$t405_again_log" >&2
      exit 1
    fi
    rm -f "$t405_again_log"
    photo_keys_agency_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_agency.sql </dev/null)"
    printf '%s\n' "$photo_keys_agency_log"
    if ! grep -q 'A405_UNIVERSITY_PHOTO_KEYS_AGENCY_SUITE_PASSED' <<<"$photo_keys_agency_log"; then
      echo "platform_university_photo_keys_agency.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Коды видов и групп документов дела» (migration 406, 07.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a406_already_applied), then the suite, insisting on its marker. The suite proves: the default lists keep labels, order
  # and groups and carry the codes; new cases get items with codes; old items get a kind code only for an exact label and a group
  # code only for an exact group label, nothing else changes; unknown codes are refused; the student reads the kind code in
  # requirement_key; the staff workspace reads kind_code and group_code. Equality with src/lib/portal/document-catalog.ts is the
  # end-of-chain check below.
  if [[ "$(basename "$migration")" == *_platform_document_kind_codes.sql ]]; then
    t406_again_log="$(mktemp -t evo-t406-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t406_again_log" 2>&1; then
      echo "migration 406 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a406_already_applied" "$t406_again_log"; then
      echo "a second apply of migration 406 failed for the wrong reason" >&2
      sed -n '1,60p' "$t406_again_log" >&2
      exit 1
    fi
    rm -f "$t406_again_log"
    document_kind_codes_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_kind_codes.sql </dev/null)"
    printf '%s\n' "$document_kind_codes_log"
    if ! grep -q 'A406_DOCUMENT_KIND_CODES_SUITE_PASSED' <<<"$document_kind_codes_log"; then
      echo "platform_document_kind_codes.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Команды пункта пишут коды вида и группы» (migration 407, 07.12.2026). Matched by name, not number. Right after it a second
  # apply refuses (a407_already_applied), then the suite, insisting on its marker. The suite proves: create and change write the
  # kind and group codes as sent; codes outside the catalog and a group code that does not name the group label are refused; a
  # call without codes (the web before 407) gets codes only for exact catalog labels and keeps the kind code while the label
  # stays; the answers keep their keys; the old signatures are gone and the new ones are open to authenticated only.
  if [[ "$(basename "$migration")" == *_platform_document_slot_codes_write.sql ]]; then
    t407_again_log="$(mktemp -t evo-t407-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t407_again_log" 2>&1; then
      echo "migration 407 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a407_already_applied" "$t407_again_log"; then
      echo "a second apply of migration 407 failed for the wrong reason" >&2
      sed -n '1,60p' "$t407_again_log" >&2
      exit 1
    fi
    rm -f "$t407_again_log"
    document_slot_codes_write_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_slot_codes_write.sql </dev/null)"
    printf '%s\n' "$document_slot_codes_write_log"
    if ! grep -q 'A407_DOCUMENT_SLOT_CODES_WRITE_SUITE_PASSED' <<<"$document_slot_codes_write_log"; then
      echo "platform_document_slot_codes_write.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Списки документов по умолчанию для Европы» (migration 408, 07.12.2026). Matched by name, not number. Right after it a second
  # apply refuses (a408_already_applied), then the suite, insisting on its marker. The suite proves: the four new kinds; a Europe
  # case with a portal gets the list of its target country (Italy, Czechia, Poland) with the 338 ids and codes; other countries,
  # cases without a portal and cases with an item get nothing; China keeps its list; the functions stay closed. Equality with
  # src/lib/portal/document-catalog.ts is the end-of-chain check below.
  if [[ "$(basename "$migration")" == *_platform_europe_document_checklists.sql ]]; then
    t408_again_log="$(mktemp -t evo-t408-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t408_again_log" 2>&1; then
      echo "migration 408 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a408_already_applied" "$t408_again_log"; then
      echo "a second apply of migration 408 failed for the wrong reason" >&2
      sed -n '1,60p' "$t408_again_log" >&2
      exit 1
    fi
    rm -f "$t408_again_log"
    europe_document_checklists_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_europe_document_checklists.sql </dev/null)"
    printf '%s\n' "$europe_document_checklists_log"
    if ! grep -q 'A408_EUROPE_DOCUMENT_CHECKLISTS_SUITE_PASSED' <<<"$europe_document_checklists_log"; then
      echo "platform_europe_document_checklists.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Группы документов по этапам» (migration 409, 07.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a409_already_applied), then the suite, insisting on its marker. The suite proves: six stage groups and the import
  # group; the pre-409 codes are gone and cannot be written; kinds and country lists carry stage groups with the same labels and
  # ids; the move rule; a new case gets its list in the stage groups; the move rule is closed. Equality with
  # src/lib/portal/document-catalog.ts is the end-of-chain check below.
  if [[ "$(basename "$migration")" == *_platform_document_stage_groups.sql ]]; then
    t409_again_log="$(mktemp -t evo-t409-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t409_again_log" 2>&1; then
      echo "migration 409 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a409_already_applied" "$t409_again_log"; then
      echo "a second apply of migration 409 failed for the wrong reason" >&2
      sed -n '1,60p' "$t409_again_log" >&2
      exit 1
    fi
    rm -f "$t409_again_log"
    document_stage_groups_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_document_stage_groups.sql </dev/null)"
    printf '%s\n' "$document_stage_groups_log"
    if ! grep -q 'A409_DOCUMENT_STAGE_GROUPS_SUITE_PASSED' <<<"$document_stage_groups_log"; then
      echo "platform_document_stage_groups.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «CEnT в документах Италии» (migration 451, 17.12.2026). Matched by name, not number. Right after it a second apply refuses
  # (a451_already_applied). The migration checks its own result (ten Italy items, CEnT tenth, other lists unchanged, function
  # closed); equality with src/lib/portal/document-catalog.ts is the end-of-chain check below.
  if [[ "$(basename "$migration")" == *_platform_italy_cent_document.sql ]]; then
    t451_again_log="$(mktemp -t evo-t451-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t451_again_log" 2>&1; then
      echo "migration 451 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a451_already_applied" "$t451_again_log"; then
      echo "a second apply of migration 451 failed for the wrong reason" >&2
      sed -n '1,60p' "$t451_again_log" >&2
      exit 1
    fi
    rm -f "$t451_again_log"
  fi
  # «Два рекомендательных письма» (migration 454, 18.12.2026). Matched by name, not number. Right after it a second apply refuses
  # (a454_already_applied). The migration checks its own result (two letters in every list, the old plural item gone from the
  # lists, both names known, function closed); equality with src/lib/portal/document-catalog.ts is the end-of-chain check below.
  if [[ "$(basename "$migration")" == *_platform_two_recommendation_letters.sql ]]; then
    t454_again_log="$(mktemp -t evo-t454-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t454_again_log" 2>&1; then
      echo "migration 454 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a454_already_applied" "$t454_again_log"; then
      echo "a second apply of migration 454 failed for the wrong reason" >&2
      sed -n '1,60p' "$t454_again_log" >&2
      exit 1
    fi
    rm -f "$t454_again_log"
  fi
  # «Аттестат, диплом и транскрипт отдельно во всех странах» (migration 455, 18.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a455_already_applied). The migration checks its own result; equality with the catalog is checked
  # at the end of the chain.
  if [[ "$(basename "$migration")" == *_platform_split_attestat_diploma_transcript.sql ]]; then
    t455_again_log="$(mktemp -t evo-t455-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t455_again_log" 2>&1; then
      echo "migration 455 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a455_already_applied" "$t455_again_log"; then
      echo "a second apply of migration 455 failed for the wrong reason" >&2
      sed -n '1,60p' "$t455_again_log" >&2
      exit 1
    fi
    rm -f "$t455_again_log"
  fi
  # «Список документов Чехии: анкета, чек, банк, согласие» (migration 502, 29.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a502_already_applied). The migration checks its own result; equality with the catalog is checked
  # at the end of the chain.
  if [[ "$(basename "$migration")" == *_platform_czech_document_checklist.sql ]]; then
    t502_again_log="$(mktemp -t evo-t502-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t502_again_log" 2>&1; then
      echo "migration 502 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a502_already_applied" "$t502_again_log"; then
      echo "a second apply of migration 502 failed for the wrong reason" >&2
      sed -n '1,60p' "$t502_again_log" >&2
      exit 1
    fi
    rm -f "$t502_again_log"
  fi
  # «Список документов Чехии: остальное из путеводителя» (migration 503, 29.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a503_already_applied). The migration checks its own result; equality with the catalog is checked
  # at the end of the chain.
  if [[ "$(basename "$migration")" == *_platform_czech_document_checklist_rest.sql ]]; then
    t503_again_log="$(mktemp -t evo-t503-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t503_again_log" 2>&1; then
      echo "migration 503 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a503_already_applied" "$t503_again_log"; then
      echo "a second apply of migration 503 failed for the wrong reason" >&2
      sed -n '1,60p' "$t503_again_log" >&2
      exit 1
    fi
    rm -f "$t503_again_log"
  fi
  # «Австрия и Германия в списке стран» (migration 452, 17.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a452_already_applied), then the suite, insisting on its marker: the DB list equals src/lib/study-countries.json,
  # the legacy site values drop Austria and Germany, free text knows both, the literals and the CHECK carry AT and DE.
  if [[ "$(basename "$migration")" == *_platform_austria_germany_countries.sql ]]; then
    t452_again_log="$(mktemp -t evo-t452-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t452_again_log" 2>&1; then
      echo "migration 452 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a452_already_applied" "$t452_again_log"; then
      echo "a second apply of migration 452 failed for the wrong reason" >&2
      sed -n '1,60p' "$t452_again_log" >&2
      exit 1
    fi
    rm -f "$t452_again_log"
    austria_germany_countries_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_austria_germany_countries.sql </dev/null)"
    printf '%s\n' "$austria_germany_countries_log"
    if ! grep -q 'A452_AUSTRIA_GERMANY_COUNTRIES_SUITE_PASSED' <<<"$austria_germany_countries_log"; then
      echo "platform_austria_germany_countries.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Добавить студента» → «Из лидов» (migration 412, 08.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a412_already_applied), then the suite, insisting on its marker: the search and the command (rights, idempotency,
  # a lead with a case, a lead without a sale, «Ждут куратора», the lead stays open and counts as handed off, nothing of sales
  # written). Then the race in two real sessions: A picks the lead and holds its transaction, B picks it with another
  # request and must wait on A's locks; after A commits B is refused with A's case in DETAIL and the lead has one case.
  if [[ "$(basename "$migration")" == *_platform_admissions_case_from_lead.sql ]]; then
    t412_again_log="$(mktemp -t evo-t412-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t412_again_log" 2>&1; then
      echo "migration 412 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a412_already_applied" "$t412_again_log"; then
      echo "a second apply of migration 412 failed for the wrong reason" >&2
      sed -n '1,60p' "$t412_again_log" >&2
      exit 1
    fi
    rm -f "$t412_again_log"
    case_from_lead_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_case_from_lead.sql </dev/null)"
    printf '%s\n' "$case_from_lead_log"
    if ! grep -q 'A412_ADMISSIONS_CASE_FROM_LEAD_SUITE_PASSED' <<<"$case_from_lead_log"; then
      echo "platform_admissions_case_from_lead.sql did not reach its PASSED marker" >&2
      exit 1
    fi
    if ! docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_case_from_lead_race_setup.sql </dev/null | grep -q 'A412_RACE_SETUP_DONE'; then
      echo "the 412 race setup failed" >&2
      exit 1
    fi
    t412_race_a_log="$(mktemp -t evo-t412-race-a.XXXXXX)"
    t412_race_b_log="$(mktemp -t evo-t412-race-b.XXXXXX)"
    node "$deadline_runner" 60000 docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v request=41100000-0000-4000-8000-000000005001 -v hold=4 \
      -f /workspace/supabase/tests/platform_admissions_case_from_lead_race_worker.sql \
      </dev/null >"$t412_race_a_log" 2>&1 &
    t412_race_a_pid=$!
    t412_race_ready=0
    for _ in {1..100}; do
      if [[ "$(docker exec "$container_name" psql -X -qAt -h 127.0.0.1 -U postgres -d "$test_database" \
        -c "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND classid = 0 AND objid = 410410001 AND granted" \
        2>/dev/null || true)" == "1" ]]; then
        t412_race_ready=1
        break
      fi
      sleep 0.1
    done
    if [[ "$t412_race_ready" != "1" ]]; then
      echo "412 race: worker A did not reach its hold" >&2
      cat "$t412_race_a_log" >&2
      exit 1
    fi
    node "$deadline_runner" 60000 docker exec "$container_name" \
      psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v request=41100000-0000-4000-8000-000000005002 -v hold=0 \
      -f /workspace/supabase/tests/platform_admissions_case_from_lead_race_worker.sql \
      </dev/null >"$t412_race_b_log" 2>&1 &
    t412_race_b_pid=$!
    t412_race_waited=0
    for _ in {1..30}; do
      if [[ "$(docker exec "$container_name" psql -X -qAt -h 127.0.0.1 -U postgres -d "$test_database" \
        -c "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%a412_worker%'" \
        2>/dev/null || true)" == "1" ]]; then
        t412_race_waited=1
        break
      fi
      sleep 0.1
    done
    if ! wait "$t412_race_a_pid" || ! wait "$t412_race_b_pid"; then
      echo "412 race: a worker failed" >&2
      cat "$t412_race_a_log" "$t412_race_b_log" >&2
      exit 1
    fi
    t412_case="$(sed -n 's/.*A412_RACE_RESULT=\([0-9a-f-]\{36\}\)$/\1/p' "$t412_race_a_log")"
    t412_cases="$(docker exec "$container_name" psql -X -qAt -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "SELECT count(*) FROM platform.student_cases c JOIN public.a412_race_state s ON c.canonical_lead_id = s.lead_id")"
    if [[ "$t412_race_waited" != "1" || -z "$t412_case" || "$t412_cases" != "1" ]] \
      || ! grep -Fq "A412_RACE_RESULT=admissions_direct_case_exists $t412_case" "$t412_race_b_log"; then
      echo "412 race failed: waited=$t412_race_waited case=$t412_case cases_on_lead=$t412_cases" >&2
      cat "$t412_race_a_log" "$t412_race_b_log" >&2
      exit 1
    fi
    docker exec "$container_name" psql -X -qAt -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -c "DROP TABLE public.a412_race_state" >/dev/null
    rm -f "$t412_race_a_log" "$t412_race_b_log"
    echo "A412_RACE_PASSED: two sessions on one lead, one case, the second refused with it"
  fi
  # «Удаление шаблонов ответов» (migration 413, 08.12.2026). Matched by name, not number. A second apply refuses
  # (a413_already_applied), then the suite, insisting on its marker: the table and functions are gone, the materials export and
  # search no longer read templates, the permission codes and audit allow-lists stay on purpose.
  if [[ "$(basename "$migration")" == *_platform_drop_reply_snippets.sql ]]; then
    t413_again_log="$(mktemp -t evo-t413-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t413_again_log" 2>&1; then
      echo "migration 413 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a413_already_applied" "$t413_again_log"; then
      echo "a second apply of migration 413 failed for the wrong reason" >&2
      sed -n '1,60p' "$t413_again_log" >&2
      exit 1
    fi
    rm -f "$t413_again_log"
    drop_reply_snippets_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_drop_reply_snippets.sql </dev/null)"
    printf '%s\n' "$drop_reply_snippets_log"
    if ! grep -q 'A413_DROP_REPLY_SNIPPETS_SUITE_PASSED' <<<"$drop_reply_snippets_log"; then
      echo "platform_drop_reply_snippets.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Удаление функции заметки передачи» (migration 414, 08.12.2026). Matched by name, not number. A second apply refuses
  # (a414_already_applied), then the suite, insisting on its marker: the function is gone, the live handoff functions stay.
  if [[ "$(basename "$migration")" == *_platform_drop_case_handoff_note.sql ]]; then
    t414_again_log="$(mktemp -t evo-t414-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t414_again_log" 2>&1; then
      echo "migration 414 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a414_already_applied" "$t414_again_log"; then
      echo "a second apply of migration 414 failed for the wrong reason" >&2
      sed -n '1,60p' "$t414_again_log" >&2
      exit 1
    fi
    rm -f "$t414_again_log"
    drop_case_handoff_note_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_drop_case_handoff_note.sql </dev/null)"
    printf '%s\n' "$drop_case_handoff_note_log"
    if ! grep -q 'A414_DROP_CASE_HANDOFF_NOTE_SUITE_PASSED' <<<"$drop_case_handoff_note_log"; then
      echo "platform_drop_case_handoff_note.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Полный номер в WhatsApp» (migration 415, 09.12.2026). Matched by name, not number. A second apply refuses
  # (a415_already_applied), then the suite, insisting on its marker: the whole number for a member who may read the
  # chat's client, the 278 mask for everyone else.
  if [[ "$(basename "$migration")" == *_platform_whatsapp_full_phone.sql ]]; then
    t415_again_log="$(mktemp -t evo-t415-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t415_again_log" 2>&1; then
      echo "migration 415 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a415_already_applied" "$t415_again_log"; then
      echo "a second apply of migration 415 failed for the wrong reason" >&2
      sed -n '1,60p' "$t415_again_log" >&2
      exit 1
    fi
    rm -f "$t415_again_log"
    whatsapp_full_phone_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_whatsapp_full_phone.sql </dev/null)"
    printf '%s\n' "$whatsapp_full_phone_log"
    if ! grep -q 'A415_WHATSAPP_FULL_PHONE_SUITE_PASSED' <<<"$whatsapp_full_phone_log"; then
      echo "platform_whatsapp_full_phone.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Полный номер везде» (migration 416, 09.12.2026). Matched by name, not number. A second apply refuses
  # (a416_already_applied), then the suite, insisting on its marker: WhatsApp chats (WAHA, Wazzup), the lead's calls,
  # the «Заявки» batch and the report's missed list carry the whole number for whoever already reads the row.
  if [[ "$(basename "$migration")" == *_platform_full_phone_everywhere.sql ]]; then
    t416_again_log="$(mktemp -t evo-t416-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t416_again_log" 2>&1; then
      echo "migration 416 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a416_already_applied" "$t416_again_log"; then
      echo "a second apply of migration 416 failed for the wrong reason" >&2
      sed -n '1,60p' "$t416_again_log" >&2
      exit 1
    fi
    rm -f "$t416_again_log"
    full_phone_everywhere_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_full_phone_everywhere.sql </dev/null)"
    printf '%s\n' "$full_phone_everywhere_log"
    if ! grep -q 'A416_FULL_PHONE_EVERYWHERE_SUITE_PASSED' <<<"$full_phone_everywhere_log"; then
      echo "platform_full_phone_everywhere.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Китайский» (migration 417, 09.12.2026). Matched by name, not number. A second apply refuses (a417_already_applied),
  # then the suite, insisting on its marker: who sees the section, strict writes, the link only for a signed-up student,
  # the lead rules of a sign-up, one active lesson, the Admin-only CRM list.
  if [[ "$(basename "$migration")" == *_platform_chinese_lesson.sql ]]; then
    t417_again_log="$(mktemp -t evo-t417-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t417_again_log" 2>&1; then
      echo "migration 417 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a417_already_applied" "$t417_again_log"; then
      echo "a second apply of migration 417 failed for the wrong reason" >&2
      sed -n '1,60p' "$t417_again_log" >&2
      exit 1
    fi
    rm -f "$t417_again_log"
    chinese_lesson_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_chinese_lesson.sql </dev/null)"
    printf '%s\n' "$chinese_lesson_log"
    if ! grep -q 'A417_CHINESE_LESSON_SUITE_PASSED' <<<"$chinese_lesson_log"; then
      echo "platform_chinese_lesson.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Полный номер в задачах» (migration 418, 09.12.2026). Matched by name, not number. A second apply refuses
  # (a418_already_applied), then the suite, insisting on its marker: the task lead readers carry the client's phone for
  # whoever already reads the lead, and nobody else.
  if [[ "$(basename "$migration")" == *_platform_task_full_phone.sql ]]; then
    t418_again_log="$(mktemp -t evo-t418-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t418_again_log" 2>&1; then
      echo "migration 418 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a418_already_applied" "$t418_again_log"; then
      echo "a second apply of migration 418 failed for the wrong reason" >&2
      sed -n '1,60p' "$t418_again_log" >&2
      exit 1
    fi
    rm -f "$t418_again_log"
    task_full_phone_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_task_full_phone.sql </dev/null)"
    printf '%s\n' "$task_full_phone_log"
    if ! grep -q 'A418_TASK_FULL_PHONE_SUITE_PASSED' <<<"$task_full_phone_log"; then
      echo "platform_task_full_phone.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Заявки» видят лидов «Китайский: урок» (migration 419, 09.12.2026). Matched by name. A second apply refuses
  # (a419_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_requests_chinese_lesson.sql ]]; then
    t419_again_log="$(mktemp -t evo-t419-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t419_again_log" 2>&1; then
      echo "migration 419 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a419_already_applied" "$t419_again_log"; then
      echo "a second apply of migration 419 failed for the wrong reason" >&2
      sed -n '1,60p' "$t419_again_log" >&2
      exit 1
    fi
    rm -f "$t419_again_log"
    chinese_requests_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_chinese_lesson_requests.sql </dev/null)"
    printf '%s\n' "$chinese_requests_log"
    if ! grep -q 'A419_CHINESE_LESSON_REQUESTS_SUITE_PASSED' <<<"$chinese_requests_log"; then
      echo "platform_chinese_lesson_requests.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Записи уроков» (migration 422, 10.12.2026). Matched by name. A second apply refuses (a422_already_applied), then the
  # suite, insisting on its marker: Admin-only add and remove, strict writes, recordings for every student who sees the
  # section, newest first, the 417 payload keys unchanged, the posture.
  if [[ "$(basename "$migration")" == *_platform_chinese_lesson_recordings.sql ]]; then
    t422_again_log="$(mktemp -t evo-t422-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t422_again_log" 2>&1; then
      echo "migration 422 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a422_already_applied" "$t422_again_log"; then
      echo "a second apply of migration 422 failed for the wrong reason" >&2
      sed -n '1,60p' "$t422_again_log" >&2
      exit 1
    fi
    rm -f "$t422_again_log"
    chinese_recordings_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_chinese_lesson_recordings.sql </dev/null)"
    printf '%s\n' "$chinese_recordings_log"
    if ! grep -q 'A422_CHINESE_LESSON_RECORDINGS_SUITE_PASSED' <<<"$chinese_recordings_log"; then
      echo "platform_chinese_lesson_recordings.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Отчёт продаж»: одно правило месяца и курс EVO (migration 427, 11.12.2026). Matched by name. A second apply refuses
  # (a427_already_applied), then the suite, insisting on its marker: the month by sale date (list = «Продажи» + refusals),
  # the undated slice, the archive, the order; the rates read by register readers, set only by target managers, strictly.
  if [[ "$(basename "$migration")" == *_platform_sales_report_sale_month_and_rate.sql ]]; then
    t427_again_log="$(mktemp -t evo-t427-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t427_again_log" 2>&1; then
      echo "migration 427 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a427_already_applied" "$t427_again_log"; then
      echo "a second apply of migration 427 failed for the wrong reason" >&2
      sed -n '1,60p' "$t427_again_log" >&2
      exit 1
    fi
    rm -f "$t427_again_log"
    sales_month_rate_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_report_sale_month_and_rate.sql </dev/null)"
    printf '%s\n' "$sales_month_rate_log"
    if ! grep -q 'SMR_SALES_MONTH_RATE_SUITE_PASSED' <<<"$sales_month_rate_log"; then
      echo "platform_sales_report_sale_month_and_rate.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Долги студентов» по курсу EVO (migration 430, владелец 11.12.2026). Matched by name, not number. A second apply refuses
  # (a430_already_applied), then the suite: the contract of student_debts_v1 stays, a payment in another currency counts on its own fee
  # converted by the EVO rate, without a rate it is not subtracted and flagged; insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_student_debts_evo_rate.sql ]]; then
    t430_again_log="$(mktemp -t evo-t430-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t430_again_log" 2>&1; then
      echo "migration 430 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a430_already_applied" "$t430_again_log"; then
      echo "a second apply of migration 430 failed for the wrong reason" >&2
      sed -n '1,60p' "$t430_again_log" >&2
      exit 1
    fi
    rm -f "$t430_again_log"
    student_debts_rate_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_debts_evo_rate.sql </dev/null)"
    printf '%s\n' "$student_debts_rate_log"
    if ! grep -q 'A430_STUDENT_DEBTS_RATE_SUITE_PASSED' <<<"$student_debts_rate_log"; then
      echo "platform_student_debts_evo_rate.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Долги студентов» из двух источников (migration 436, 11.12.2026). Matched by name. A second apply refuses
  # (a436_already_applied), then the suite, insisting on its marker: one student = one row in the contract currency, a sale and its
  # case counted once (lead, phone, name), sales without a case, the EVO rate, access and posture.
  if [[ "$(basename "$migration")" == *_platform_student_debts_both_sources.sql ]]; then
    t436_again_log="$(mktemp -t evo-t433-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t436_again_log" 2>&1; then
      echo "migration 436 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a436_already_applied" "$t436_again_log"; then
      echo "a second apply of migration 436 failed for the wrong reason" >&2
      sed -n '1,60p' "$t436_again_log" >&2
      exit 1
    fi
    rm -f "$t436_again_log"
    student_debts_both_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_debts_both_sources.sql </dev/null)"
    printf '%s\n' "$student_debts_both_log"
    if ! grep -q 'A436_STUDENT_DEBTS_BOTH_SOURCES_SUITE_PASSED' <<<"$student_debts_both_log"; then
      echo "platform_student_debts_both_sources.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «События CRM в ленте чата» (migration 432, 11.12.2026). Matched by name. A second apply refuses (a432_already_applied), then
  # the suite, insisting on its marker: the five event kinds of one lead from the existing journals, the time window and the 200
  # cap, no leak across organizations, memberships or unknown leads, and the posture of the definer and its invoker wrapper.
  if [[ "$(basename "$migration")" == *_platform_lead_timeline_events.sql ]]; then
    t432_again_log="$(mktemp -t evo-t432-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t432_again_log" 2>&1; then
      echo "migration 432 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a432_already_applied" "$t432_again_log"; then
      echo "a second apply of migration 432 failed for the wrong reason" >&2
      sed -n '1,60p' "$t432_again_log" >&2
      exit 1
    fi
    rm -f "$t432_again_log"
    lead_timeline_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_timeline_events.sql </dev/null)"
    printf '%s\n' "$lead_timeline_log"
    if ! grep -q 'A432_LEAD_TIMELINE_EVENTS_SUITE_PASSED' <<<"$lead_timeline_log"; then
      echo "platform_lead_timeline_events.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Результат выполненной задачи в ленте лида» (migration 471, 26.12.2026). Matched by name: the suite completes a task with
  # the real command and reads the result back from the lead timeline; no result without one, nothing for another organization.
  if [[ "$(basename "$migration")" == *_platform_lead_timeline_task_result.sql ]]; then
    lead_task_result_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_timeline_task_result.sql </dev/null)"
    printf '%s\n' "$lead_task_result_log"
    if ! grep -q 'A471_LEAD_TIMELINE_TASK_RESULT_SUITE_PASSED' <<<"$lead_task_result_log"; then
      echo "platform_lead_timeline_task_result.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Причина передачи лида в ленте» (migration 518, проверка CRM 31.12.2026, п. 16). Matched by name: a second apply refuses
  # (a518_already_applied), then the suite hands a lead over with the real command and reads the reason back from the timeline.
  if [[ "$(basename "$migration")" == *_platform_lead_timeline_owner_reason.sql ]]; then
    t518_again_log="$(mktemp -t evo-t518-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t518_again_log" 2>&1; then
      echo "migration 518 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a518_already_applied" "$t518_again_log"; then
      echo "a second apply of migration 518 failed for the wrong reason" >&2
      sed -n '1,60p' "$t518_again_log" >&2
      exit 1
    fi
    rm -f "$t518_again_log"
    lead_owner_reason_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_timeline_owner_reason.sql </dev/null)"
    printf '%s\n' "$lead_owner_reason_log"
    if ! grep -q 'A518_LEAD_TIMELINE_OWNER_REASON_SUITE_PASSED' <<<"$lead_owner_reason_log"; then
      echo "platform_lead_timeline_owner_reason.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Вложения WhatsApp продаж из Wazzup» (migration 423, владелец 10.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a423_already_applied), then the suite, insisting on its marker. The suite proves: the posture of the
  # claim / finish functions and the closed enqueue helper; the queue (only projected Wazzup media with a file link and inside two
  # days, one item per message, leases, retry and terminal); the finish (the exact Storage object with the same size and type, stale
  # attempts refused, neutral descriptor on failure); and that the existing staff page, grant and signing authorisation serve the
  # archived item without exposing the link or the Storage name.
  if [[ "$(basename "$migration")" == *_platform_wazzup_media.sql ]]; then
    t423_again_log="$(mktemp -t evo-t423-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t423_again_log" 2>&1; then
      echo "migration 423 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a423_already_applied" "$t423_again_log"; then
      echo "a second apply of migration 423 failed for the wrong reason" >&2
      sed -n '1,60p' "$t423_again_log" >&2
      exit 1
    fi
    rm -f "$t423_again_log"
    wazzup_media_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_media.sql </dev/null)"
    printf '%s\n' "$wazzup_media_log"
    if ! grep -q 'A423_WAZZUP_MEDIA_SUITE_PASSED' <<<"$wazzup_media_log"; then
      echo "platform_wazzup_media.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ответ сотрудника из CRM через Wazzup» (migration 424, 10.12.2026). Matched by name. IMMEDIATELY BEFORE the ordinary apply the
  # migration must refuse with a424_anchor_drift, inside a transaction that the failure rolls back, for each of the six functions
  # it replaces when that function is edited after its own migration (the md5 pre-image anchors; the edit is a comment placed
  # right after the body's opening delimiter). A second apply refuses (a424_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_wazzup_send.sql ]]; then
    t424_again_log="$(mktemp -t evo-t424-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t424_again_log" 2>&1; then
      echo "migration 424 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a424_already_applied" "$t424_again_log"; then
      echo "a second apply of migration 424 failed for the wrong reason" >&2
      sed -n '1,60p' "$t424_again_log" >&2
      exit 1
    fi
    rm -f "$t424_again_log"
    wazzup_send_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_send.sql </dev/null)"
    printf '%s\n' "$wazzup_send_log"
    if ! grep -q 'A424_WAZZUP_SEND_SUITE_PASSED' <<<"$wazzup_send_log"; then
      echo "platform_wazzup_send.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Вложения Wazzup у сообщений на проверке» (migration 425, владелец 10.12.2026). Matched by name. A second apply refuses
  # (a425_already_applied), then the suite: a needs_review message that is already in the chat is queued like a projected one,
  # an event without a message and a failed event are not, the helper stays closed.
  if [[ "$(basename "$migration")" == *_platform_wazzup_media_review_messages.sql ]]; then
    t425_again_log="$(mktemp -t evo-t425-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t425_again_log" 2>&1; then
      echo "migration 425 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a425_already_applied" "$t425_again_log"; then
      echo "a second apply of migration 425 failed for the wrong reason" >&2
      sed -n '1,60p' "$t425_again_log" >&2
      exit 1
    fi
    rm -f "$t425_again_log"
    wazzup_media_review_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_media_review.sql </dev/null)"
    printf '%s\n' "$wazzup_media_review_log"
    if ! grep -q 'A425_WAZZUP_MEDIA_REVIEW_SUITE_PASSED' <<<"$wazzup_media_review_log"; then
      echo "platform_wazzup_media_review.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключи фото карточек Китая, второй заход» (migration 426, 10.12.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content` by the keys of the second China photo slice: right after it a second apply
  # refuses (a426_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_china_2.sql ]]; then
    t426_again_log="$(mktemp -t evo-t426-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t426_again_log" 2>&1; then
      echo "migration 426 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a426_already_applied" "$t426_again_log"; then
      echo "a second apply of migration 426 failed for the wrong reason" >&2
      sed -n '1,60p' "$t426_again_log" >&2
      exit 1
    fi
    rm -f "$t426_again_log"
    photo_keys_china_2_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_china_2.sql </dev/null)"
    printf '%s\n' "$photo_keys_china_2_log"
    if ! grep -q 'A426_UNIVERSITY_PHOTO_KEYS_CHINA_2_SUITE_PASSED' <<<"$photo_keys_china_2_log"; then
      echo "platform_university_photo_keys_china_2.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключ фото карточки Китая, третий заход» (migration 428, 11.12.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content` by the key of the third China photo slice: right after it a second apply
  # refuses (a428_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_china_3.sql ]]; then
    t428_again_log="$(mktemp -t evo-t428-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t428_again_log" 2>&1; then
      echo "migration 428 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a428_already_applied" "$t428_again_log"; then
      echo "a second apply of migration 428 failed for the wrong reason" >&2
      sed -n '1,60p' "$t428_again_log" >&2
      exit 1
    fi
    rm -f "$t428_again_log"
    photo_keys_china_3_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_china_3.sql </dev/null)"
    printf '%s\n' "$photo_keys_china_3_log"
    if ! grep -q 'A428_UNIVERSITY_PHOTO_KEYS_CHINA_3_SUITE_PASSED' <<<"$photo_keys_china_3_log"; then
      echo "platform_university_photo_keys_china_3.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключ фото карточки Китая, четвёртый заход» (migration 441, 11.12.2026). Matched by name, not number. The migration widens the
  # photoKey allow-list of `valid_university_content` by the key of the fourth China photo slice: right after it a second apply
  # refuses (a441_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_china_4.sql ]]; then
    t441_again_log="$(mktemp -t evo-t441-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t441_again_log" 2>&1; then
      echo "migration 441 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a441_already_applied" "$t441_again_log"; then
      echo "a second apply of migration 441 failed for the wrong reason" >&2
      sed -n '1,60p' "$t441_again_log" >&2
      exit 1
    fi
    rm -f "$t441_again_log"
    photo_keys_china_4_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_china_4.sql </dev/null)"
    printf '%s\n' "$photo_keys_china_4_log"
    if ! grep -q 'A441_UNIVERSITY_PHOTO_KEYS_CHINA_4_SUITE_PASSED' <<<"$photo_keys_china_4_log"; then
      echo "platform_university_photo_keys_china_4.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Ключи фото пяти карточек каталога» (migration 500, 29.12.2026). Matched by name, not number. Right after it a second apply
  # refuses (a500_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_photo_keys_catalog_103.sql ]]; then
    t500_again_log="$(mktemp -t evo-t500-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t500_again_log" 2>&1; then
      echo "migration 500 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a500_already_applied" "$t500_again_log"; then
      echo "a second apply of migration 500 failed for the wrong reason" >&2
      sed -n '1,60p' "$t500_again_log" >&2
      exit 1
    fi
    rm -f "$t500_again_log"
    photo_keys_catalog_103_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_photo_keys_catalog_103.sql </dev/null)"
    printf '%s\n' "$photo_keys_catalog_103_log"
    if ! grep -q 'A500_UNIVERSITY_PHOTO_KEYS_CATALOG_103_SUITE_PASSED' <<<"$photo_keys_catalog_103_log"; then
      echo "platform_university_photo_keys_catalog_103.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Все исходящие WhatsApp видны в чате» (migration 429, владелец 11.12.2026). Matched by name. A second apply refuses
  # (a429_already_applied), then the suite on the seed above: the hidden replies are outgoing messages in order, the chat is
  # answered, the reply without a conversation waits, the amoCRM file is queued, a new reply projects, the helper stays closed.
  if [[ "$(basename "$migration")" == *_platform_wazzup_show_all_echoes.sql ]]; then
    t429_again_log="$(mktemp -t evo-t429-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t429_again_log" 2>&1; then
      echo "migration 429 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a429_already_applied" "$t429_again_log"; then
      echo "a second apply of migration 429 failed for the wrong reason" >&2
      sed -n '1,60p' "$t429_again_log" >&2
      exit 1
    fi
    rm -f "$t429_again_log"
    wazzup_show_all_echoes_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_show_all_echoes.sql </dev/null)"
    printf '%s\n' "$wazzup_show_all_echoes_log"
    if ! grep -q 'A429_WAZZUP_SHOW_ALL_ECHOES_SUITE_PASSED' <<<"$wazzup_show_all_echoes_log"; then
      echo "platform_wazzup_show_all_echoes.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Поиск чата по тексту сообщения» (migration 431, владелец 11.12.2026). Matched by name, not number. A second apply refuses
  # (a431_already_applied), then the suite: the trigram index, the reader's contract, behaviour, record scope, limits, refusals.
  if [[ "$(basename "$migration")" == *_platform_inbox_message_search.sql ]]; then
    t431_again_log="$(mktemp -t evo-t431-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t431_again_log" 2>&1; then
      echo "migration 431 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a431_already_applied" "$t431_again_log"; then
      echo "a second apply of migration 431 failed for the wrong reason" >&2
      sed -n '1,60p' "$t431_again_log" >&2
      exit 1
    fi
    rm -f "$t431_again_log"
    inbox_message_search_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_message_search.sql </dev/null)"
    printf '%s\n' "$inbox_message_search_log"
    if ! grep -q 'N431_INBOX_MESSAGE_SEARCH_SUITE_PASSED' <<<"$inbox_message_search_log"; then
      echo "platform_inbox_message_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Быстрые ответы» для «/» в поле ответа WhatsApp (migration 433, владелец 11.12.2026). Matched by name, not number. Right after it
  # a second apply refuses (a433_already_applied), then the suite, insisting on its marker: the folder seeded once per organization
  # with an admin, direct short pages only, the right behind /inbox, refusals (member without it, other organization, anon,
  # service_role), the folder found by its code after a rename.
  if [[ "$(basename "$migration")" == *_platform_inbox_quick_replies.sql ]]; then
    t433_again_log="$(mktemp -t evo-t433-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t433_again_log" 2>&1; then
      echo "migration 433 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a433_already_applied" "$t433_again_log"; then
      echo "a second apply of migration 433 failed for the wrong reason" >&2
      sed -n '1,60p' "$t433_again_log" >&2
      exit 1
    fi
    rm -f "$t433_again_log"
    inbox_quick_replies_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_quick_replies.sql </dev/null)"
    printf '%s\n' "$inbox_quick_replies_log"
    if ! grep -q 'A433_INBOX_QUICK_REPLIES_SUITE_PASSED' <<<"$inbox_quick_replies_log"; then
      echo "platform_inbox_quick_replies.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Присутствие в диалоге WhatsApp» (migration 434, 11.12.2026). Matched by name, not number. Realtime Presence on
  # inbox:<org>:<conversation> is authorized by the database; the suite proves who may join and insists on its marker.
  if [[ "$(basename "$migration")" == *_platform_inbox_presence_channel.sql ]]; then
    inbox_presence_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_presence.sql </dev/null)"
    printf '%s\n' "$inbox_presence_log"
    if ! grep -q 'P434_INBOX_PRESENCE_SUITE_PASSED' <<<"$inbox_presence_log"; then
      echo "platform_inbox_presence.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Поиск по сообщениям Командного чата» (migration 435, владелец 11.12.2026). Matched by name, not number. A second apply
  # refuses (a435_already_applied), then the suite: the trigram index, the readers' contract, behaviour, channel scope, limits.
  if [[ "$(basename "$migration")" == *_platform_team_chat_message_search.sql ]]; then
    t435_again_log="$(mktemp -t evo-t435-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t435_again_log" 2>&1; then
      echo "migration 435 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a435_already_applied" "$t435_again_log"; then
      echo "a second apply of migration 435 failed for the wrong reason" >&2
      sed -n '1,60p' "$t435_again_log" >&2
      exit 1
    fi
    rm -f "$t435_again_log"
    team_chat_message_search_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_team_chat_message_search.sql </dev/null)"
    printf '%s\n' "$team_chat_message_search_log"
    if ! grep -q 'N435_TEAM_CHAT_MESSAGE_SEARCH_SUITE_PASSED' <<<"$team_chat_message_search_log"; then
      echo "platform_team_chat_message_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Вложения и голосовые Командного чата» (migration 437, владелец 11.12.2026). Matched by name, not number. Right after it a
  # second apply refuses (a437_already_applied), then the suite, insisting on its marker. The suite proves: members of a channel
  # reserve, attach and read; people outside it get 42501; the size, type, kind and duration limits; the three-step upload
  # (service_role-only confirm); own-and-unattached attachments only; deleted messages hide their files; the posture.
  if [[ "$(basename "$migration")" == *_platform_team_chat_attachments.sql ]]; then
    t437_again_log="$(mktemp -t evo-t437-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t437_again_log" 2>&1; then
      echo "migration 437 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a437_already_applied" "$t437_again_log"; then
      echo "a second apply of migration 437 failed for the wrong reason" >&2
      sed -n '1,60p' "$t437_again_log" >&2
      exit 1
    fi
    rm -f "$t437_again_log"
    team_chat_attachments_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_team_chat_attachments.sql </dev/null)"
    printf '%s\n' "$team_chat_attachments_log"
    if ! grep -q 'A437_TEAM_CHAT_ATTACHMENTS_SUITE_PASSED' <<<"$team_chat_attachments_log"; then
      echo "platform_team_chat_attachments.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Начало последнего сообщения в списке WhatsApp» (migration 438, 11.12.2026). Matched by name, not number. Additive: the
  # queue reader is untouched. Right after it a second apply refuses (a438_already_applied), then the suite, insisting on
  # its marker: the same «last message» as the queue reader, the excerpt and media kind, access and refusals.
  if [[ "$(basename "$migration")" == *_platform_inbox_last_message_preview.sql ]]; then
    t438_again_log="$(mktemp -t evo-t438-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t438_again_log" 2>&1; then
      echo "migration 438 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a438_already_applied" "$t438_again_log"; then
      echo "a second apply of migration 438 failed for the wrong reason" >&2
      sed -n '1,60p' "$t438_again_log" >&2
      exit 1
    fi
    rm -f "$t438_again_log"
    inbox_last_message_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_last_message_preview.sql </dev/null)"
    printf '%s\n' "$inbox_last_message_log"
    if ! grep -q 'A438_INBOX_LAST_MESSAGE_PREVIEW_SUITE_PASSED' <<<"$inbox_last_message_log"; then
      echo "platform_inbox_last_message_preview.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Мои» в списке WhatsApp (migration 440, владелец 11.12.2026). Matched by name, not number. A second apply refuses
  # (a440_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_inbox_mine_filter.sql ]]; then
    t440_again_log="$(mktemp -t evo-t440-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t440_again_log" 2>&1; then
      echo "migration 440 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a440_already_applied" "$t440_again_log"; then
      echo "a second apply of migration 440 failed for the wrong reason" >&2
      sed -n '1,60p' "$t440_again_log" >&2
      exit 1
    fi
    rm -f "$t440_again_log"
    inbox_mine_filter_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_mine_filter.sql </dev/null)"
    printf '%s\n' "$inbox_mine_filter_log"
    if ! grep -q 'A440_INBOX_MINE_FILTER_SUITE_PASSED' <<<"$inbox_mine_filter_log"; then
      echo "platform_inbox_mine_filter.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # 508: «Мои» is the chats of the caller's leads, not the chat's intake owner. A second apply refuses (a508_already_applied),
  # then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_inbox_mine_by_lead_owner.sql ]]; then
    t508_again_log="$(mktemp -t evo-t508-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t508_again_log" 2>&1; then
      echo "migration 508 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a508_already_applied" "$t508_again_log"; then
      echo "a second apply of migration 508 failed for the wrong reason" >&2
      sed -n '1,60p' "$t508_again_log" >&2
      exit 1
    fi
    rm -f "$t508_again_log"
    inbox_mine_by_lead_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_mine_by_lead_owner.sql </dev/null)"
    printf '%s\n' "$inbox_mine_by_lead_log"
    if ! grep -q 'A508_INBOX_MINE_BY_LEAD_SUITE_PASSED' <<<"$inbox_mine_by_lead_log"; then
      echo "platform_inbox_mine_by_lead_owner.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Быстрые ответы» для «/» в поле ответа «Переписки» (migration 442, владелец 11.12.2026). Matched by name, not number. A second
  # apply refuses (a442_already_applied), then the suite: the same folder as 433, readable with case.read.full or
  # communication.read.full, refusals (no right, student, other organization, anon, service_role).
  if [[ "$(basename "$migration")" == *_platform_case_chat_quick_replies.sql ]]; then
    t442_again_log="$(mktemp -t evo-t442-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t442_again_log" 2>&1; then
      echo "migration 442 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a442_already_applied" "$t442_again_log"; then
      echo "a second apply of migration 442 failed for the wrong reason" >&2
      sed -n '1,60p' "$t442_again_log" >&2
      exit 1
    fi
    rm -f "$t442_again_log"
    case_chat_quick_replies_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat_quick_replies.sql </dev/null)"
    printf '%s\n' "$case_chat_quick_replies_log"
    if ! grep -q 'A442_CASE_CHAT_QUICK_REPLIES_SUITE_PASSED' <<<"$case_chat_quick_replies_log"; then
      echo "platform_case_chat_quick_replies.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Поиск по тексту сообщения в «Переписке»» (migration 443, владелец 11.12.2026). Matched by name, not number. A second apply
  # refuses (a443_already_applied), then the suite: the trigram index, the reader's contract, scope (own cases, closed and
  # other organizations excluded), limits, refusals; it insists on its marker.
  if [[ "$(basename "$migration")" == *_platform_case_chat_message_search.sql ]]; then
    t443_again_log="$(mktemp -t evo-t443-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t443_again_log" 2>&1; then
      echo "migration 443 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a443_already_applied" "$t443_again_log"; then
      echo "a second apply of migration 443 failed for the wrong reason" >&2
      sed -n '1,60p' "$t443_again_log" >&2
      exit 1
    fi
    rm -f "$t443_again_log"
    case_chat_message_search_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat_message_search.sql </dev/null)"
    printf '%s\n' "$case_chat_message_search_log"
    if ! grep -q 'A443_CASE_CHAT_MESSAGE_SEARCH_SUITE_PASSED' <<<"$case_chat_message_search_log"; then
      echo "platform_case_chat_message_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Список тегов без числа дел» (migration 444, владелец 14.12.2026). Matched by name, not number. A second apply refuses
  # (a444_already_applied), then the suite: posture unchanged, every tag of the organization as {id, name} by name, refusals
  # for a student and another organization; it insists on its marker.
  if [[ "$(basename "$migration")" == *_platform_case_tags_without_counts.sql ]]; then
    t444_again_log="$(mktemp -t evo-t444-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t444_again_log" 2>&1; then
      echo "migration 444 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a444_already_applied" "$t444_again_log"; then
      echo "a second apply of migration 444 failed for the wrong reason" >&2
      sed -n '1,60p' "$t444_again_log" >&2
      exit 1
    fi
    rm -f "$t444_again_log"
    case_tags_without_counts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_tags_without_counts.sql </dev/null)"
    printf '%s\n' "$case_tags_without_counts_log"
    if ! grep -q 'A444_CASE_TAGS_WITHOUT_COUNTS_SUITE_PASSED' <<<"$case_tags_without_counts_log"; then
      echo "platform_case_tags_without_counts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Получено за месяц» из дел и «Отчёта продаж» (migration 445, владелец 14.12.2026). Matched by name. A second apply refuses
  # (a445_already_applied), then the suite, insisting on its marker: the month's money per currency, a sale and its case counted
  # once as the larger record, sales without a case, month edges in Bishkek time, access and posture of the read and its helper.
  if [[ "$(basename "$migration")" == *_platform_month_received_both_sources.sql ]]; then
    t445_again_log="$(mktemp -t evo-t445-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t445_again_log" 2>&1; then
      echo "migration 445 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a445_already_applied" "$t445_again_log"; then
      echo "a second apply of migration 445 failed for the wrong reason" >&2
      sed -n '1,60p' "$t445_again_log" >&2
      exit 1
    fi
    rm -f "$t445_again_log"
    month_received_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_month_received_both_sources.sql </dev/null)"
    printf '%s\n' "$month_received_log"
    if ! grep -q 'A445_MONTH_RECEIVED_BOTH_SOURCES_SUITE_PASSED' <<<"$month_received_log"; then
      echo "platform_month_received_both_sources.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Получено за месяц» по дате продажи (migration 446, 14.12.2026). Matched by name. A second apply refuses (a446_already_applied),
  # then the suite, insisting on its marker: a sale's payment lives in the month of its sale date, not its report month; undated
  # sales are in no month; the rest of 445 unchanged.
  if [[ "$(basename "$migration")" == *_platform_month_received_sale_date.sql ]]; then
    t446_again_log="$(mktemp -t evo-t446-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t446_again_log" 2>&1; then
      echo "migration 446 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a446_already_applied" "$t446_again_log"; then
      echo "a second apply of migration 446 failed for the wrong reason" >&2
      sed -n '1,60p' "$t446_again_log" >&2
      exit 1
    fi
    rm -f "$t446_again_log"
    month_received_date_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_month_received_sale_date.sql </dev/null)"
    printf '%s\n' "$month_received_date_log"
    if ! grep -q 'A446_MONTH_RECEIVED_SALE_DATE_SUITE_PASSED' <<<"$month_received_date_log"; then
      echo "platform_month_received_sale_date.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Word (.docx) в документах студента (migration 447, 15.12.2026). Matched by name. A second apply refuses (a447_already_applied),
  # then the suite, insisting on its marker: the bucket and both CHECKs list PDF/JPEG/PNG/.docx, a .docx goes through the real
  # reserve + finalize, GIF and old .doc are refused, the application file shape takes .docx, recognition still skips Word.
  if [[ "$(basename "$migration")" == *_platform_student_documents_word.sql ]]; then
    t447_again_log="$(mktemp -t evo-t447-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t447_again_log" 2>&1; then
      echo "migration 447 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a447_already_applied" "$t447_again_log"; then
      echo "a second apply of migration 447 failed for the wrong reason" >&2
      sed -n '1,60p' "$t447_again_log" >&2
      exit 1
    fi
    rm -f "$t447_again_log"
    student_documents_word_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_documents_word.sql </dev/null)"
    printf '%s\n' "$student_documents_word_log"
    if ! grep -q 'A447_STUDENT_DOCUMENTS_WORD_SUITE_PASSED' <<<"$student_documents_word_log"; then
      echo "platform_student_documents_word.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Перезвонить»: маршрутизация к менеджеру продаж, закрытие при контакте, срок семь дней и разовая чистка
  # (migration 448, 16.12.2026). Matched by name. A second apply refuses (a448_already_applied), then the suite, insisting on its
  # marker: a real sales manager (not the system admin) gets ownerless callbacks, a staff message or a lead leaving the open state
  # closes the task, an old task is cancelled as stale, the cleanup moves admin tasks to the manager.
  if [[ "$(basename "$migration")" == *_platform_callback_tasks_cleanup.sql ]]; then
    t448_again_log="$(mktemp -t evo-t448-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t448_again_log" 2>&1; then
      echo "migration 448 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a448_already_applied" "$t448_again_log"; then
      echo "a second apply of migration 448 failed for the wrong reason" >&2
      sed -n '1,60p' "$t448_again_log" >&2
      exit 1
    fi
    rm -f "$t448_again_log"
    callback_cleanup_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_callback_tasks_cleanup.sql </dev/null)"
    printf '%s\n' "$callback_cleanup_log"
    if ! grep -q 'A448_CALLBACK_TASKS_CLEANUP_SUITE_PASSED' <<<"$callback_cleanup_log"; then
      echo "platform_callback_tasks_cleanup.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # notify_staff пишет уведомление, а не задачу (migration 449, 16.12.2026). Matched by name. A second apply refuses (a449_already_applied),
  # then the suite, insisting on its marker: one ai_notice per recipient and no staff task, the bell shows it, the cleanup cancels only
  # the open tasks that notify_staff made (found by the audit trail) and stays quiet.
  if [[ "$(basename "$migration")" == *_platform_ai_notify_staff_notification.sql ]]; then
    t449_again_log="$(mktemp -t evo-t449-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t449_again_log" 2>&1; then
      echo "migration 449 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a449_already_applied" "$t449_again_log"; then
      echo "a second apply of migration 449 failed for the wrong reason" >&2
      sed -n '1,60p' "$t449_again_log" >&2
      exit 1
    fi
    rm -f "$t449_again_log"
    ai_notify_staff_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_notify_staff_notification.sql </dev/null)"
    printf '%s\n' "$ai_notify_staff_log"
    if ! grep -q 'A449_AI_NOTIFY_STAFF_SUITE_PASSED' <<<"$ai_notify_staff_log"; then
      echo "platform_ai_notify_staff_notification.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Следующий шаг» дела — задача (migration 450, 16.12.2026). Matched by name. A second apply refuses (a450_already_applied),
  # then the suite, insisting on its marker: the step makes, updates and cancels one task, a closed task clears the step, the
  # overdue flag comes from tasks only, the deadline watch makes tasks for application deadlines within 7 days.
  if [[ "$(basename "$migration")" == *_platform_case_step_is_task.sql ]]; then
    t450_again_log="$(mktemp -t evo-t450-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t450_again_log" 2>&1; then
      echo "migration 450 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a450_already_applied" "$t450_again_log"; then
      echo "a second apply of migration 450 failed for the wrong reason" >&2
      sed -n '1,60p' "$t450_again_log" >&2
      exit 1
    fi
    rm -f "$t450_again_log"
    case_step_task_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_step_is_task.sql </dev/null)"
    printf '%s\n' "$case_step_task_log"
    if ! grep -q 'A450_CASE_STEP_IS_TASK_SUITE_PASSED' <<<"$case_step_task_log"; then
      echo "platform_case_step_is_task.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Портал студенту открывает любой куратор, который видит дело» (migration 453, 18.12.2026). Matched by name. A second apply
  # refuses (a453_already_applied), then the suite, insisting on its marker: a curator who reads a case he does not curate
  # sees its cabinet, opens its portal and resets the password; a curator who cannot read it, a seller, anon and the service
  # are refused; both rules stay closed to the API roles.
  if [[ "$(basename "$migration")" == *_platform_any_curator_student_portal.sql ]]; then
    t453_again_log="$(mktemp -t evo-t453-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t453_again_log" 2>&1; then
      echo "migration 453 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a453_already_applied" "$t453_again_log"; then
      echo "a second apply of migration 453 failed for the wrong reason" >&2
      sed -n '1,60p' "$t453_again_log" >&2
      exit 1
    fi
    rm -f "$t453_again_log"
    any_curator_portal_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_any_curator_student_portal.sql </dev/null)"
    printf '%s\n' "$any_curator_portal_log"
    if ! grep -q 'A453_ANY_CURATOR_STUDENT_PORTAL_SUITE_PASSED' <<<"$any_curator_portal_log"; then
      echo "platform_any_curator_student_portal.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Студент загрузил документ или написал — видно в колокольчике всех по делу» (migration 456, 23.12.2026). Matched by name.
  # Right after it a second apply refuses (a456_already_applied), then the suite, insisting on its marker: the curator and the
  # direction staff hear the Student's upload and message, nobody hears a staff upload, the bell shows the item name.
  if [[ "$(basename "$migration")" == *_platform_student_activity_staff_notifications.sql ]]; then
    t456_again_log="$(mktemp -t evo-t456-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t456_again_log" 2>&1; then
      echo "migration 456 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a456_already_applied" "$t456_again_log"; then
      echo "a second apply of migration 456 failed for the wrong reason" >&2
      sed -n '1,60p' "$t456_again_log" >&2
      exit 1
    fi
    rm -f "$t456_again_log"
    student_activity_notifications_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_activity_staff_notifications.sql </dev/null)"
    printf '%s\n' "$student_activity_notifications_log"
    if ! grep -q 'A456_STUDENT_ACTIVITY_STAFF_NOTIFICATIONS_SUITE_PASSED' <<<"$student_activity_notifications_log"; then
      echo "platform_student_activity_staff_notifications.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Число сообщений студентов у значка «Переписка»» (migration 460, 26.12.2026). Matched by name. Right after it a second apply
  # refuses (a460_already_applied), then the suite, insisting on its marker: who counts whose messages, reading clears only
  # the reader, the minute poll carries chat_unread.
  if [[ "$(basename "$migration")" == *_platform_case_chat_unread_count.sql ]]; then
    t460_again_log="$(mktemp -t evo-t460-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t460_again_log" 2>&1; then
      echo "migration 460 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a460_already_applied" "$t460_again_log"; then
      echo "a second apply of migration 460 failed for the wrong reason" >&2
      sed -n '1,60p' "$t460_again_log" >&2
      exit 1
    fi
    rm -f "$t460_again_log"
    case_chat_unread_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_chat_unread_count.sql </dev/null)"
    printf '%s\n' "$case_chat_unread_log"
    if ! grep -q 'A460_CASE_CHAT_UNREAD_COUNT_SUITE_PASSED' <<<"$case_chat_unread_log"; then
      echo "platform_case_chat_unread_count.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Исправить имя, телефон, почту в карточке» (migration 457, 23.12.2026). Matched by name. Right after it a second apply
  # refuses (a457_already_applied), then the suite, insisting on its marker: who may edit, the copies of the same name that
  # follow, another client's number or e-mail, stale values, all or nothing, replay, the audit event without personal data.
  if [[ "$(basename "$migration")" == *_platform_person_contact_edit.sql ]]; then
    t457_again_log="$(mktemp -t evo-t457-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t457_again_log" 2>&1; then
      echo "migration 457 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a457_already_applied" "$t457_again_log"; then
      echo "a second apply of migration 457 failed for the wrong reason" >&2
      sed -n '1,60p' "$t457_again_log" >&2
      exit 1
    fi
    rm -f "$t457_again_log"
    person_contact_edit_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_person_contact_edit.sql </dev/null)"
    printf '%s\n' "$person_contact_edit_log"
    if ! grep -q 'A457_PERSON_CONTACT_EDIT_SUITE_PASSED' <<<"$person_contact_edit_log"; then
      echo "platform_person_contact_edit.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Исправить любые сведения студента» (migration 458, 23.12.2026). Matched by name. Right after it a second apply refuses
  # (a458_already_applied), then the suite, insisting on its marker: who may edit, a whole section at once, all or nothing with
  # the wrong field named, the first save of a case without an анкета, the route permission, stale values, replay, the audit.
  if [[ "$(basename "$migration")" == *_platform_student_info_edit.sql ]]; then
    t458_again_log="$(mktemp -t evo-t458-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t458_again_log" 2>&1; then
      echo "migration 458 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a458_already_applied" "$t458_again_log"; then
      echo "a second apply of migration 458 failed for the wrong reason" >&2
      sed -n '1,60p' "$t458_again_log" >&2
      exit 1
    fi
    rm -f "$t458_again_log"
    student_info_edit_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_info_edit.sql </dev/null)"
    printf '%s\n' "$student_info_edit_log"
    if ! grep -q 'A458_STUDENT_INFO_EDIT_SUITE_PASSED' <<<"$student_info_edit_log"; then
      echo "platform_student_info_edit.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Шаги воронки продаж — как в amoCRM (migration 459, 25.12.2026). Matched by name. Right after it a second apply refuses
  # (a459_already_applied), then the suite, insisting on its marker: every step by the staff command, the board and «Маркетинг»
  # filters, the order of the numbers, unknown steps, a word for the AI dossier.
  if [[ "$(basename "$migration")" == *_platform_sales_funnel_steps.sql ]]; then
    t459_again_log="$(mktemp -t evo-t459-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t459_again_log" 2>&1; then
      echo "migration 459 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a459_already_applied" "$t459_again_log"; then
      echo "a second apply of migration 459 failed for the wrong reason" >&2
      sed -n '1,60p' "$t459_again_log" >&2
      exit 1
    fi
    rm -f "$t459_again_log"
    sales_funnel_steps_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_funnel_steps.sql </dev/null)"
    printf '%s\n' "$sales_funnel_steps_log"
    if ! grep -q 'A459_SALES_FUNNEL_STEPS_SUITE_PASSED' <<<"$sales_funnel_steps_log"; then
      echo "platform_sales_funnel_steps.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Отдел продаж правит быстрые ответы» (migration 461, владелец 26.12.2026). Matched by name so a renumbering keeps the
  # hook. A second apply refuses (a461_already_applied), then the suite: only the direct texts and PDFs of the folder
  # inbox.quick_replies are readable and writable with lead.sales.workflow.manage, the rest of the knowledge base stays closed.
  if [[ "$(basename "$migration")" == *_platform_quick_replies_editing.sql ]]; then
    t461_again_log="$(mktemp -t evo-t461-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t461_again_log" 2>&1; then
      echo "migration 461 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a461_already_applied" "$t461_again_log"; then
      echo "a second apply of migration 461 failed for the wrong reason" >&2
      sed -n '1,60p' "$t461_again_log" >&2
      exit 1
    fi
    rm -f "$t461_again_log"
    quick_replies_editing_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_quick_replies_editing.sql </dev/null)"
    printf '%s\n' "$quick_replies_editing_log"
    if ! grep -q 'A461_QUICK_REPLIES_EDITING_SUITE_PASSED' <<<"$quick_replies_editing_log"; then
      echo "platform_quick_replies_editing.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi

  # «PDF из быстрых ответов клиенту через Wazzup» (migration 462, владелец 26.12.2026). Matched by name. A second apply
  # refuses (a462_already_applied), then the suite: the file goes through the same send right, gate and chain as a text.
  if [[ "$(basename "$migration")" == *_platform_quick_replies_files.sql ]]; then
    t462_again_log="$(mktemp -t evo-t462-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t462_again_log" 2>&1; then
      echo "migration 462 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a462_already_applied" "$t462_again_log"; then
      echo "a second apply of migration 462 failed for the wrong reason" >&2
      sed -n '1,60p' "$t462_again_log" >&2
      exit 1
    fi
    rm -f "$t462_again_log"
    quick_replies_files_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_quick_replies_files.sql </dev/null)"
    printf '%s\n' "$quick_replies_files_log"
    if ! grep -q 'A462_QUICK_REPLIES_FILES_SUITE_PASSED' <<<"$quick_replies_files_log"; then
      echo "platform_quick_replies_files.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «У каждого в отделе продаж своя версия быстрых ответов» (владелец 28.12.2026). Matched by name, not number. A second apply
  # refuses (quick_replies_personal_already_applied), then the suite: two salespeople with different versions closed to each
  # other, the curator and the admin on the common set, the PDF of an own version sent.
  if [[ "$(basename "$migration")" == *_platform_quick_replies_personal.sql ]]; then
    quick_replies_personal_again_log="$(mktemp -t evo-quick-replies-personal-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$quick_replies_personal_again_log" 2>&1; then
      echo "the personal quick replies migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "quick_replies_personal_already_applied" "$quick_replies_personal_again_log"; then
      echo "a second apply of the personal quick replies migration failed for the wrong reason" >&2
      sed -n '1,60p' "$quick_replies_personal_again_log" >&2
      exit 1
    fi
    rm -f "$quick_replies_personal_again_log"
    quick_replies_personal_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_quick_replies_personal.sql </dev/null)"
    printf '%s\n' "$quick_replies_personal_log"
    if ! grep -q 'A498_QUICK_REPLIES_PERSONAL_SUITE_PASSED' <<<"$quick_replies_personal_log"; then
      echo "platform_quick_replies_personal.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Телефон сотрудника в CRM (владелец 29.12.2026). Matched by name, not number. A second apply refuses
  # (telephony_phone_already_applied), then the suite: live calls of the employee only, a typed number under the same checks and
  # limits as the card dial, missed callers, attaching a call to a new lead.
  if [[ "$(basename "$migration")" == *_platform_telephony_call_panel.sql ]]; then
    telephony_phone_again_log="$(mktemp -t evo-telephony-phone-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$telephony_phone_again_log" 2>&1; then
      echo "the telephony call panel migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "telephony_phone_already_applied" "$telephony_phone_again_log"; then
      echo "a second apply of the telephony call panel migration failed for the wrong reason" >&2
      sed -n '1,60p' "$telephony_phone_again_log" >&2
      exit 1
    fi
    rm -f "$telephony_phone_again_log"
    telephony_phone_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_telephony_call_panel.sql </dev/null)"
    printf '%s\n' "$telephony_phone_log"
    if ! grep -q 'TELEPHONY_PHONE_SUITE_PASSED' <<<"$telephony_phone_log"; then
      echo "platform_telephony_call_panel.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Успешно завершённые» в воронке поступления (migration 463, владелец 26.12.2026). Matched by name. A second apply
  # refuses (a463_already_applied), then the suite: only «Поступил», not hidden, within the reader's access, newest first.
  if [[ "$(basename "$migration")" == *_platform_admissions_completed_cases.sql ]]; then
    t463_again_log="$(mktemp -t evo-t463-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t463_again_log" 2>&1; then
      echo "migration 463 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a463_already_applied" "$t463_again_log"; then
      echo "a second apply of migration 463 failed for the wrong reason" >&2
      sed -n '1,60p' "$t463_again_log" >&2
      exit 1
    fi
    rm -f "$t463_again_log"
    completed_cases_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_admissions_completed_cases.sql </dev/null)"
    printf '%s\n' "$completed_cases_log"
    if ! grep -q 'A463_COMPLETED_CASES_SUITE_PASSED' <<<"$completed_cases_log"; then
      echo "platform_admissions_completed_cases.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Карточка лида из чата WhatsApp» (migration 464, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a464_already_applied), then the suite: an existing lead is bound, a missing one is created once, strangers are refused.
  if [[ "$(basename "$migration")" == *_platform_conversation_open_lead.sql ]]; then
    t464_again_log="$(mktemp -t evo-t464-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t464_again_log" 2>&1; then
      echo "migration 464 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a464_already_applied" "$t464_again_log"; then
      echo "a second apply of migration 464 failed for the wrong reason" >&2
      sed -n '1,60p' "$t464_again_log" >&2
      exit 1
    fi
    rm -f "$t464_again_log"
    open_lead_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_conversation_open_lead.sql </dev/null)"
    printf '%s\n' "$open_lead_log"
    if ! grep -q 'A464_CONVERSATION_OPEN_LEAD_SUITE_PASSED' <<<"$open_lead_log"; then
      echo "platform_conversation_open_lead.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Карточка лида: выборка одного лида» (migration 465, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a465_already_applied), then the suite: the card answers what the full list answers for that lead, strangers nothing.
  if [[ "$(basename "$migration")" == *_platform_lead_card_one_lead.sql ]]; then
    t465_again_log="$(mktemp -t evo-t465-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t465_again_log" 2>&1; then
      echo "migration 465 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a465_already_applied" "$t465_again_log"; then
      echo "a second apply of migration 465 failed for the wrong reason" >&2
      sed -n '1,60p' "$t465_again_log" >&2
      exit 1
    fi
    rm -f "$t465_again_log"
    one_lead_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_card_one_lead.sql </dev/null)"
    printf '%s\n' "$one_lead_log"
    if ! grep -q 'A465_LEAD_CARD_ONE_LEAD_SUITE_PASSED' <<<"$one_lead_log"; then
      echo "platform_lead_card_one_lead.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Воронка продаж одним чтением» (migration 466, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a466_already_applied), then the suite: the one read equals the old page-by-page walk, refusals and limits included.
  if [[ "$(basename "$migration")" == *_platform_sales_funnel_one_read.sql ]]; then
    t466_again_log="$(mktemp -t evo-t466-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t466_again_log" 2>&1; then
      echo "migration 466 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a466_already_applied" "$t466_again_log"; then
      echo "a second apply of migration 466 failed for the wrong reason" >&2
      sed -n '1,60p' "$t466_again_log" >&2
      exit 1
    fi
    rm -f "$t466_again_log"
    one_read_funnel_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_funnel_one_read.sql </dev/null)"
    printf '%s\n' "$one_read_funnel_log"
    if ! grep -q 'A466_SALES_FUNNEL_ONE_READ_SUITE_PASSED' <<<"$one_read_funnel_log"; then
      echo "platform_sales_funnel_one_read.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Новые чаты WhatsApp — в лиды по очереди» (migration 467, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a467_already_applied), then the suite: leads are handed out in turn, students get none, a failure keeps the message.
  if [[ "$(basename "$migration")" == *_platform_wazzup_auto_leads.sql ]]; then
    t467_again_log="$(mktemp -t evo-t467-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t467_again_log" 2>&1; then
      echo "migration 467 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a467_already_applied" "$t467_again_log"; then
      echo "a second apply of migration 467 failed for the wrong reason" >&2
      sed -n '1,60p' "$t467_again_log" >&2
      exit 1
    fi
    rm -f "$t467_again_log"
    auto_leads_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_auto_leads.sql </dev/null)"
    printf '%s\n' "$auto_leads_log"
    if ! grep -q 'A467_WAZZUP_AUTO_LEADS_SUITE_PASSED' <<<"$auto_leads_log"; then
      echo "platform_wazzup_auto_leads.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Неразобранное» (migration 470, владелец 26.12.2026). Matched by name. A second apply refuses (a470_already_applied),
  # then the suite: a new chat without a rotation waits for a manager, managers see and take it, nobody else does.
  if [[ "$(basename "$migration")" == *_platform_sales_unsorted.sql ]]; then
    t470_again_log="$(mktemp -t evo-t470-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t470_again_log" 2>&1; then
      echo "migration 470 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a470_already_applied" "$t470_again_log"; then
      echo "a second apply of migration 470 failed for the wrong reason" >&2
      sed -n '1,60p' "$t470_again_log" >&2
      exit 1
    fi
    rm -f "$t470_again_log"
    unsorted_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_unsorted.sql </dev/null)"
    printf '%s\n' "$unsorted_log"
    if ! grep -q 'A470_SALES_UNSORTED_SUITE_PASSED' <<<"$unsorted_log"; then
      echo "platform_sales_unsorted.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Instagram Direct через тот же Wazzup (migration 472, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a472_already_applied), then the suite: the second channel, chats by username, lead source, contact, no AI, replies.
  if [[ "$(basename "$migration")" == *_platform_wazzup_instagram.sql ]]; then
    t472_again_log="$(mktemp -t evo-t472-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t472_again_log" 2>&1; then
      echo "migration 472 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a472_already_applied" "$t472_again_log"; then
      echo "a second apply of migration 472 failed for the wrong reason" >&2
      sed -n '1,60p' "$t472_again_log" >&2
      exit 1
    fi
    rm -f "$t472_again_log"
    instagram_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_instagram.sql </dev/null)"
    printf '%s\n' "$instagram_log"
    if ! grep -q 'A472_WAZZUP_INSTAGRAM_SUITE_PASSED' <<<"$instagram_log"; then
      echo "platform_wazzup_instagram.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Помощник в чате на Claude Haiku 5.5» (migration 468, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a468_already_applied), then the suite: price and defaults, settings rules, the agent's writes with a claude model.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_claude.sql ]]; then
    t_claude_again_log="$(mktemp -t evo-claude-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t_claude_again_log" 2>&1; then
      echo "the Claude migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a468_already_applied" "$t_claude_again_log"; then
      echo "a second apply of the Claude migration failed for the wrong reason" >&2
      sed -n '1,60p' "$t_claude_again_log" >&2
      exit 1
    fi
    rm -f "$t_claude_again_log"
    claude_suite_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_claude.sql </dev/null)"
    printf '%s\n' "$claude_suite_log"
    if ! grep -q 'A468C_AI_AGENT_CLAUDE_SUITE_PASSED' <<<"$claude_suite_log"; then
      echo "platform_ai_agent_claude.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Договор» из карточки лида (migration 469, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a469_already_applied), then the suite: the template is the freshest .docx of one folder, only for who reads the lead.
  if [[ "$(basename "$migration")" == *_platform_contract_template.sql ]]; then
    t469_again_log="$(mktemp -t evo-t469-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t469_again_log" 2>&1; then
      echo "migration 469 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a469_already_applied" "$t469_again_log"; then
      echo "a second apply of migration 469 failed for the wrong reason" >&2
      sed -n '1,60p' "$t469_again_log" >&2
      exit 1
    fi
    rm -f "$t469_again_log"
    contract_template_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_contract_template.sql </dev/null)"
    printf '%s\n' "$contract_template_log"
    if ! grep -q 'A469_CONTRACT_TEMPLATE_SUITE_PASSED' <<<"$contract_template_log"; then
      echo "platform_contract_template.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Поля анкеты amoCRM на карточке лида» (migration 473, владелец 26.12.2026). Matched by name. The suite: the new group
  # stores and reads back, other writers keep it, unknown and over-long values are refused, the agent read has no parents'
  # or spare phones.
  if [[ "$(basename "$migration")" == *_platform_lead_card_anketa_fields.sql ]]; then
    anketa_fields_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_card_anketa_fields.sql </dev/null)"
    printf '%s\n' "$anketa_fields_log"
    if ! grep -q 'A473_LEAD_CARD_ANKETA_FIELDS_SUITE_PASSED' <<<"$anketa_fields_log"; then
      echo "platform_lead_card_anketa_fields.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Комментарий «Китай» в Instagram (migration 474, владелец 26.12.2026). Matched by name. A second apply refuses
  # (a474_already_applied), then the 472 suite again: on this schema it also runs its comment section.
  if [[ "$(basename "$migration")" == *_platform_wazzup_instagram_comment_keyword.sql ]]; then
    t474_again_log="$(mktemp -t evo-t474-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t474_again_log" 2>&1; then
      echo "migration 474 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a474_already_applied" "$t474_again_log"; then
      echo "a second apply of migration 474 failed for the wrong reason" >&2
      sed -n '1,60p' "$t474_again_log" >&2
      exit 1
    fi
    rm -f "$t474_again_log"
    comment_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_instagram.sql </dev/null)"
    printf '%s\n' "$comment_log"
    if ! grep -q 'A472_WAZZUP_INSTAGRAM_SUITE_PASSED' <<<"$comment_log"; then
      echo "platform_wazzup_instagram.sql did not reach its PASSED marker after migration 474" >&2
      exit 1
    fi
  fi
  # «Заявки» быстрее (migration 475, владелец 27.12.2026). Matched by name, not number. A second apply refuses
  # (a475_already_applied), then the suite, insisting on its marker: each lead gets its own calls and its client's calls
  # without a lead, the batch equals the single read, no access means no calls.
  if [[ "$(basename "$migration")" == *_platform_call_lines_speed.sql ]]; then
    t475_again_log="$(mktemp -t evo-t475-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t475_again_log" 2>&1; then
      echo "migration 475 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a475_already_applied" "$t475_again_log"; then
      echo "a second apply of migration 475 failed for the wrong reason" >&2
      sed -n '1,60p' "$t475_again_log" >&2
      exit 1
    fi
    rm -f "$t475_again_log"
    call_lines_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_call_lines_speed.sql </dev/null)"
    printf '%s\n' "$call_lines_log"
    if ! grep -q 'A475_CALL_LINES_SPEED_SUITE_PASSED' <<<"$call_lines_log"; then
      echo "platform_call_lines_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Помощник» в чатах Instagram (migration 476, владелец 27.12.2026). Matched by name. A second apply refuses
  # (a476_already_applied), then the 472 suite again: on this schema it also runs the assistant section.
  if [[ "$(basename "$migration")" == *_platform_wazzup_instagram_assistant.sql ]]; then
    t476_again_log="$(mktemp -t evo-t476-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t476_again_log" 2>&1; then
      echo "migration 476 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a476_already_applied" "$t476_again_log"; then
      echo "a second apply of migration 476 failed for the wrong reason" >&2
      sed -n '1,60p' "$t476_again_log" >&2
      exit 1
    fi
    rm -f "$t476_again_log"
    assistant_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_instagram.sql </dev/null 2>&1)"
    printf '%s\n' "$assistant_log"
    if ! grep -q 'A476_INSTAGRAM_ASSISTANT_SECTION_PASSED' <<<"$assistant_log" \
      || ! grep -q 'A472_WAZZUP_INSTAGRAM_SUITE_PASSED' <<<"$assistant_log"; then
      echo "platform_wazzup_instagram.sql did not reach its PASSED markers after migration 476" >&2
      exit 1
    fi
  fi
  # «Воронка продаж» открывается быстрее (migration 477, владелец 27.12.2026).
  # Matched by name, not number, so a renumbering at merge keeps the hook. Right after the migration: it applies once
  # (a477_already_applied), then the suite, insisting on its marker: every page equals the body as it was before for each
  # role, filter and cursor, and the chat links and duplicate counts are the ones the fixture states.
  if [[ "$(basename "$migration")" == *_platform_sales_lead_page_speed.sql ]]; then
    t477_again_log="$(mktemp -t evo-t477-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t477_again_log" 2>&1; then
      echo "migration 477 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a477_already_applied" "$t477_again_log"; then
      echo "a second apply of migration 477 failed for the wrong reason" >&2
      sed -n '1,60p' "$t477_again_log" >&2
      exit 1
    fi
    rm -f "$t477_again_log"
    lead_page_speed_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_lead_page_speed.sql </dev/null)"
    printf '%s\n' "$lead_page_speed_log"
    if ! grep -q 'A477_SALES_LEAD_PAGE_SPEED_SUITE_PASSED' <<<"$lead_page_speed_log"; then
      echo "platform_sales_lead_page_speed.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Фото профиля в списке чатов (migration 482, 27.12.2026). Matched by name, not number. Right after the migration: a
  # second apply refuses (a482_already_applied), then the suite, insisting on its marker: the closed table and service
  # functions, the newest link of each chat, leases and retries, a stored copy only with the exact Storage object, and the
  # staff reader that names only the member's visible chats with a stored copy.
  if [[ "$(basename "$migration")" == *_platform_wazzup_avatars.sql ]]; then
    t482_again_log="$(mktemp -t evo-t482-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t482_again_log" 2>&1; then
      echo "migration 482 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a482_already_applied" "$t482_again_log"; then
      echo "a second apply of migration 482 failed for the wrong reason" >&2
      sed -n '1,60p' "$t482_again_log" >&2
      exit 1
    fi
    rm -f "$t482_again_log"
    wazzup_avatars_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_wazzup_avatars.sql </dev/null)"
    printf '%s\n' "$wazzup_avatars_log"
    if ! grep -q 'A482_WAZZUP_AVATARS_SUITE_PASSED' <<<"$wazzup_avatars_log"; then
      echo "platform_wazzup_avatars.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Рассылка из воронки продаж» (migration 483, владелец 27.12, ADR 0039). Matched by name, not number. Right after the
  # migration: it applies once (a483_already_applied), then the suite, insisting on its marker: off by default, admins only,
  # one message at a time with the limits, the sender's claim and finish, no retry of an unknown result.
  if [[ "$(basename "$migration")" == *_platform_funnel_broadcast.sql ]]; then
    t483_again_log="$(mktemp -t evo-t483-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t483_again_log" 2>&1; then
      echo "migration 483 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a483_already_applied" "$t483_again_log"; then
      echo "a second apply of migration 483 failed for the wrong reason" >&2
      sed -n '1,60p' "$t483_again_log" >&2
      exit 1
    fi
    rm -f "$t483_again_log"
    funnel_broadcast_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_funnel_broadcast.sql </dev/null)"
    printf '%s\n' "$funnel_broadcast_log"
    if ! grep -q 'A483_FUNNEL_BROADCAST_SUITE_PASSED' <<<"$funnel_broadcast_log"; then
      echo "platform_funnel_broadcast.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «B2B-партнёры» (31.12.2026). Matched by name, not number. Right after the migration: a second apply refuses
  # (b2b_already_applied), then the suite, insisting on its marker: admin only, limits and stop phrases, a partner's chat
  # or call never becomes a sales lead.
  if [[ "$(basename "$migration")" == *_platform_b2b_partners.sql ]]; then
    b2b_again_log="$(mktemp -t evo-b2b-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_again_log" 2>&1; then
      echo "the B2B partners migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "b2b_already_applied" "$b2b_again_log"; then
      echo "a second apply of the B2B partners migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_again_log"
    b2b_partners_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_partners.sql </dev/null)"
    printf '%s\n' "$b2b_partners_log"
    if ! grep -q 'B2B_PARTNERS_SUITE_PASSED' <<<"$b2b_partners_log"; then
      echo "platform_b2b_partners.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Агент «Партнёры (B2B)» (31.12.2026). Matched by name, not number. Right after the migration: a second apply refuses
  # (a514_already_applied), then the suite, insisting on its marker: admin only, partner tools for b2b only, stop, the
  # daily limits of new contacts and of spend, its own Claude environment.
  if [[ "$(basename "$migration")" == *_platform_b2b_agent.sql ]]; then
    b2b_agent_again_log="$(mktemp -t evo-b2b-agent-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_agent_again_log" 2>&1; then
      echo "the B2B agent migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a514_already_applied" "$b2b_agent_again_log"; then
      echo "a second apply of the B2B agent migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_agent_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_agent_again_log"
    b2b_agent_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_agent.sql </dev/null)"
    printf '%s\n' "$b2b_agent_log"
    if ! grep -q 'B2B_AGENT_SUITE_PASSED' <<<"$b2b_agent_log"; then
      echo "platform_b2b_agent.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # История деловой почты в «Партнёрах» (01.01.2027). Matched by name, not number. Right after the migration: a second
  # apply refuses (b2b_history_already_applied), then the suite, insisting on its marker: the import is the owner's only,
  # strict and repeatable; the agent never receives an imported letter, subject, file name or the staff summary.
  if [[ "$(basename "$migration")" == *_platform_b2b_history.sql ]]; then
    b2b_history_again_log="$(mktemp -t evo-b2b-history-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_history_again_log" 2>&1; then
      echo "the B2B history migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "b2b_history_already_applied" "$b2b_history_again_log"; then
      echo "a second apply of the B2B history migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_history_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_history_again_log"
    b2b_history_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_history.sql </dev/null)"
    printf '%s\n' "$b2b_history_log"
    if ! grep -q 'B2B_HISTORY_SUITE_PASSED' <<<"$b2b_history_log"; then
      echo "platform_b2b_history.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Партнёры в «Воронке продаж» (01.01.2027). Matched by name, not number. Right after the migration: a second apply
  # refuses (b2b_funnel_already_applied), then the suite, insisting on its marker: admin and Sales Manager only, view-as
  # reads and cannot write, no letter text on the board, the agent stays the admin's, sales reports do not change.
  if [[ "$(basename "$migration")" == *_platform_b2b_funnel.sql ]]; then
    b2b_funnel_again_log="$(mktemp -t evo-b2b-funnel-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_funnel_again_log" 2>&1; then
      echo "the B2B funnel migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "b2b_funnel_already_applied" "$b2b_funnel_again_log"; then
      echo "a second apply of the B2B funnel migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_funnel_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_funnel_again_log"
    b2b_funnel_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_funnel.sql </dev/null)"
    printf '%s\n' "$b2b_funnel_log"
    if ! grep -q 'B2B_FUNNEL_SUITE_PASSED' <<<"$b2b_funnel_log"; then
      echo "platform_b2b_funnel.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Сотрудничество» в воронке и партнёр — одно (план агентов 6.2 п. 1). Matched by name, not number. Right after the
  # migration: a second apply refuses (b2b_partner_leads_already_applied), then the suite, insisting on its marker: a move
  # to the stage creates or links one partner in the same transaction, leaving it shuts the agent out at once, a lead's
  # phone never diverts sales, a student's family chat stays closed.
  if [[ "$(basename "$migration")" == *_platform_b2b_partner_leads.sql ]]; then
    b2b_leads_again_log="$(mktemp -t evo-b2b-leads-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_leads_again_log" 2>&1; then
      echo "the B2B partner-leads migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "b2b_partner_leads_already_applied" "$b2b_leads_again_log"; then
      echo "a second apply of the B2B partner-leads migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_leads_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_leads_again_log"
    b2b_leads_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_partner_leads.sql </dev/null)"
    printf '%s\n' "$b2b_leads_log"
    if ! grep -q 'B2B_LEADS_SUITE_PASSED' <<<"$b2b_leads_log"; then
      echo "platform_b2b_partner_leads.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «ИИ-агенты»: запуск по событию видит только свой чат, пропущенные события ждут в очереди. Matched by name, not number.
  # Right after the migration: a second apply refuses (event_queue_already_applied), then the suite, insisting on its marker:
  # one open event run per agent, the scope of that run, the queue (claim, covered, answered, disabled, aged) and the sweep.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_event_queue.sql ]]; then
    event_queue_again_log="$(mktemp -t evo-event-queue-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$event_queue_again_log" 2>&1; then
      echo "the event queue migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "event_queue_already_applied" "$event_queue_again_log"; then
      echo "a second apply of the event queue migration failed for the wrong reason" >&2
      sed -n '1,60p' "$event_queue_again_log" >&2
      exit 1
    fi
    rm -f "$event_queue_again_log"
    event_queue_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_event_queue.sql </dev/null)"
    printf '%s\n' "$event_queue_log"
    if ! grep -q 'AIQ_AI_AGENT_EVENT_QUEUE_SUITE_PASSED' <<<"$event_queue_log"; then
      echo "platform_ai_agent_event_queue.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Ящик Gmail для «Партнёров» (plan §6.2.3). Matched by name, not number. Right after the migration: a second apply
  # refuses (b2b_gmail_already_applied), then the suite, insisting on its marker: only partner mail is stored, only the
  # shared mailbox connects, a person sends exactly the text they saw, once.
  if [[ "$(basename "$migration")" == *_platform_b2b_gmail.sql ]]; then
    b2b_gmail_again_log="$(mktemp -t evo-b2b-gmail-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$b2b_gmail_again_log" 2>&1; then
      echo "the B2B Gmail migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "b2b_gmail_already_applied" "$b2b_gmail_again_log"; then
      echo "a second apply of the B2B Gmail migration failed for the wrong reason" >&2
      sed -n '1,60p' "$b2b_gmail_again_log" >&2
      exit 1
    fi
    rm -f "$b2b_gmail_again_log"
    b2b_gmail_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_b2b_gmail.sql </dev/null)"
    printf '%s\n' "$b2b_gmail_log"
    if ! grep -q 'B2B_GMAIL_SUITE_PASSED' <<<"$b2b_gmail_log"; then
      echo "platform_b2b_gmail.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Лимиты ответов Эви в базе (01.01.2027). Matched by name, not number. A second apply refuses
  # (evi_answer_limits_already_applied), the suite insists on its marker, then eight tabs of one student ask at once for
  # the one answer left: the organisation lock lets exactly one take it.
  if [[ "$(basename "$migration")" == *_platform_evi_answer_limits.sql ]]; then
    evi_limits_again_log="$(mktemp -t evo-evi-limits-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$evi_limits_again_log" 2>&1; then
      echo "the Evi answer limits migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "evi_answer_limits_already_applied" "$evi_limits_again_log"; then
      echo "a second apply of the Evi answer limits migration failed for the wrong reason" >&2
      sed -n '1,60p' "$evi_limits_again_log" >&2
      exit 1
    fi
    rm -f "$evi_limits_again_log"
    evi_limits_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_evi_answer_limits.sql </dev/null)"
    printf '%s\n' "$evi_limits_log"
    if ! grep -q 'EVI_ANSWER_LIMITS_SUITE_PASSED' <<<"$evi_limits_log"; then
      echo "platform_evi_answer_limits.sql did not reach its PASSED marker" >&2
      exit 1
    fi
    evi_race_file=/workspace/supabase/tests/platform_evi_answer_limits_race.sql
    evi_race_dir="$(mktemp -d -t evo-evi-race.XXXXXX)"
    docker exec "$container_name" \
      psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" -v setup=1 -f "$evi_race_file" </dev/null
    evi_race_pids=()
    for evi_worker in 1 2 3 4 5 6 7 8; do
      docker exec "$container_name" \
        psql -X -q -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" -v worker=1 -f "$evi_race_file" \
        </dev/null >"$evi_race_dir/$evi_worker" 2>&1 &
      evi_race_pids+=("$!")
    done
    for evi_pid in "${evi_race_pids[@]}"; do wait "$evi_pid" || true; done
    if [[ "$(cat "$evi_race_dir"/* | grep -c '^true$')" != 1 || "$(cat "$evi_race_dir"/* | grep -c '^false$')" != 7 ]]; then
      echo "parallel Evi reservations did not give exactly one answer" >&2
      cat "$evi_race_dir"/* >&2
      exit 1
    fi
    rm -rf "$evi_race_dir"
    evi_race_log="$(docker exec "$container_name" \
      psql -X -At -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" -f "$evi_race_file" </dev/null)"
    printf '%s\n' "$evi_race_log"
    if ! grep -q 'EVI_ANSWER_LIMITS_RACE_PASSED' <<<"$evi_race_log"; then
      echo "platform_evi_answer_limits_race.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Список «Сообщений» стоит по последнему сообщению (02.01.2027). Matched by name, not number. A second apply refuses
  # (inbox_order_by_message_already_applied) and the suite insists on its marker; the older inbox suites then run again on the
  # new body: preview, «Мои», «Неотвеченные».
  if [[ "$(basename "$migration")" == *_platform_inbox_order_by_message.sql ]]; then
    inbox_order_again_log="$(mktemp -t evo-inbox-order-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$inbox_order_again_log" 2>&1; then
      echo "the inbox order migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "inbox_order_by_message_already_applied" "$inbox_order_again_log"; then
      echo "a second apply of the inbox order migration failed for the wrong reason" >&2
      sed -n '1,60p' "$inbox_order_again_log" >&2
      exit 1
    fi
    rm -f "$inbox_order_again_log"
    inbox_order_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbox_order_by_message.sql </dev/null)"
    printf '%s\n' "$inbox_order_log"
    if ! grep -q 'A552_INBOX_ORDER_BY_MESSAGE_SUITE_PASSED' <<<"$inbox_order_log"; then
      echo "platform_inbox_order_by_message.sql did not reach its PASSED marker" >&2
      exit 1
    fi
    for inbox_suite in last_message_preview mine_by_lead_owner unanswered_first; do
      docker exec "$container_name" \
        psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
        -f "/workspace/supabase/tests/platform_inbox_${inbox_suite}.sql" </dev/null
    done
  fi
  # «Чат ИИ-агента не зависает» (27.12.2026): остановленный или упавший запуск снова идёт. Matched by name, not number.
  # Right after the migration: a second apply refuses (a484_run_update_anchor_drift), then the suite, insisting on its
  # marker.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_run_resume.sql ]]; then
    run_resume_again_log="$(mktemp -t evo-run-resume-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$run_resume_again_log" 2>&1; then
      echo "the run-resume migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a484_run_update_anchor_drift" "$run_resume_again_log"; then
      echo "a second apply of the run-resume migration failed for the wrong reason" >&2
      sed -n '1,60p' "$run_resume_again_log" >&2
      exit 1
    fi
    rm -f "$run_resume_again_log"
    run_resume_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_run_resume.sql </dev/null)"
    printf '%s\n' "$run_resume_log"
    if ! grep -q 'A484_AI_AGENT_RUN_RESUME_SUITE_PASSED' <<<"$run_resume_log"; then
      echo "platform_ai_agent_run_resume.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Маркетинг»: «Квалифицированы» и «Переданы» по тому, что с лидом сейчас (migration 485, 28.12.2026). Matched by name,
  # not number. A second apply refuses (a485_cohort_anchor_drift), then the suite, insisting on its marker: every step and
  # case shape answered lead by lead, never more handed off than qualified, rights unchanged.
  if [[ "$(basename "$migration")" == *_platform_marketing_counts.sql ]]; then
    marketing_counts_again_log="$(mktemp -t evo-marketing-counts-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$marketing_counts_again_log" 2>&1; then
      echo "the marketing-counts migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a485_cohort_anchor_drift" "$marketing_counts_again_log"; then
      echo "a second apply of the marketing-counts migration failed for the wrong reason" >&2
      sed -n '1,60p' "$marketing_counts_again_log" >&2
      exit 1
    fi
    rm -f "$marketing_counts_again_log"
    marketing_counts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_marketing_counts.sql </dev/null)"
    printf '%s\n' "$marketing_counts_log"
    if ! grep -q 'A485_MARKETING_COUNTS_SUITE_PASSED' <<<"$marketing_counts_log"; then
      echo "platform_marketing_counts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Сегодня» → «Ждут»: все чаты без ответа (28.12.2026). Matched by name, not number. A second apply refuses
  # (a486_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_today_waiting_chats.sql ]]; then
    t486_again_log="$(mktemp -t evo-t486-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t486_again_log" 2>&1; then
      echo "migration 486 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a486_already_applied" "$t486_again_log"; then
      echo "a second apply of migration 486 failed for the wrong reason" >&2
      sed -n '1,60p' "$t486_again_log" >&2
      exit 1
    fi
    rm -f "$t486_again_log"
    waiting_chats_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_today_waiting_chats.sql </dev/null)"
    printf '%s\n' "$waiting_chats_log"
    if ! grep -q 'A486_TODAY_WAITING_CHATS_SUITE_PASSED' <<<"$waiting_chats_log"; then
      echo "platform_today_waiting_chats.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Взять себе» из «Неразобранного» leaves a receipt (28.12.2026). Matched by name, not number. A second apply refuses
  # (unsorted_take_receipt_already_applied), then the suite, insisting on its marker: after a take the sales board and
  # «Заявки» still read, and the migration repairs a lead taken by the command of 470.
  if [[ "$(basename "$migration")" == *_platform_sales_unsorted_take_receipt.sql ]]; then
    unsorted_take_again_log="$(mktemp -t evo-unsorted-take-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$unsorted_take_again_log" 2>&1; then
      echo "the unsorted take receipt migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "unsorted_take_receipt_already_applied" "$unsorted_take_again_log"; then
      echo "a second apply of the unsorted take receipt migration failed for the wrong reason" >&2
      sed -n '1,60p' "$unsorted_take_again_log" >&2
      exit 1
    fi
    rm -f "$unsorted_take_again_log"
    unsorted_take_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -v "migration_file=/workspace/$migration" \
      -f /workspace/supabase/tests/platform_sales_unsorted_take_receipt.sql </dev/null)"
    printf '%s\n' "$unsorted_take_log"
    if ! grep -q 'UNSORTED_TAKE_RECEIPT_SUITE_PASSED' <<<"$unsorted_take_log"; then
      echo "platform_sales_unsorted_take_receipt.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # A website request opens a lead nobody owns (28.12.2026). Matched by name, not number. A second apply refuses
  # (website_lead_unassigned_anchor_drift), then the suite, insisting on its marker: the request waits in «Заявки», a repeat
  # joins the lead and keeps its owner, the gate of the configured membership and the caller are as before.
  if [[ "$(basename "$migration")" == *_platform_website_lead_unassigned.sql ]]; then
    website_unassigned_again_log="$(mktemp -t evo-website-unassigned-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$website_unassigned_again_log" 2>&1; then
      echo "the unassigned website lead migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "website_lead_unassigned_anchor_drift" "$website_unassigned_again_log"; then
      echo "a second apply of the unassigned website lead migration failed for the wrong reason" >&2
      sed -n '1,60p' "$website_unassigned_again_log" >&2
      exit 1
    fi
    rm -f "$website_unassigned_again_log"
    website_unassigned_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_website_lead_unassigned.sql </dev/null)"
    printf '%s\n' "$website_unassigned_log"
    if ! grep -q 'WEBSITE_LEAD_UNASSIGNED_SUITE_PASSED' <<<"$website_unassigned_log"; then
      echo "platform_website_lead_unassigned.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Заявки»: лиды из Instagram, очередь читает только администратор (28.12.2026). Matched by name, not number. A second apply
  # refuses (requests_queue_v5_exists), then the suite, insisting on its marker: the new tab, paging, «Взять себе», everybody
  # but the Admin refused, v4 unchanged for the previous release.
  if [[ "$(basename "$migration")" == *_platform_requests_queue_instagram.sql ]]; then
    requests_instagram_again_log="$(mktemp -t evo-requests-instagram-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$requests_instagram_again_log" 2>&1; then
      echo "the Instagram requests migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "requests_queue_v5_exists" "$requests_instagram_again_log"; then
      echo "a second apply of the Instagram requests migration failed for the wrong reason" >&2
      sed -n '1,60p' "$requests_instagram_again_log" >&2
      exit 1
    fi
    rm -f "$requests_instagram_again_log"
    requests_instagram_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_requests_queue_instagram.sql </dev/null)"
    printf '%s\n' "$requests_instagram_log"
    if ! grep -q 'REQUESTS_QUEUE_INSTAGRAM_SUITE_PASSED' <<<"$requests_instagram_log"; then
      echo "platform_requests_queue_instagram.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Смотреть как» (владелец 28.12). Matched by name, not number. Right after the migration: a second apply refuses
  # (a490_already_applied), then the suite, insisting on its marker: the hook swaps identity only for an admin with a
  # live view, everything in that request is read-only, and every other caller's header changes nothing.
  if [[ "$(basename "$migration")" == *_platform_view_as.sql ]]; then
    view_as_again_log="$(mktemp -t evo-view-as-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$view_as_again_log" 2>&1; then
      echo "the view-as migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a490_already_applied" "$view_as_again_log"; then
      echo "a second apply of the view-as migration failed for the wrong reason" >&2
      sed -n '1,60p' "$view_as_again_log" >&2
      exit 1
    fi
    rm -f "$view_as_again_log"
    view_as_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_view_as.sql </dev/null)"
    printf '%s\n' "$view_as_log"
    if ! grep -q 'A490_VIEW_AS_SUITE_PASSED' <<<"$view_as_log"; then
      echo "platform_view_as.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Заявки»: the earlier versions of the queue read are dropped (28.12.2026). Matched by name, not number. A second apply
  # refuses (requests_queue_old_reads_already_dropped), then the suite, insisting on its marker: v1–v4 are gone, v5 answers
  # the Admin as before.
  if [[ "$(basename "$migration")" == *_platform_drop_old_requests_queue_reads.sql ]]; then
    requests_old_reads_again_log="$(mktemp -t evo-requests-old-reads-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$requests_old_reads_again_log" 2>&1; then
      echo "the migration that drops the earlier requests reads applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "requests_queue_old_reads_already_dropped" "$requests_old_reads_again_log"; then
      echo "a second apply of the migration that drops the earlier requests reads failed for the wrong reason" >&2
      sed -n '1,60p' "$requests_old_reads_again_log" >&2
      exit 1
    fi
    rm -f "$requests_old_reads_again_log"
    requests_old_reads_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_drop_old_requests_queue_reads.sql </dev/null)"
    printf '%s\n' "$requests_old_reads_log"
    if ! grep -q 'REQUESTS_QUEUE_OLD_READS_SUITE_PASSED' <<<"$requests_old_reads_log"; then
      echo "platform_drop_old_requests_queue_reads.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # A curator works with admissions only (владелец 28.12.2026). Matched by name, not number. Right after the migration: a second
  # apply refuses (curator_own_scope_already_applied), then the suite, insisting on its marker: the shared sales chats and the
  # sales assistant open only to those who work in sales, a curator reads the chats of the own cases (list, thread, tables,
  # search, unanswered), and gets only the agents of the own directions.
  if [[ "$(basename "$migration")" == *_platform_curator_own_scope.sql ]]; then
    curator_scope_again_log="$(mktemp -t evo-curator-scope-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$curator_scope_again_log" 2>&1; then
      echo "the curator scope migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "curator_own_scope_already_applied" "$curator_scope_again_log"; then
      echo "a second apply of the curator scope migration failed for the wrong reason" >&2
      sed -n '1,60p' "$curator_scope_again_log" >&2
      exit 1
    fi
    rm -f "$curator_scope_again_log"
    curator_scope_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_curator_own_scope.sql </dev/null)"
    printf '%s\n' "$curator_scope_log"
    if ! grep -q 'A492_CURATOR_OWN_SCOPE_SUITE_PASSED' <<<"$curator_scope_log"; then
      echo "platform_curator_own_scope.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Мозг агента» (27.12.2026): администратор решает, что знает каждый ИИ-агент. Matched by name, not number. Right after the
  # migration: a second apply refuses (a493_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_brain.sql ]]; then
    agent_brain_again_log="$(mktemp -t evo-agent-brain-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$agent_brain_again_log" 2>&1; then
      echo "the agent-brain migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a493_already_applied" "$agent_brain_again_log"; then
      echo "a second apply of the agent-brain migration failed for the wrong reason" >&2
      sed -n '1,60p' "$agent_brain_again_log" >&2
      exit 1
    fi
    rm -f "$agent_brain_again_log"
    agent_brain_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_brain.sql </dev/null)"
    printf '%s\n' "$agent_brain_log"
    if ! grep -q 'A493_AI_AGENT_BRAIN_SUITE_PASSED' <<<"$agent_brain_log"; then
      echo "platform_ai_agent_brain.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Помощник в чате ОП (01.01.2027): весь чат, факты с ценами, каталог, пакеты; «База знаний» и помощник - одни тексты.
  if [[ "$(basename "$migration")" == *_platform_assistant_context_tools.sql ]]; then
    assistant_tools_again_log="$(mktemp -t evo-assistant-context-tools-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$assistant_tools_again_log" 2>&1; then
      echo "the assistant-tools migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "assistant_tools_already_applied" "$assistant_tools_again_log"; then
      echo "a second apply of the assistant-tools migration failed for the wrong reason" >&2
      sed -n '1,60p' "$assistant_tools_again_log" >&2
      exit 1
    fi
    rm -f "$assistant_tools_again_log"
    assistant_tools_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_assistant_context_tools.sql </dev/null)"
    printf '%s\n' "$assistant_tools_log"
    if ! grep -q 'ASSISTANT_CONTEXT_TOOLS_SUITE_PASSED' <<<"$assistant_tools_log"; then
      echo "platform_assistant_context_tools.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  if [[ "$(basename "$migration")" == *_platform_assistant_live_knowledge.sql ]]; then
    assistant_kb_again_log="$(mktemp -t evo-assistant-live-knowledge-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$assistant_kb_again_log" 2>&1; then
      echo "the assistant-knowledge migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "assistant_kb_already_applied" "$assistant_kb_again_log"; then
      echo "a second apply of the assistant-knowledge migration failed for the wrong reason" >&2
      sed -n '1,60p' "$assistant_kb_again_log" >&2
      exit 1
    fi
    rm -f "$assistant_kb_again_log"
    assistant_kb_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_assistant_live_knowledge.sql </dev/null)"
    printf '%s\n' "$assistant_kb_log"
    if ! grep -q 'ASSISTANT_LIVE_KNOWLEDGE_SUITE_PASSED' <<<"$assistant_kb_log"; then
      echo "platform_assistant_live_knowledge.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Похоже на сотрудничество» в окне помощника: показывать ли метку и «Это не сотрудничество».
  if [[ "$(basename "$migration")" == *_platform_ai_partnership_hint.sql ]]; then
    partnership_hint_again_log="$(mktemp -t evo-partnership-hint-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$partnership_hint_again_log" 2>&1; then
      echo "the partnership-hint migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "partnership_hint_already_applied" "$partnership_hint_again_log"; then
      echo "a second apply of the partnership-hint migration failed for the wrong reason" >&2
      sed -n '1,60p' "$partnership_hint_again_log" >&2
      exit 1
    fi
    rm -f "$partnership_hint_again_log"
    partnership_hint_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_partnership_hint.sql </dev/null)"
    printf '%s\n' "$partnership_hint_log"
    if ! grep -q 'APH_PARTNERSHIP_HINT_SUITE_PASSED' <<<"$partnership_hint_log"; then
      echo "platform_ai_partnership_hint.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  if [[ "$(basename "$migration")" == *_platform_knowledge_home.sql ]]; then
    knowledge_home_again_log="$(mktemp -t evo-knowledge-home-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$knowledge_home_again_log" 2>&1; then
      echo "the knowledge-home migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a494_already_applied" "$knowledge_home_again_log"; then
      echo "a second apply of the knowledge-home migration failed for the wrong reason" >&2
      sed -n '1,60p' "$knowledge_home_again_log" >&2
      exit 1
    fi
    rm -f "$knowledge_home_again_log"
    knowledge_home_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_knowledge_home.sql </dev/null)"
    printf '%s\n' "$knowledge_home_log"
    if ! grep -q 'A494_KNOWLEDGE_HOME_SUITE_PASSED' <<<"$knowledge_home_log"; then
      echo "platform_knowledge_home.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Университеты»: the light catalogue read says the teaching languages, and staff read the photos of the study countries
  # (28.12.2026). Matched by name, not number. Right after
  # the migration: a second apply refuses (university_catalog_languages_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_university_catalog_languages.sql ]]; then
    university_languages_again_log="$(mktemp -t evo-university-languages-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$university_languages_again_log" 2>&1; then
      echo "the university languages migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "university_catalog_languages_already_applied" "$university_languages_again_log"; then
      echo "a second apply of the university languages migration failed for the wrong reason" >&2
      sed -n '1,60p' "$university_languages_again_log" >&2
      exit 1
    fi
    rm -f "$university_languages_again_log"
    university_languages_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_university_catalog_languages.sql </dev/null)"
    printf '%s\n' "$university_languages_log"
    if ! grep -q 'UNIVERSITY_CATALOG_LANGUAGES_SUITE_PASSED' <<<"$university_languages_log"; then
      echo "platform_university_catalog_languages.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # The off switch of every AI agent and the Closer kept from sales employees (владелец 28.12.2026). Matched by name, not
  # number. A second apply refuses (ai_agents_power_already_applied), then the suite, insisting on its marker: who may switch,
  # what stops while off (runs, events, schedules, drafts instead of sends, budget), and everything coming back.
  if [[ "$(basename "$migration")" == *_platform_ai_agents_power.sql ]]; then
    agents_power_again_log="$(mktemp -t evo-agents-power-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$agents_power_again_log" 2>&1; then
      echo "the agents power migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "ai_agents_power_already_applied" "$agents_power_again_log"; then
      echo "a second apply of the agents power migration failed for the wrong reason" >&2
      sed -n '1,60p' "$agents_power_again_log" >&2
      exit 1
    fi
    rm -f "$agents_power_again_log"
    agents_power_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agents_power.sql </dev/null)"
    printf '%s\n' "$agents_power_log"
    if ! grep -q 'A496_AI_AGENTS_POWER_SUITE_PASSED' <<<"$agents_power_log"; then
      echo "platform_ai_agents_power.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Неразобранное» in the «Этап» filter of «Маркетинг» and in the agents' dossiers (28.12.2026). Matched by name, not number.
  # Right after the migration: a second apply refuses (sales_unsorted_labels_already_applied), then the suite, insisting on
  # its marker.
  if [[ "$(basename "$migration")" == *_platform_sales_unsorted_labels.sql ]]; then
    sales_unsorted_again_log="$(mktemp -t evo-sales-unsorted-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$sales_unsorted_again_log" 2>&1; then
      echo "the sales unsorted labels migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "sales_unsorted_labels_already_applied" "$sales_unsorted_again_log"; then
      echo "a second apply of the sales unsorted labels migration failed for the wrong reason" >&2
      sed -n '1,60p' "$sales_unsorted_again_log" >&2
      exit 1
    fi
    rm -f "$sales_unsorted_again_log"
    sales_unsorted_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_unsorted_labels.sql </dev/null)"
    printf '%s\n' "$sales_unsorted_log"
    if ! grep -q 'SALES_UNSORTED_LABELS_SUITE_PASSED' <<<"$sales_unsorted_log"; then
      echo "platform_sales_unsorted_labels.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Отчёт продаж»: родители, дата оплаты, чеки, доплаты и рубли (28.12.2026). Matched by name, not number. Right after
  # the migration: a second apply refuses (a499_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_sales_register_payment_fields.sql ]]; then
    sales_payment_again_log="$(mktemp -t evo-sales-payment-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$sales_payment_again_log" 2>&1; then
      echo "the sales payment fields migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a499_already_applied" "$sales_payment_again_log"; then
      echo "a second apply of the sales payment fields migration failed for the wrong reason" >&2
      sed -n '1,60p' "$sales_payment_again_log" >&2
      exit 1
    fi
    rm -f "$sales_payment_again_log"
    sales_payment_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_register_payment_fields.sql </dev/null)"
    printf '%s\n' "$sales_payment_log"
    if ! grep -q 'SRPF_SUITE_PASSED' <<<"$sales_payment_log"; then
      echo "platform_sales_register_payment_fields.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # 504: the contract cost in «Деньги», the contract row that follows it and the removed remainder. A second apply is refused.
  if [[ "$(basename "$migration")" == *_platform_case_cost_in_money.sql ]]; then
    case_cost_again_log="$(mktemp -t evo-case-cost-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$case_cost_again_log" 2>&1; then
      echo "the case cost in money migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a504_already_applied" "$case_cost_again_log"; then
      echo "a second apply of the case cost in money migration failed for the wrong reason" >&2
      sed -n '1,60p' "$case_cost_again_log" >&2
      exit 1
    fi
    rm -f "$case_cost_again_log"
    case_cost_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_cost_in_money.sql </dev/null)"
    printf '%s\n' "$case_cost_log"
    if ! grep -q 'A504_CASE_COST_IN_MONEY_SUITE_PASSED' <<<"$case_cost_log"; then
      echo "platform_case_cost_in_money.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # 505: «Удалить» every row of «Оплата» and «Вернуть». Matched by name. A second apply is refused, then the suite.
  if [[ "$(basename "$migration")" == *_platform_case_payment_restore.sql ]]; then
    case_restore_again_log="$(mktemp -t evo-case-restore-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$case_restore_again_log" 2>&1; then
      echo "the case payment restore migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a505_already_applied" "$case_restore_again_log"; then
      echo "a second apply of the case payment restore migration failed for the wrong reason" >&2
      sed -n '1,60p' "$case_restore_again_log" >&2
      exit 1
    fi
    rm -f "$case_restore_again_log"
    case_restore_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_payment_restore.sql </dev/null)"
    printf '%s\n' "$case_restore_log"
    if ! grep -q 'A505_CASE_PAYMENT_RESTORE_SUITE_PASSED' <<<"$case_restore_log"; then
      echo "platform_case_payment_restore.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # 506: quick replies are packages (name, text, files). A second apply refuses (quick_reply_packages_already_applied), then
  # the suite: the personal version per package, remove and restore, limits, the send of an attachment and the link code.
  if [[ "$(basename "$migration")" == *_platform_quick_reply_packages.sql ]]; then
    quick_reply_packages_again_log="$(mktemp -t evo-quick-reply-packages-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$quick_reply_packages_again_log" 2>&1; then
      echo "the quick reply packages migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "quick_reply_packages_already_applied" "$quick_reply_packages_again_log"; then
      echo "a second apply of the quick reply packages migration failed for the wrong reason" >&2
      sed -n '1,60p' "$quick_reply_packages_again_log" >&2
      exit 1
    fi
    rm -f "$quick_reply_packages_again_log"
    quick_reply_packages_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_quick_reply_packages.sql </dev/null)"
    printf '%s\n' "$quick_reply_packages_log"
    if ! grep -q 'A506_QUICK_REPLY_PACKAGES_SUITE_PASSED' <<<"$quick_reply_packages_log"; then
      echo "platform_quick_reply_packages.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # The client of a call task without a lead. Matched by name. A second apply refuses, then the suite: names and phones
  # appear for those who may read the client, and nobody else learns them.
  if [[ "$(basename "$migration")" == *_platform_task_call_client.sql ]]; then
    task_call_client_again_log="$(mktemp -t evo-task-call-client-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$task_call_client_again_log" 2>&1; then
      echo "the task call client migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "task_call_client_already_applied" "$task_call_client_again_log"; then
      echo "a second apply of the task call client migration failed for the wrong reason" >&2
      sed -n '1,60p' "$task_call_client_again_log" >&2
      exit 1
    fi
    rm -f "$task_call_client_again_log"
    task_call_client_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_task_call_client.sql </dev/null)"
    printf '%s\n' "$task_call_client_log"
    if ! grep -q 'TASK_CALL_CLIENT_SUITE_PASSED' <<<"$task_call_client_log"; then
      echo "platform_task_call_client.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Фото лида на карточке воронки (migration 509, 29.12.2026). Matched by name, not number. Right after the migration: it
  # applies once (a509_already_applied), then the suite, insisting on its marker: only photos of chats the member reads in
  # full, only for the lead's own client, newest chat first, nothing for anyone without the right.
  if [[ "$(basename "$migration")" == *_platform_lead_avatars.sql ]]; then
    t509_again_log="$(mktemp -t evo-t509-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$t509_again_log" 2>&1; then
      echo "migration 509 applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a509_already_applied" "$t509_again_log"; then
      echo "a second apply of migration 509 failed for the wrong reason" >&2
      sed -n '1,60p' "$t509_again_log" >&2
      exit 1
    fi
    rm -f "$t509_again_log"
    lead_avatars_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_lead_avatars.sql </dev/null)"
    printf '%s\n' "$lead_avatars_log"
    if ! grep -q 'A509_LEAD_AVATARS_SUITE_PASSED' <<<"$lead_avatars_log"; then
      echo "platform_lead_avatars.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # 510: the EVO rate for the payment block of a case. Matched by name. A second apply is refused, then the suite.
  if [[ "$(basename "$migration")" == *_platform_case_evo_rates.sql ]]; then
    case_evo_rates_again_log="$(mktemp -t evo-case-evo-rates-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$case_evo_rates_again_log" 2>&1; then
      echo "the case EVO rates migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "a510_already_applied" "$case_evo_rates_again_log"; then
      echo "a second apply of the case EVO rates migration failed for the wrong reason" >&2
      sed -n '1,60p' "$case_evo_rates_again_log" >&2
      exit 1
    fi
    rm -f "$case_evo_rates_again_log"
    case_evo_rates_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_evo_rates.sql </dev/null)"
    printf '%s\n' "$case_evo_rates_log"
    if ! grep -q 'A510_CASE_EVO_RATES_SUITE_PASSED' <<<"$case_evo_rates_log"; then
      echo "platform_case_evo_rates.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Страна» при оформлении продажи — дело встаёт в воронку этой страны. Matched by name. A second apply is refused,
  # then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_sale_destination_country.sql ]]; then
    sale_country_again_log="$(mktemp -t evo-sale-country-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$sale_country_again_log" 2>&1; then
      echo "the sale destination country migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "sale_country_already_applied" "$sale_country_again_log"; then
      echo "a second apply of the sale destination country migration failed for the wrong reason" >&2
      sed -n '1,60p' "$sale_country_again_log" >&2
      exit 1
    fi
    rm -f "$sale_country_again_log"
    sale_country_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sale_destination_country.sql </dev/null)"
    printf '%s\n' "$sale_country_log"
    if ! grep -q 'SDC_SUITE_PASSED' <<<"$sale_country_log"; then
      echo "platform_sale_destination_country.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # China has no «Новые»/«Подбор вузов» step: new China cases start at «Сбор документов», existing ones moved there. A second
  # apply refuses (china_entry_stage_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_china_entry_stage.sql ]]; then
    china_entry_stage_again_log="$(mktemp -t evo-china-entry-stage-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$china_entry_stage_again_log" 2>&1; then
      echo "the China entry stage migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "china_entry_stage_already_applied" "$china_entry_stage_again_log"; then
      echo "a second apply of the China entry stage migration failed for the wrong reason" >&2
      sed -n '1,60p' "$china_entry_stage_again_log" >&2
      exit 1
    fi
    rm -f "$china_entry_stage_again_log"
    china_entry_stage_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_china_entry_stage.sql </dev/null)"
    printf '%s\n' "$china_entry_stage_log"
    if ! grep -q 'CHINA_ENTRY_STAGE_SUITE_PASSED' <<<"$china_entry_stage_log"; then
      echo "platform_china_entry_stage.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «История» дела and search (QA 30.12): a second apply refuses (qa_history_search_already_applied), then the suite, insisting
  # on its marker.
  if [[ "$(basename "$migration")" == *_platform_qa_history_search.sql ]]; then
    qa_history_again_log="$(mktemp -t evo-qa-history-search-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$qa_history_again_log" 2>&1; then
      echo "the QA history and search migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "qa_history_search_already_applied" "$qa_history_again_log"; then
      echo "a second apply of the QA history and search migration failed for the wrong reason" >&2
      sed -n '1,60p' "$qa_history_again_log" >&2
      exit 1
    fi
    rm -f "$qa_history_again_log"
    qa_history_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_qa_history_search.sql </dev/null)"
    printf '%s\n' "$qa_history_log"
    if ! grep -q 'QA_HISTORY_SEARCH_SUITE_PASSED' <<<"$qa_history_log"; then
      echo "platform_qa_history_search.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Task findings of the QA run of 30.12.2026, matched by name: the step task is authored by the person who saved the
  # step (nobody is told about their own step), a returned step task is the step again or an ordinary task, and a
  # completed student task's result is read only by who may open it. A second apply refuses (qa_tasks_already_applied),
  # then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_qa_tasks.sql ]]; then
    qa_tasks_again_log="$(mktemp -t evo-qa-tasks-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$qa_tasks_again_log" 2>&1; then
      echo "the QA tasks migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "qa_tasks_already_applied" "$qa_tasks_again_log"; then
      echo "a second apply of the QA tasks migration failed for the wrong reason" >&2
      sed -n '1,60p' "$qa_tasks_again_log" >&2
      exit 1
    fi
    rm -f "$qa_tasks_again_log"
    qa_tasks_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_qa_tasks.sql </dev/null)"
    printf '%s\n' "$qa_tasks_log"
    if ! grep -q 'QA_TASKS_SUITE_PASSED' <<<"$qa_tasks_log"; then
      echo "platform_qa_tasks.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # QA fixes of 30.12 on the boards and «WhatsApp»: a test lead is not counted in «Неразобранное», and the chat asks the
  # database whether the lead card opens. Matched by name. A second apply is refused, then the suite, with its marker.
  if [[ "$(basename "$migration")" == *_platform_qa_boards.sql ]]; then
    qa_boards_again_log="$(mktemp -t evo-qa-boards-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$qa_boards_again_log" 2>&1; then
      echo "the QA boards migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "qa_boards_already_applied" "$qa_boards_again_log"; then
      echo "a second apply of the QA boards migration failed for the wrong reason" >&2
      sed -n '1,60p' "$qa_boards_again_log" >&2
      exit 1
    fi
    rm -f "$qa_boards_again_log"
    qa_boards_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_qa_boards.sql </dev/null)"
    printf '%s\n' "$qa_boards_log"
    if ! grep -q 'QA_BOARDS_SUITE_PASSED' <<<"$qa_boards_log"; then
      echo "platform_qa_boards.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # The catalogue's «today» by Bishkek (QA №73): with current_date behind Bishkek today is accepted, with it ahead tomorrow
  # is still refused; stamps and ageDays use the Bishkek day. Matched by name. A second apply is refused, then the suite.
  if [[ "$(basename "$migration")" == *_platform_catalog_bishkek_dates.sql ]]; then
    bishkek_dates_again_log="$(mktemp -t evo-bishkek-dates-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$bishkek_dates_again_log" 2>&1; then
      echo "the catalogue Bishkek dates migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "catalog_bishkek_dates_already_applied" "$bishkek_dates_again_log"; then
      echo "a second apply of the catalogue Bishkek dates migration failed for the wrong reason" >&2
      sed -n '1,60p' "$bishkek_dates_again_log" >&2
      exit 1
    fi
    rm -f "$bishkek_dates_again_log"
    bishkek_dates_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_catalog_bishkek_dates.sql </dev/null)"
    printf '%s\n' "$bishkek_dates_log"
    if ! grep -q 'A520_CATALOG_BISHKEK_DATES_SUITE_PASSED' <<<"$bishkek_dates_log"; then
      echo "platform_catalog_bishkek_dates.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # A contact edit made on a lead shows in the «История» of that person's student case (QA 30.12, п. 35). Matched by name.
  # A second apply refuses (case_history_lead_contacts_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_case_history_lead_contacts.sql ]]; then
    case_lead_contacts_again_log="$(mktemp -t evo-case-lead-contacts-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$case_lead_contacts_again_log" 2>&1; then
      echo "the case history lead contacts migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "case_history_lead_contacts_already_applied" "$case_lead_contacts_again_log"; then
      echo "a second apply of the case history lead contacts migration failed for the wrong reason" >&2
      sed -n '1,60p' "$case_lead_contacts_again_log" >&2
      exit 1
    fi
    rm -f "$case_lead_contacts_again_log"
    case_lead_contacts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_case_history_lead_contacts.sql </dev/null)"
    printf '%s\n' "$case_lead_contacts_log"
    if ! grep -q 'A522_CASE_HISTORY_LEAD_CONTACTS_SUITE_PASSED' <<<"$case_lead_contacts_log"; then
      echo "platform_case_history_lead_contacts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Долги студентов»: a sale of a lead with two cases is counted once (QA 30.12, п. 74). Matched by name. A second apply
  # refuses (student_debts_one_case_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_student_debts_one_case_per_sale.sql ]]; then
    debts_one_case_again_log="$(mktemp -t evo-debts-one-case-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$debts_one_case_again_log" 2>&1; then
      echo "the student debts one case migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "student_debts_one_case_already_applied" "$debts_one_case_again_log"; then
      echo "a second apply of the student debts one case migration failed for the wrong reason" >&2
      sed -n '1,60p' "$debts_one_case_again_log" >&2
      exit 1
    fi
    rm -f "$debts_one_case_again_log"
    debts_one_case_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_student_debts_one_case.sql </dev/null)"
    printf '%s\n' "$debts_one_case_log"
    if ! grep -q 'STUDENT_DEBTS_ONE_CASE_SUITE_PASSED' <<<"$debts_one_case_log"; then
      echo "platform_student_debts_one_case.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Отчёт «Маркетинга» «Директора». Matched by name, not number. A second apply is refused, then the suite proves that the
  # agent's numbers equal the screen's and who may call.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_marketing_report.sql ]]; then
    agent_marketing_again_log="$(mktemp -t evo-agent-marketing-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$agent_marketing_again_log" 2>&1; then
      echo "the agent marketing report migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "amr_already_applied" "$agent_marketing_again_log"; then
      echo "a second apply of the agent marketing report migration failed for the wrong reason" >&2
      sed -n '1,60p' "$agent_marketing_again_log" >&2
      exit 1
    fi
    rm -f "$agent_marketing_again_log"
    agent_marketing_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_marketing_report.sql </dev/null)"
    printf '%s\n' "$agent_marketing_log"
    if ! grep -q 'AMR_MARKETING_REPORT_SUITE_PASSED' <<<"$agent_marketing_log"; then
      echo "platform_ai_agent_marketing_report.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Curator agent tools (platform_ai_agent_curator_tools): get_case_anketa, four case proposals the curator accepts, slot
  # deadlines through one command, and the direction check of every curator tool. A second apply refuses, then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_curator_tools.sql ]]; then
    ct_again_log="$(mktemp -t evo-curator-tools-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$ct_again_log" 2>&1; then
      echo "the curator tools migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "curator_tools_already_applied" "$ct_again_log"; then
      echo "a second apply of the curator tools migration failed for the wrong reason" >&2
      sed -n '1,60p' "$ct_again_log" >&2
      exit 1
    fi
    rm -f "$ct_again_log"
    ct_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_curator_tools.sql </dev/null)"
    printf '%s\n' "$ct_log"
    if ! grep -q 'CURATOR_TOOLS_SUITE_PASSED' <<<"$ct_log"; then
      echo "platform_ai_agent_curator_tools.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Curator auto mode (platform_ai_agent_autopilot): off by default, dry run, limits, quiet hours, rights. A second apply
  # refuses, then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_autopilot.sql ]]; then
    ap_again_log="$(mktemp -t evo-curator-autopilot-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$ap_again_log" 2>&1; then
      echo "the curator auto mode migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "autopilot_already_applied" "$ap_again_log"; then
      echo "a second apply of the curator auto mode migration failed for the wrong reason" >&2
      sed -n '1,60p' "$ap_again_log" >&2
      exit 1
    fi
    rm -f "$ap_again_log"
    ap_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_autopilot.sql </dev/null)"
    printf '%s\n' "$ap_log"
    if ! grep -q 'AUTOPILOT_SUITE_PASSED' <<<"$ap_log"; then
      echo "platform_ai_agent_autopilot.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Отчёты ОП «Директора» (31.12.2026). Matched by name, not number. A second apply is refused, then the suite proves that
  # the agent's numbers equal the screens' and who may call the tools.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_sales_reports.sql ]]; then
    agent_reports_again_log="$(mktemp -t evo-agent-reports-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$agent_reports_again_log" 2>&1; then
      echo "the agent sales reports migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "agent_sales_reports_already_applied" "$agent_reports_again_log"; then
      echo "a second apply of the agent sales reports migration failed for the wrong reason" >&2
      sed -n '1,60p' "$agent_reports_again_log" >&2
      exit 1
    fi
    rm -f "$agent_reports_again_log"
    agent_reports_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_sales_reports.sql </dev/null)"
    printf '%s\n' "$agent_reports_log"
    if ! grep -q 'AI_AGENT_SALES_REPORTS_SUITE_PASSED' <<<"$agent_reports_log"; then
      echo "platform_ai_agent_sales_reports.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Отчёт ОЗО»: инструмент admissions_report агента director. Matched by name, not number. A second apply refuses
  # (admissions_report_already_applied), then the suite: only the director through service_role, the numbers on a fixed
  # synthetic set of cases, filters and the other organization.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_admissions_report.sql ]]; then
    admissions_report_again_log="$(mktemp -t evo-admissions-report-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$admissions_report_again_log" 2>&1; then
      echo "the admissions report migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "admissions_report_already_applied" "$admissions_report_again_log"; then
      echo "a second apply of the admissions report migration failed for the wrong reason" >&2
      sed -n '1,60p' "$admissions_report_again_log" >&2
      exit 1
    fi
    rm -f "$admissions_report_again_log"
    admissions_report_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_admissions_report.sql </dev/null)"
    printf '%s\n' "$admissions_report_log"
    if ! grep -q 'ADMISSIONS_REPORT_SUITE_PASSED' <<<"$admissions_report_log"; then
      echo "platform_ai_agent_admissions_report.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # B2B-отчёт «Директора». Matched by name, not number. Right after the migration: a second apply refuses
  # (agent_b2b_report_already_applied), then the suite, insisting on its marker: the report's rows are «Партнёры» without
  # names or text, leads moved to «Сотрудничество» are the funnel's stage entries, only the director calls it.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_b2b_report.sql ]]; then
    agent_b2b_again_log="$(mktemp -t evo-agent-b2b-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$agent_b2b_again_log" 2>&1; then
      echo "the agent B2B report migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "agent_b2b_report_already_applied" "$agent_b2b_again_log"; then
      echo "a second apply of the agent B2B report migration failed for the wrong reason" >&2
      sed -n '1,60p' "$agent_b2b_again_log" >&2
      exit 1
    fi
    rm -f "$agent_b2b_again_log"
    agent_b2b_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_b2b_report.sql </dev/null)"
    printf '%s\n' "$agent_b2b_log"
    if ! grep -q 'AI_AGENT_B2B_REPORT_SUITE_PASSED' <<<"$agent_b2b_log"; then
      echo "platform_ai_agent_b2b_report.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Ночной режим «Помощника» через Wazzup: оба новых выключателя выключены, выключенное не отправляет, защита перед
  # самой отправкой, эхо своего ответа, Instagram и партнёрские чаты. Matched by name. A second apply is refused
  # (a547_already_applied), then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_autosend_wazzup.sql ]]; then
    autosend_wazzup_again_log="$(mktemp -t evo-autosend-wazzup-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$autosend_wazzup_again_log" 2>&1; then
      echo "the night Wazzup migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "already_applied" "$autosend_wazzup_again_log"; then
      echo "a second apply of the night Wazzup migration failed for the wrong reason" >&2
      sed -n '1,60p' "$autosend_wazzup_again_log" >&2
      exit 1
    fi
    rm -f "$autosend_wazzup_again_log"
    autosend_wazzup_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_autosend_wazzup.sql </dev/null)"
    printf '%s\n' "$autosend_wazzup_log"
    if ! grep -q 'AUTOSEND_WAZZUP_SUITE_PASSED' <<<"$autosend_wazzup_log"; then
      echo "platform_ai_autosend_wazzup.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Пакеты в ночном режиме, часть 1: разрешение администратора, список для агента и снимок частей. Matched by name. A
  # second apply is refused (a548_already_applied), then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_autosend_packages.sql ]]; then
    autosend_packages_again_log="$(mktemp -t evo-autosend-packages-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$autosend_packages_again_log" 2>&1; then
      echo "the night packages migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "already_applied" "$autosend_packages_again_log"; then
      echo "a second apply of the night packages migration failed for the wrong reason" >&2
      sed -n '1,60p' "$autosend_packages_again_log" >&2
      exit 1
    fi
    rm -f "$autosend_packages_again_log"
    autosend_packages_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_autosend_packages.sql </dev/null)"
    printf '%s\n' "$autosend_packages_log"
    if ! grep -q 'AUTOSEND_PACKAGES_SUITE_PASSED' <<<"$autosend_packages_log"; then
      echo "platform_ai_autosend_packages.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Пакеты в ночном режиме, часть 2: доставка частей той же цепочкой. Matched by name. A second apply is refused
  # (a549_already_applied), then the suite.
  if [[ "$(basename "$migration")" == *_platform_ai_autosend_part_delivery.sql ]]; then
    autosend_parts_again_log="$(mktemp -t evo-autosend-parts-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$autosend_parts_again_log" 2>&1; then
      echo "the night part delivery migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "already_applied" "$autosend_parts_again_log"; then
      echo "a second apply of the night part delivery migration failed for the wrong reason" >&2
      sed -n '1,60p' "$autosend_parts_again_log" >&2
      exit 1
    fi
    rm -f "$autosend_parts_again_log"
    autosend_parts_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_autosend_parts.sql </dev/null)"
    printf '%s\n' "$autosend_parts_log"
    if ! grep -q 'AUTOSEND_PARTS_SUITE_PASSED' <<<"$autosend_parts_log"; then
      echo "platform_ai_autosend_parts.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Лиды и конверсия» на «Сегодня» (31.12.2026). Matched by name, not number. A second apply is refused, then the suite
  # proves the numbers by period, source and owner, amoCRM and telephony calls apart, partners not counted, the department
  # or own leads by role, and the refusals for curators and anon.
  if [[ "$(basename "$migration")" == *_platform_sales_conversion_dashboard.sql ]]; then
    sales_conversion_again_log="$(mktemp -t evo-sales-conversion-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$sales_conversion_again_log" 2>&1; then
      echo "the sales conversion dashboard migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "sales_conversion_already_applied" "$sales_conversion_again_log"; then
      echo "a second apply of the sales conversion dashboard migration failed for the wrong reason" >&2
      sed -n '1,60p' "$sales_conversion_again_log" >&2
      exit 1
    fi
    rm -f "$sales_conversion_again_log"
    sales_conversion_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_sales_conversion_dashboard.sql </dev/null)"
    printf '%s\n' "$sales_conversion_log"
    if ! grep -q 'SALES_CONVERSION_SUITE_PASSED' <<<"$sales_conversion_log"; then
      echo "platform_sales_conversion_dashboard.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Финансовый отчёт»: one sale — one case for the month's money, totals by country and the payment schedule
  # (31.12.2026). Matched by name, not number. A second apply refuses (finance_dashboard_already_applied), then the suite,
  # insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_finance_dashboard.sql ]]; then
    finance_dashboard_again_log="$(mktemp -t evo-finance-dashboard-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$finance_dashboard_again_log" 2>&1; then
      echo "the finance dashboard migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "finance_dashboard_already_applied" "$finance_dashboard_again_log"; then
      echo "a second apply of the finance dashboard migration failed for the wrong reason" >&2
      sed -n '1,60p' "$finance_dashboard_again_log" >&2
      exit 1
    fi
    rm -f "$finance_dashboard_again_log"
    finance_dashboard_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_finance_dashboard.sql </dev/null)"
    printf '%s\n' "$finance_dashboard_log"
    if ! grep -q 'FINANCE_DASHBOARD_SUITE_PASSED' <<<"$finance_dashboard_log"; then
      echo "platform_finance_dashboard.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # The company expenses journal («Финансы → Расходы»). Matched by name, not number. A second apply refuses
  # (company_expenses_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_company_expenses.sql ]]; then
    company_expenses_again_log="$(mktemp -t evo-company-expenses-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$company_expenses_again_log" 2>&1; then
      echo "the company expenses migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "company_expenses_already_applied" "$company_expenses_again_log"; then
      echo "a second apply of the company expenses migration failed for the wrong reason" >&2
      sed -n '1,60p' "$company_expenses_again_log" >&2
      exit 1
    fi
    rm -f "$company_expenses_again_log"
    company_expenses_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_company_expenses.sql </dev/null)"
    printf '%s\n' "$company_expenses_log"
    if ! grep -q 'COMPANY_EXPENSES_SUITE_PASSED' <<<"$company_expenses_log"; then
      echo "platform_company_expenses.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Директор»: расходы компании (01.01.2027). A second apply is refused, then the suite compares the tool's numbers.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_expenses_report.sql ]]; then
    expenses_report_again_log="$(mktemp -t evo-agent-expenses-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$expenses_report_again_log" 2>&1; then
      echo "the agent expenses report migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "agent_expenses_report_already_applied" "$expenses_report_again_log"; then
      echo "a second apply of the agent expenses report migration failed for the wrong reason" >&2
      sed -n '1,60p' "$expenses_report_again_log" >&2
      exit 1
    fi
    rm -f "$expenses_report_again_log"
    expenses_report_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_expenses_report.sql </dev/null)"
    printf '%s\n' "$expenses_report_log"
    if ! grep -q 'AI_AGENT_EXPENSES_REPORT_SUITE_PASSED' <<<"$expenses_report_log"; then
      echo "platform_ai_agent_expenses_report.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Closer и входящее: в запуске по сообщению клиента он не пишет ответ (помощник в чате). Matched by name, not number.
  # A second apply refuses (closer_no_reply_already_applied), then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_ai_agent_closer_no_reply.sql ]]; then
    closer_again_log="$(mktemp -t evo-closer-no-reply-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$closer_again_log" 2>&1; then
      echo "the Closer no-reply migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "closer_no_reply_already_applied" "$closer_again_log"; then
      echo "a second apply of the Closer no-reply migration failed for the wrong reason" >&2
      sed -n '1,60p' "$closer_again_log" >&2
      exit 1
    fi
    rm -f "$closer_again_log"
    closer_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_agent_closer_no_reply.sql </dev/null)"
    printf '%s\n' "$closer_log"
    if ! grep -q 'CNR_CLOSER_NO_REPLY_SUITE_PASSED' <<<"$closer_log"; then
      echo "platform_ai_agent_closer_no_reply.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «Кто отвечает на входящее»: one place for student support, partner or sales, WhatsApp and Instagram alike.
  # Matched by name. A second apply is refused, then the suite.
  if [[ "$(basename "$migration")" == *_platform_inbound_route.sql ]]; then
    inbound_route_again_log="$(mktemp -t evo-inbound-route-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$inbound_route_again_log" 2>&1; then
      echo "the inbound route migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "inbound_route_already_applied" "$inbound_route_again_log"; then
      echo "a second apply of the inbound route migration failed for the wrong reason" >&2
      sed -n '1,60p' "$inbound_route_again_log" >&2
      exit 1
    fi
    rm -f "$inbound_route_again_log"
    inbound_route_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_inbound_route.sql </dev/null)"
    printf '%s\n' "$inbound_route_log"
    if ! grep -q 'RTE_INBOUND_ROUTE_SUITE_PASSED' <<<"$inbound_route_log"; then
      echo "platform_inbound_route.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # «На уточнении» не отдаётся поиском ИИ (план владельца 01.01.2027). Matched by name, not number. Right after the
  # migration: a second apply refuses, then the suite, insisting on its marker.
  if [[ "$(basename "$migration")" == *_platform_ai_knowledge_review_filter.sql ]]; then
    knowledge_review_again_log="$(mktemp -t evo-knowledge-review-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$knowledge_review_again_log" 2>&1; then
      echo "the knowledge-review-filter migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "knowledge_review_filter_already_applied" "$knowledge_review_again_log"; then
      echo "a second apply of the knowledge-review-filter migration failed for the wrong reason" >&2
      sed -n '1,60p' "$knowledge_review_again_log" >&2
      exit 1
    fi
    rm -f "$knowledge_review_again_log"
    knowledge_review_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_ai_knowledge_review_filter.sql </dev/null)"
    printf '%s\n' "$knowledge_review_log"
    if ! grep -q 'AKR_KNOWLEDGE_REVIEW_FILTER_SUITE_PASSED' <<<"$knowledge_review_log"; then
      echo "platform_ai_knowledge_review_filter.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
  # Курсы китайского с записью: a second apply is refused (chinese_courses_already_applied), then the suite, insisting
  # on its marker.
  if [[ "$(basename "$migration")" == *_platform_chinese_courses.sql ]]; then
    chinese_courses_again_log="$(mktemp -t evo-chinese-courses-again.XXXXXX)"
    if docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f "/workspace/$migration" >"$chinese_courses_again_log" 2>&1; then
      echo "the Chinese courses migration applied twice" >&2
      exit 1
    fi
    if ! grep -Fq "chinese_courses_already_applied" "$chinese_courses_again_log"; then
      echo "a second apply of the Chinese courses migration failed for the wrong reason" >&2
      sed -n '1,60p' "$chinese_courses_again_log" >&2
      exit 1
    fi
    rm -f "$chinese_courses_again_log"
    chinese_courses_log="$(docker exec "$container_name" \
      psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
      -f /workspace/supabase/tests/platform_chinese_courses.sql </dev/null)"
    printf '%s\n' "$chinese_courses_log"
    if ! grep -q 'PCC_CHINESE_COURSES_SUITE_PASSED' <<<"$chinese_courses_log"; then
      echo "platform_chinese_courses.sql did not reach its PASSED marker" >&2
      exit 1
    fi
  fi
done < <(
  cd "$repo_root"
  find supabase/migrations -maxdepth 1 -type f -name '*.sql' | sort
)

if [[ "$chain_mode" == "fast" ]] && (( fast_applied != ${#fast_migrations[@]} )); then
  echo "Fast mode applied ${fast_applied} migration(s), but the planner listed ${#fast_migrations[@]}" >&2
  exit 1
fi

# Save mode: the database exactly as the last migration left it, before any end-of-chain check touches it. Stop Postgres
# cleanly (the image's stop signal is SIGINT = fast shutdown), copy the data directory out, start the same container
# again so the end-of-chain checks below run on the saved state. The manifest is written only at the very end of a green
# run, so a failed run leaves no usable baseline.
if [[ "$boundary_mode" == "save" ]]; then
  echo "Saving the migration baseline into $baseline_dir"
  node "$deadline_runner" 180000 docker stop --timeout 150 "$container_name" >/dev/null
  if ! docker logs --tail 40 "$container_name" 2>&1 | grep -q "database system is shut down"; then
    echo "Postgres did not shut down cleanly; refusing to save a baseline" >&2
    exit 1
  fi
  docker cp "$container_name:$postgres_data_dir" - \
    | zstd -q -3 -T0 -o "$baseline_dir/$baseline_archive_name.partial"
  mv -- "$baseline_dir/$baseline_archive_name.partial" "$baseline_dir/$baseline_archive_name"
  node "$deadline_runner" 120000 docker start "$container_name" >/dev/null
  wait_for_postgres_healthy
fi

# «Сегодня» — сроки вузов на 14 дней (Э3, PLAN_CHANGES 27.09.2026): no
# migration, the band reuses 145's admissions_deadline_page_v1. The suite runs
# on the LATEST chain, after every migration, with members modelled like
# production (coarse role NULL, the production bundles, as in 244's suite):
# a curator reads the deadlines of the own active cases only, the Admissions
# Manager those of its department, the Admin every active case; the Sales
# Manager, a case reader without application.manage, the Student, no
# membership and anon are refused; the window, the submitted and NULL-program
# applications, and the read's definer, search_path and grants.
docker exec "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
  -f /workspace/supabase/tests/platform_today_university_deadlines.sql

# «Права актора один раз на запрос» (migration 310, PLAN_CHANGES 19.10.2026), second run: on the
# LATEST chain, after every migration. The set primitives re-express the per-row rule of the access
# chain; this run (pw_sets_only: no released bodies, no page comparisons) pins the md5 of every function
# they mirror and proves, for every actor of its fixture and in a seeded fuzz, that the sets still equal
# the live per-row answers, and that every replaced read returns what the per-row rule allows. A later
# migration that changes the access chain fails here until the primitives and the anchors in the suite
# are updated together; if the FIXTURE breaks, fix the fixture, do not weaken the checks.
run_permission_once_suite "-v pw_sets_only=1"

# «Поиск и фильтр по стране дела» (migration 375): the rule lives in the bodies of four reads that other migrations also
# patch. The 375 suite ran right after 375; this check, on the LATEST chain, fails when a later migration replaces one of
# the four bodies from an older copy and the country rule silently disappears (the search stops finding «Китай» by CN and
# China, the board filter stops taking one country). A later migration must patch the body by fragment, as 370 and 375 do.
docker exec -i "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
DO $a375_end_of_chain$
DECLARE
  routine TEXT;
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'platform.staff_student_case_page(integer,timestamp with time zone,uuid,platform.student_case_state,text,uuid,text,uuid,text)',
    'platform.staff_student_case_queue_v1(text,integer,text,text,text,uuid,text,text)',
    'platform.staff_student_case_queue_counts_v1(text,text,uuid,text,text)',
    'platform.staff_admissions_pipeline_board_v1(uuid,text,text,text)'
  ] LOOP
    IF to_regprocedure(routine) IS NULL
      OR strpos(pg_get_functiondef(to_regprocedure(routine)), 'platform_private.case_country_spellings(') = 0 THEN
      RAISE EXCEPTION 'a375_rule_lost_at_end_of_chain: % no longer carries the country rule of migration 375', routine
        USING ERRCODE = '55000';
    END IF;
  END LOOP;
END
$a375_end_of_chain$;
SQL

# «История» дела называет платёж суммой и названием (migration 376): the knowledge-base export must stay without the amount and the
# title of a payment (owner decision of 27.11.2026). The 376 suite ran right after 376; this check, on the LATEST chain, fails
# when a later migration replaces the export function from an older copy (203) and the key `payment_detail` is no longer
# removed from the events of the page «История дела». A later migration must patch the body by fragment, as 376 does.
docker exec -i "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" <<'SQL'
DO $a376_end_of_chain$
BEGIN
  IF to_regprocedure('platform_private.kb_canonical_snapshots(uuid,jsonb)') IS NULL
    OR strpos(pg_get_functiondef(to_regprocedure('platform_private.kb_canonical_snapshots(uuid,jsonb)')), '- ''payment_detail''') = 0 THEN
    RAISE EXCEPTION 'a376_export_strip_lost_at_end_of_chain: the knowledge-base export no longer removes payment_detail from the history events'
      USING ERRCODE = '55000';
  END IF;
END
$a376_end_of_chain$;
SQL

# Единый каталог документов (migration 406, задача владельца 07.12.2026): on the LATEST chain the kinds, groups, exact label
# aliases and default checklists of the database must equal src/lib/portal/document-catalog.ts (rule 1, one source of truth). A
# later migration or a catalog edit that leaves the other side behind fails here. The catalog file is a migration-boundary path
# (scripts/checks/classify-pr-changes.mjs), so editing it alone runs this check too.
document_catalog_log="$(mktemp -t evo-document-catalog.XXXXXX)"
docker exec "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -At -h 127.0.0.1 -U postgres -d "$test_database" \
  -f /workspace/supabase/tests/platform_document_catalog_state.sql \
  >"$document_catalog_log"
node --experimental-strip-types \
  "$repo_root/scripts/checks/check-document-catalog-sql.mjs" \
  "$document_catalog_log"
rm -f "$document_catalog_log"

# director_reconciliation (план исправлений агентов, 5.2 п. 7): на выдуманных данных числа инструментов агента «Директор»
# сверяются с функциями экранов CRM; расхождение останавливает прогон. Всё внутри одной транзакции с ROLLBACK. Только
# встроенные модули node (в этом задании CI нет `npm ci`). Новый инструмент — строка в director-reconciliation/rows.mjs.
node --experimental-strip-types \
  "$repo_root/scripts/checks/director-reconciliation.mjs" \
  --container "$container_name" \
  --database "$test_database"

# P7A journal contract (fix for PLAN_CHANGES 29.09.2026 — «Журнал действий»:
# контракт аудита отстал от сервера): proves src/lib/platform-audit.ts's
# allowlists against the LIVE platform_private.p7a_safe_audit_actions/
# p7a_safe_audit_resource_types/p7a_changed_field_codes on the latest chain,
# by inserting one platform.audit_events row per current server-safe action,
# reading them back through the real platform.search_audit_events() as a
# Platform Admin, and printing the server contract plus every read page to
# stdout for scripts/checks/check-platform-audit-journal-contract.mjs to replay
# through the real TS normalizer. Since migration 257 it also proves the
# actor label of 'user' rows (Student / Staff / the neutral User, by the side
# of the actor's membership) and replays that page through the same
# normalizer. See the suite's own header for the full proof.
docker exec "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
  -f /workspace/supabase/tests/platform_audit_journal_contract.sql \
  >"$p7aj_journal_contract_log"
node --experimental-strip-types \
  "$repo_root/scripts/checks/check-platform-audit-journal-contract.mjs" \
  "$p7aj_journal_contract_log"

docker exec "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
  -f /workspace/supabase/tests/authorization_policies.sql

docker exec "$container_name" \
  psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U postgres -d "$test_database" \
  -f /workspace/supabase/tests/authorization_inventory.sql

if [[ "$boundary_mode" == "save" ]]; then
  node "$baseline_planner" manifest --repo "$repo_root" --dir "$baseline_dir" \
    --image "$postgres_image" --image-id "$postgres_image_id"
fi

printf 'Verified disposable authorization database with %s (%s).\n' \
  "$postgres_image" \
  "${postgres_image_id:0:19}"
if [[ "$chain_mode" == "fast" ]]; then
  printf 'Migration boundary ran in FAST mode: baseline plus %s new migration(s); all end-of-chain checks ran.\n' \
    "${#fast_migrations[@]}"
else
  printf 'Migration boundary ran the FULL chain.\n'
fi
