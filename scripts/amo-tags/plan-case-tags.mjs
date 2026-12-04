#!/usr/bin/env node
// Перенос тегов amoCRM (воронка «Китай») на дела CRM — план и SQL (решение владельца 04.12.2026). Ничего не выполняет и ничего
// не пишет в базу: читает выгрузку `collect-cn-lead-tags.browser.js` и сопоставление «сделка → дело», считает и пишет два
// SQL-файла (mode 600) в папку, которую ей дали: пробный прогон с откатом и тот же прогон с commit.
//
// Сопоставление — только по внешнему id сделки amoCRM у лида дела (`platform.external_identifiers`, source_system = amocrm,
// external_object_type = lead) — тот же источник, что у переноса 02.12. Его даёт запрос `--mapping-sql` (только чтение);
// результат запроса — JSON-массив { "case_id", "deal_id" } в файле. Сделка без дела и сделка с несколькими делами не
// переносятся, а считаются; имён и содержимого нигде не печатается — только числа.
//
// Запись — функцией приложения `platform.case_tag_add_v1` (миграция 397) от имени системного администратора: те же права,
// журнал и одно имя на организацию. Идентификатор запроса — uuid v5 от (организация, сделка, тег): повторный запуск того же
// файла ничего не добавляет (база вернёт прежний итог). Повтор — от имени того же администратора: другой актёр с тем же
// идентификатором получит отказ «запрос уже был».
//
//   node scripts/amo-tags/plan-case-tags.mjs --mapping-sql --org <uuid>            → запрос сопоставления
//   node scripts/amo-tags/plan-case-tags.mjs --export <amo-cn-lead-tags.json> --mapping <mapping.json> \
//     --org <uuid> --actor-auth-user <uuid> --actor-membership <uuid> --out <папка вне репозитория или data/private/...>
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** Пространство имён uuid v5 для запросов переноса тегов (постоянное: повтор файла даёт те же идентификаторы). */
export const AMO_TAG_REQUEST_NAMESPACE = "6f1d3c52-9a8e-4c3b-a5f0-2b7e9d4c1a60";
const TAG_MAX = 60;

/** Имя тега как в базе (397): пробелы по краям убраны, внутри по одному; пустое, длинное или с управляющим знаком — null. */
export function cleanTagName(raw) {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f]/u.test(raw)) return null;
  const clean = raw.trim().replace(/\s+/gu, " ");
  return clean.length >= 1 && [...clean].length <= TAG_MAX ? clean : null;
}

/** Выгрузка браузера: { leads: [{ id, tags }] }. Испорченная выгрузка — ошибка, а не тихий пропуск. */
export function parseExport(data) {
  if (!data || data.source !== "amocrm" || !Array.isArray(data.leads)) throw new Error("export: not an amoCRM lead-tags file");
  return data.leads.map((lead, index) => {
    if (!Number.isSafeInteger(lead?.id) || lead.id <= 0 || !Array.isArray(lead.tags)) throw new Error(`export: bad lead at ${index}`);
    return { dealId: lead.id, tags: lead.tags };
  });
}

/** Сопоставление: [{ case_id, deal_id }]. */
export function parseMapping(data) {
  if (!Array.isArray(data)) throw new Error("mapping: expected an array");
  return data.map((row, index) => {
    const dealId = Number(row?.deal_id);
    if (!UUID.test(String(row?.case_id ?? "")) || !Number.isSafeInteger(dealId) || dealId <= 0) throw new Error(`mapping: bad row at ${index}`);
    return { caseId: String(row.case_id).toLowerCase(), dealId };
  });
}

/**
 * План: на каждую пару (дело, тег) — одна запись. Сделка без дела (`unmatched`) и с несколькими делами (`ambiguous`) не
 * переносятся. Тег, который после чистки пуст или длинен, — `badTags`. Одинаковые имена (без учёта регистра) — один тег.
 */
export function planCaseTags(leads, mapping) {
  const casesByDeal = new Map();
  for (const { caseId, dealId } of mapping) casesByDeal.set(dealId, [...new Set([...(casesByDeal.get(dealId) ?? []), caseId])]);
  const writes = [];
  const counts = { deals: leads.length, dealsWithTags: 0, matched: 0, unmatched: 0, ambiguous: 0, badTags: 0, writes: 0 };
  const perTag = new Map();
  const seen = new Set();
  for (const { dealId, tags } of leads) {
    // Одно имя без учёта регистра — один тег; остаётся первое написание.
    const clean = [];
    for (const raw of tags) {
      const name = cleanTagName(raw);
      if (name === null) { counts.badTags += 1; continue; }
      if (!clean.some((known) => known.toLocaleLowerCase("ru-RU") === name.toLocaleLowerCase("ru-RU"))) clean.push(name);
    }
    if (clean.length === 0) continue;
    counts.dealsWithTags += 1;
    const cases = casesByDeal.get(dealId) ?? [];
    if (cases.length === 0) { counts.unmatched += 1; continue; }
    if (cases.length > 1) { counts.ambiguous += 1; continue; }
    counts.matched += 1;
    for (const name of clean) {
      const key = `${cases[0]}\u0000${name.toLocaleLowerCase("ru-RU")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      writes.push({ caseId: cases[0], dealId, tag: name });
      perTag.set(name, (perTag.get(name) ?? 0) + 1);
    }
  }
  counts.writes = writes.length;
  return { writes, counts, perTag: Object.fromEntries([...perTag].sort((a, b) => b[1] - a[1])) };
}

const lit = (value) => `'${String(value).replaceAll("'", "''")}'`;

/**
 * uuid v5 (RFC 4122, SHA-1) — считается здесь, а не в базе: `public.uuid_generate_v5` в самостоятельной Supabase
 * закрыт для роли authenticated (миграция 057), а прогон идёт под ней.
 */
export function uuidV5(namespace, name) {
  const hash = createHash("sha1").update(Buffer.from(namespace.replaceAll("-", ""), "hex")).update(name, "utf8").digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Идентификатор запроса записи: от (организация, сделка, тег без учёта регистра) — повтор файла даёт те же. */
export const amoTagRequestId = (orgId, dealId, tag) => uuidV5(AMO_TAG_REQUEST_NAMESPACE, `evo:amo-tag:${orgId}:${dealId}:${tag.toLocaleLowerCase("ru-RU")}`);

/** SQL прогона: под заявками системного администратора, `case_tag_add_v1` на каждую запись; `commit` или откат. */
export function renderApplySql(plan, { orgId, actorAuthUserId, actorMembershipId, mode }) {
  for (const value of [orgId, actorAuthUserId, actorMembershipId]) if (!UUID.test(value)) throw new Error("apply: org, actor auth user and membership must be UUIDs");
  const lines = [
    "\\set ON_ERROR_STOP on",
    `\\echo === ${mode === "commit" ? "COMMIT" : "DRY RUN (rolled back)"}: amoCRM case tags, ${plan.writes.length} writes`,
    "begin;",
    "set local role authenticated;",
    `select set_config('request.jwt.claims', json_build_object('sub', ${lit(actorAuthUserId)}, 'role', 'authenticated', 'platform_membership_id', ${lit(actorMembershipId)}, 'platform_organization_id', ${lit(orgId)})::text, true) is not null as claims_set;`,
    "create temp table amo_tag_results (changed boolean, created boolean, replayed boolean) on commit drop;",
  ];
  for (const write of plan.writes) {
    const request = `${lit(amoTagRequestId(orgId, write.dealId, write.tag))}::uuid`;
    lines.push(`insert into amo_tag_results select (r ->> 'changed')::boolean, (r ->> 'tag_created')::boolean, (r ->> 'replayed')::boolean from (select platform.case_tag_add_v1(${lit(orgId)}::uuid, ${lit(write.caseId)}::uuid, null, ${lit(write.tag)}, ${request}) as r) t;`);
  }
  // Повтор файла: строки возвращаются прежним итогом (`replayed`), они не считаются новыми.
  lines.push("select count(*) filter (where changed and not replayed) as linked, count(*) filter (where created and not replayed) as tags_created, count(*) filter (where replayed) as replayed, count(*) as total from amo_tag_results;");
  lines.push(mode === "commit" ? "commit;" : "rollback;", "");
  return lines.join("\n");
}

export function mappingSql(orgId) {
  if (!UUID.test(orgId)) throw new Error("--org must be a UUID");
  return `select coalesce(jsonb_agg(jsonb_build_object('case_id', c.id, 'deal_id', e.external_identifier::bigint) order by c.id), '[]'::jsonb)
from platform.student_cases c
join platform.external_identifiers e on e.organization_id = c.organization_id and e.lead_id = c.canonical_lead_id
  and e.source_system = 'amocrm' and e.external_object_type = 'lead' and e.external_identifier ~ '^[1-9][0-9]{0,17}$'
where c.organization_id = ${lit(orgId)}::uuid;`;
}

function argValue(args, name) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

function main(args) {
  if (args.includes("--help") || args.length === 0) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((line) => line.startsWith("//")).join("\n"));
    return;
  }
  const orgId = argValue(args, "--org");
  if (args.includes("--mapping-sql")) { console.log(mappingSql(orgId)); return; }
  const out = resolve(argValue(args, "--out") ?? "");
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const inRepo = !relative(repo, out).startsWith("..");
  if (!argValue(args, "--out") || (inRepo && !relative(repo, out).startsWith(join("data", "private")))) {
    throw new Error("--out must be outside the repository or under data/private/ (git-ignored)");
  }
  const leads = parseExport(JSON.parse(readFileSync(argValue(args, "--export"), "utf8")));
  const mapping = parseMapping(JSON.parse(readFileSync(argValue(args, "--mapping"), "utf8")));
  const plan = planCaseTags(leads, mapping);
  const actor = { orgId, actorAuthUserId: argValue(args, "--actor-auth-user"), actorMembershipId: argValue(args, "--actor-membership") };
  mkdirSync(out, { recursive: true });
  for (const mode of ["dryrun", "commit"]) {
    const file = join(out, `amo-case-tags-${mode}.sql`);
    writeFileSync(file, renderApplySql(plan, { ...actor, mode: mode === "commit" ? "commit" : "rollback" }));
    chmodSync(file, 0o600);
  }
  // Только числа: имена тегов — названия контрагентов, не персональные данные; имена людей и id дел не печатаются.
  console.log(JSON.stringify({ counts: plan.counts, perTag: plan.perTag }, null, 2));
  console.log(`files: ${join(out, "amo-case-tags-dryrun.sql")}, ${join(out, "amo-case-tags-commit.sql")}; nothing was executed`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
