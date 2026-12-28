#!/usr/bin/env node
/**
 * Свои фото пяти карточек каталога (задача владельца 29.12.2026, миграция 500).
 *
 *   node scripts/catalog/card-photo-keys-sql.mjs [--commit] > card-photo-keys.sql
 *
 * Скрипт печатает SQL и ничего не выполняет. Без --commit транзакция заканчивается ROLLBACK (сухой прогон с отчётом).
 * Новая версия карточки — живая опубликованная версия, в которой изменён только photoKey; её создают те же RPC, что
 * Admin-публикация в CRM. Прежний ключ обязан быть ожидаемым (`from`), иначе вся транзакция прерывается. Повтор ничего не
 * дублирует: карточка с новым ключом пропускается (current).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ORGANIZATION_ID } from "./malaysia-universities-sql.mjs";

export const CARD_PHOTO_KEYS = Object.freeze([
  { country: "MY", name: "INTI College Sabah", from: null, to: "inti-sabah" },
  { country: "MY", name: "Sunway College", from: "sunway", to: "sunway-college" },
  { country: "CN", name: "Southwest University of Science and Technology", from: null, to: "southwest-university-of-science-and-technology" },
  { country: "CN", name: "Xuzhou University of Technology", from: null, to: "xuzhou-university-of-technology" },
  { country: "CN", name: "Yangzhou University", from: null, to: "yangzhou-university" },
]);

const text = (value) => {
  if (value === null) return "NULL";
  if (!/^[A-Za-z0-9 '-]+$/u.test(value)) throw new Error("unexpected characters in a card list value");
  return `'${value.replaceAll("'", "''")}'`;
};

export function buildSql({ commit = false, cards = CARD_PHOTO_KEYS, library } = {}) {
  if (cards.length === 0) throw new Error("no cards");
  for (const card of cards) if (!Object.hasOwn(library, card.to)) throw new Error(`${card.to} is missing from the photo library`);
  return `\\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '120s';
CREATE TEMP TABLE a_cards (ord INT PRIMARY KEY, country TEXT NOT NULL, name TEXT NOT NULL, old_key TEXT, new_key TEXT NOT NULL);
INSERT INTO a_cards VALUES
${cards.map((card, index) => `  (${index + 1}, ${text(card.country)}, ${text(card.name)}, ${text(card.from)}, ${text(card.to)})`).join(",\n")};
CREATE TEMP TABLE a_report (ord INT, name TEXT, state TEXT, photo_key TEXT, version_before BIGINT, version_after BIGINT);
SELECT m.id AS actor_membership, p.auth_user_id AS actor_sub
FROM platform.organization_memberships m JOIN platform.profiles p ON p.id = m.profile_id
WHERE m.organization_id = '${ORGANIZATION_ID}' AND m.status = 'active' AND p.status = 'active' AND m.is_system_admin
ORDER BY m.created_at LIMIT 1 \\gset
SELECT set_config('request.jwt.claims', json_build_object('sub', :'actor_sub', 'role', 'authenticated',
  'platform_membership_id', :'actor_membership', 'platform_organization_id', '${ORGANIZATION_ID}')::text, TRUE) \\g /dev/null
SELECT set_config('request.jwt.claim.sub', :'actor_sub', TRUE) \\g /dev/null
DO $run$
DECLARE
  org CONSTANT UUID := '${ORGANIZATION_ID}';
  c RECORD; inst UUID; ver BIGINT; old JSONB; next JSONB; st TEXT; draft JSONB;
BEGIN
  FOR c IN SELECT * FROM a_cards ORDER BY ord LOOP
    SELECT i.id INTO inst FROM platform.catalog_institutions i
    WHERE i.organization_id = org AND i.institution_kind = 'university' AND i.country_code = c.country
      AND platform_private.normalize_catalog_institution_name(i.institution_name) = platform_private.normalize_catalog_institution_name(c.name);
    IF inst IS NULL THEN RAISE EXCEPTION 'card % is not in the catalogue', c.name; END IF;
    old := NULL; ver := NULL;
    SELECT p.version, p.content INTO ver, old FROM platform_private.university_catalog_publications p
    WHERE p.organization_id = org AND p.institution_id = inst AND p.status = 'published' ORDER BY p.version DESC LIMIT 1;
    IF old IS NULL THEN RAISE EXCEPTION 'card % has no published version', c.name; END IF;
    IF old ->> 'photoKey' IS NOT DISTINCT FROM c.new_key THEN
      st := 'current';
    ELSIF old ->> 'photoKey' IS NOT DISTINCT FROM c.old_key THEN
      st := 'photo';
      next := jsonb_set(old, '{photoKey}', to_jsonb(c.new_key));
      EXECUTE 'SET LOCAL ROLE authenticated';
      draft := platform.stage_university_catalog_publication(org, inst, ver, next, 'Своё фото вуза: ' || c.new_key,
        md5('evo-card-photo-key:' || c.new_key || ':' || ver || ':stage')::UUID);
      PERFORM platform.review_university_catalog_publication(org, (draft ->> 'draftId')::UUID, 'publish',
        md5('evo-card-photo-key:' || c.new_key || ':' || ver || ':publish')::UUID);
      EXECUTE 'RESET ROLE';
      IF (SELECT p.content FROM platform_private.university_catalog_publications p
          WHERE p.organization_id = org AND p.institution_id = inst AND p.status = 'published' ORDER BY p.version DESC LIMIT 1) - 'photoKey'
         IS DISTINCT FROM old - 'photoKey' THEN
        RAISE EXCEPTION 'card % changed in more than its photo', c.name;
      END IF;
    ELSE
      RAISE EXCEPTION 'card % has another photo key now: refusing', c.name;
    END IF;
    INSERT INTO a_report VALUES (c.ord, c.name, st, c.new_key, ver,
      (SELECT max(p.version) FROM platform_private.university_catalog_publications p
       WHERE p.organization_id = org AND p.institution_id = inst AND p.status = 'published'));
  END LOOP;
END
$run$;
SELECT 'CARD', name, state, photo_key, version_before, version_after FROM a_report ORDER BY ord;
${commit ? "COMMIT" : "ROLLBACK"};
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--commit")) { process.stderr.write("Usage: node scripts/catalog/card-photo-keys-sql.mjs [--commit]\n"); process.exit(1); }
  const library = JSON.parse(readFileSync(new URL("../../src/lib/university-photo-library.json", import.meta.url), "utf8"));
  process.stdout.write(buildSql({ commit: args.includes("--commit"), library }));
}
