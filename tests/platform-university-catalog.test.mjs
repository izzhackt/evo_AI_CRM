import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { parseUniversityContent, parseUniversityDrafts, parseUniversityFilters, parseUniversityPage, readUniversityContent, universityPublicUrl, universityIntakeId, universityIntakeLabel, UNIVERSITY_PHOTOS } from "../src/lib/platform-university-catalog.ts";
import { universityBatchRequestId, universityContentHash, universityBatchRows, universityMissingIntakeIds, withStableUniversityIntakeIds } from "../src/lib/server/university-catalog-batch.ts";
import { universityIntakeStatusKey } from "../src/lib/portal/universities.ts";
import { universityPhotoUrl } from "../src/lib/university-photo-url.ts";
import { photoKeyForCard } from "../scripts/catalog/china-photos-sql.mjs";
// The reader resolves managed photo addresses from NEXT_PUBLIC_SUPABASE_URL (docs/runbooks/selfhosted-cutover.md).
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://supabase.evoadmissions.com";
const acceptedIdentities = JSON.parse(readFileSync(new URL("fixtures/university-catalog-accepted-identities.json", import.meta.url), "utf8"));
const clone = () => structuredClone(current.find((entry) => entry.key === "apu").content);
const id = "59948000-0000-4000-8000-000000000001";
const currentBundles = readdirSync(new URL("../src/lib/server/", import.meta.url)).filter((name) => /^university-catalog-reviewed-(?!content\.json$).+\.json$/.test(name));
const current = currentBundles.flatMap((name) => JSON.parse(readFileSync(new URL(`../src/lib/server/${name}`, import.meta.url), "utf8")));
// Malaysia 2026-11: INTI College Sabah has no freely licensed campus photo on Wikimedia Commons (the INTI Nilai photo is
// another campus under «no reuse licence»). Every other card keeps the rule «a real campus photo with provenance»;
// the card leaves this set when a licensed photo of that campus is found.
const AWAITING_PHOTO = new Set(["inti-sabah"]);
// China 2026-11: the 118 new cards from the EVO worksheet come without a photo; campus photos follow as their own slice (the
// photoKey list lives inside a database function and needs a migration). They are recognised by their provenance note.
const WORKSHEET_CARD = ({ content }) => content.country === "CN" && content.photoKey === null && content.notes.includes("рабочей таблицы EVO");
test("the complete real research package parses, has campus photos, and retains existing identities", () => {
  assert.ok(current.length >= 140);
  const rows = universityBatchRows(current, []);
  assert.equal(rows.length, current.length);
  for (const entry of current) {
    assert.deepEqual(parseUniversityContent(entry.content), entry.content, entry.key);
    if (AWAITING_PHOTO.has(entry.key) || WORKSHEET_CARD(entry)) { assert.equal(entry.content.photoKey, null, entry.key); continue; }
    assert.ok(entry.content.photoKey, entry.key);
    const photo = UNIVERSITY_PHOTOS[entry.content.photoKey];
    assert.ok(photo?.caption && photo.author && photo.title && photo.license, entry.key);
    assert.ok(photo.path.startsWith("https://"), entry.key);
    assert.ok(universityPublicUrl(photo.sourceUrl), entry.key);
  }
  for (const old of acceptedIdentities) {
    const entry = current.find((row) => row.key === old.key);
    assert.ok(entry, old.key);
    assert.deepEqual([entry.content.name, entry.content.country, entry.content.city], [old.name, old.country, old.city], old.key);
  }
});
test("all country packages are wired into the real server source, never a published fallback", () => {
  const source = readFileSync(new URL("../src/lib/v3/university-source.ts", import.meta.url), "utf8");
  for (const name of currentBundles) assert.ok(source.includes(name), name);
  assert.match(source, /staff_university_catalog/);
  assert.match(source, /student_university_catalog/);
});
test("the Student university detail route uses a neutral reader description", () => {
  // PORT-3a: описание переехало из литерала страницы в портальный словарь
  // RU/KY (universities.detailLead) — нейтральная формулировка сохранена.
  const dictionary = readFileSync(
    new URL("../src/lib/portal/i18n.ts", import.meta.url),
    "utf8",
  );
  assert.match(dictionary, /detailLead: "Программы, условия поступления и даты наборов\."/);
  for (const route of [
    "../src/app/(portal)/portal/universities/[id]/page.tsx",
    "../src/components/portal/universities/Detail.tsx",
  ]) {
    const source = readFileSync(new URL(route, import.meta.url), "utf8");
    assert.doesNotMatch(source, /сведения, которые ещё нужно уточнить/, route);
  }
  assert.match(
    readFileSync(
      new URL("../src/components/portal/universities/Detail.tsx", import.meta.url),
      "utf8",
    ),
    /strings\.detailLead/,
  );
});
test("every institutional roster entry is represented, with explicit campus and legacy-key deduplication", () => {
  const roster = JSON.parse(readFileSync(new URL("../docs/design/v3/references/2026-09-10-university-source-roster.json", import.meta.url), "utf8"));
  const aliases = {
    "china-university-of-petroleum-east-china-upc": "upc-east-china",
    "east-china-university-of-science-and-technology-ecust": "ecust",
    "guangdong-university-of-technology-gdut": "gdut",
    "south-china-university-of-technology-scut": "scut",
    "xi-an-jiaotong-liverpool-university-xjtlu": "xjtlu",
    "zhejiang-university-of-technology-zjut": "zjut",
    "harbin-institute-of-technology-shenzhen": "harbin-institute-of-technology-hit",
    "beijing-institute-of-technology-beijing": "beijing-institute-of-technology-zhuhai-bit-zhuhai",
  };
  for (const entry of [...roster.universities, ...roster.rawAdditions]) assert.ok(current.some((row) => row.key === (aliases[entry.key] ?? entry.key)), entry.key);
});
test("content hashes ignore JSON property order and exact review retries retain their request IDs", () => {
  const content = current[0].content;
  assert.equal(universityContentHash(content), universityContentHash(Object.fromEntries(Object.entries(content).reverse())));
  assert.notEqual(universityContentHash(content), universityContentHash({ ...content, notes: content.notes + " Новая редакция." }));
  const scope = ["organization", "membership", current[0].key, universityContentHash(content), null, 0];
  assert.equal(universityBatchRequestId(scope, "stage"), universityBatchRequestId(scope, "stage"));
  assert.notEqual(universityBatchRequestId(scope, "stage"), universityBatchRequestId(scope, "publish"));
  assert.notEqual(universityBatchRequestId(scope, "stage"), universityBatchRequestId([...scope, "changed"], "stage"));
});
test("batch intake identities are stable per published version, valid, unique and change nothing else", () => {
  const entry = current.find((row) => row.content.programs.filter((program) => program.intakes.length > 0).length >= 2);
  const bare = { ...entry.content, programs: entry.content.programs.map((program) => ({ ...program, intakes: program.intakes.map(({ id: _id, ...intake }) => intake) })) };
  const total = bare.programs.reduce((sum, program) => sum + program.intakes.length, 0);
  assert.equal(universityMissingIntakeIds(bare), total);
  const kept = "59948000-0000-4000-8000-0000000000aa";
  const partly = { ...bare, programs: bare.programs.map((program, index) => index === 0 ? { ...program, intakes: program.intakes.map((intake, at) => at === 0 ? { ...intake, id: kept } : intake) } : program) };
  const identified = withStableUniversityIntakeIds(partly, id, 3);
  assert.equal(universityMissingIntakeIds(identified), 0);
  assert.deepEqual(parseUniversityContent(identified), identified);
  assert.deepEqual(withStableUniversityIntakeIds(partly, id, 3), identified);
  const ids = identified.programs.flatMap((program) => program.intakes.map((intake) => intake.id));
  assert.equal(ids[0], kept);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every(universityIntakeId));
  const strip = (content) => content.programs.map((program) => program.intakes.map(({ id: _id, ...intake }) => intake));
  assert.deepEqual(strip(identified), strip(partly));
  assert.deepEqual({ ...identified, programs: null }, { ...partly, programs: null });
  assert.notDeepEqual(withStableUniversityIntakeIds(partly, id, 4).programs, identified.programs);
});
test("language courses have their own valid filter rather than masquerading as degree programmes", () => {
  assert.ok(current.flatMap((row) => row.content.programs).filter((p) => p.level === "language").length >= 27);
  assert.equal(parseUniversityFilters({ level: "language" }).level, "language");
});
test("forward migration photo vocabulary matches the fixed reviewed image registry", () => {
  const sql = readFileSync(new URL("../supabase/migrations/151_platform_university_catalog_completion.sql", import.meta.url), "utf8");
  const values = sql.match(/new_photo CONSTANT TEXT := \$new\$value->>'photoKey' IN \(([^)]+)\)/)[1].split(",").map((v) => v.slice(1, -1));
  const keysOf = (file) => readFileSync(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8")
    .match(/new_keys CONSTANT TEXT\[\] := ARRAY\[([^\]]+)\]/)[1].split(",").map((v) => v.trim().slice(1, -1));
  // Migration 353 widens the allow-list by exactly the keys of the new Malaysia photos.
  const added = keysOf("353_platform_university_photo_keys.sql");
  assert.deepEqual(added, ["um", "iium", "alfa", "inti-subang", "inti-penang"]);
  // Migration 365 adds exactly the China 2026-11 (C8) photo keys, one per listed card (photoKeyForCard), all new to the
  // library. The older 151 entry harbin-institute-of-technology-shenzhen stays; that card gets its own new key.
  const china = keysOf("365_platform_university_photo_keys_china.sql");
  const c8 = JSON.parse(readFileSync(new URL("../scripts/catalog/data/china-2026-11/photo-keys.json", import.meta.url), "utf8"));
  assert.deepEqual(china, c8.map(photoKeyForCard).sort());
  assert.deepEqual([...values, ...added, ...china].sort(), Object.keys(UNIVERSITY_PHOTOS).sort());
  assert.match(sql, /platform_private\.valid_university_content\(jsonb\)/);
  assert.match(sql, /platform_private\.university_catalog_page\(uuid,text,text,text,uuid,integer\)/);
  assert.match(sql, /'doctorate','language'/);
  assert.doesNotMatch(sql, /INSERT INTO|UPDATE platform\.|GRANT |DROP /i);
});
test("all real editorial templates have sources and no implied partnerships", () => {
  assert.equal(acceptedIdentities.length, 16);
  for (const { content } of current) {
    assert.deepEqual(parseUniversityContent(content), content);
    assert.ok(content.verifiedOn >= "2026-09-10");
    assert.ok(content.programs.every((program) => universityPublicUrl(program.sourceUrl)));
    assert.equal(Object.hasOwn(content, "partner"), false);
  }
  assert.equal(clone().photoKey, "apu");
});
test("source gaps remain null instead of imported stale or cross-level deadlines", () => {
  for (const key of ["apu", "sunway", "mmu"]) assert.ok(current.find((row) => row.key === key).content.programs.every((program) => program.intakes.every((intake) => intake.applicationDeadline === null)));
  const uncertain = clone().programs.find((p) => p.level === "foundation").intakes.find((i) => i.status === "needs_reconfirmation");
  assert.equal(uncertain.startDate, null); assert.equal(uncertain.startMonth, "2026-11"); assert.equal(uncertain.applicationDeadline, null);
});
test("content is closed at all nesting levels and rejects private metadata", () => {
  for (const target of ["root", "program", "intake"]) {
    const value = clone(); const row = target === "root" ? value : target === "program" ? value.programs[0] : value.programs[0].intakes[0];
    row.internalNotes = "private"; assert.equal(parseUniversityContent(value), null);
  }
  for (const value of [null, {}, [], "text", 1]) assert.equal(parseUniversityContent(value), null);
});
test("HTTPS links reject credentials, ports, private literals, fragments and secrets", () => {
  for (const url of ["http://university.edu", "https://user:pass@university.edu", "https://127.0.0.1", "https://[::1]", "https://university.local", "https://university.edu:8080", "https://university.edu#token", "https://university.edu?token=x", "https://university.edu?%74oken=x", "https://university.edu?authorization", "https://university.edu\\@other.edu", " HTTPS://university.edu"]) assert.equal(universityPublicUrl(url), false, url);
  assert.equal(universityPublicUrl("https://future-university.ac.uk/course?id=123"), true);
});
test("dates, timezone, repeated program IDs and control characters are rejected", () => {
  const variants = [
    (v) => v.programs[0].intakes[0].applicationDeadline = "2026-02-30",
    (v) => v.programs[0].intakes[0].deadlineTime = "17:00",
    (v) => v.programs[0].intakes[0].timezone = "not/a-timezone",
    (v) => v.programs[0].intakes[0].startMonth = "2026-11",
    (v) => v.programs.push(structuredClone(v.programs[0])),
    (v) => v.programs[0].id = 1,
    (v) => v.name += "\u0000",
    (v) => v.programs = [],
  ];
  for (const mutate of variants) { const v = clone(); mutate(v); assert.equal(parseUniversityContent(v), null); }
});
test("deadline display ages correctly in declared timezone without opening unknown intakes", () => {
  const intake = { ...clone().programs[0].intakes[0], applicationDeadline: "2026-09-23", deadlineTime: "17:00", timezone: "Asia/Shanghai", status: "open" };
  assert.match(universityIntakeLabel(intake, new Date("2026-09-23T08:59:00Z")), /открыт/);
  assert.match(universityIntakeLabel(intake, new Date("2026-09-23T09:00:00Z")), /срок приёма прошёл/);
  assert.equal(universityIntakeStatusKey(intake, new Date("2026-09-23T09:00:00Z")), "intakeStatus.closed");
  assert.match(universityIntakeLabel(intake, new Date("2026-09-23T09:01:00Z")), /срок приёма прошёл/);
  assert.match(universityIntakeLabel({ ...intake, applicationDeadline: null, deadlineTime: null, status: "unknown" }, new Date("2026-09-23T09:01:00Z")), /уточнения/);
});
test("uncertain deadlines cannot become expired by a date comparison or an assumed UTC zone", () => {
  const now = new Date("2026-09-23T09:01:00Z");
  const past = { ...clone().programs[0].intakes[0], applicationDeadline: "2026-09-01", deadlineTime: "17:00", timezone: "Asia/Shanghai", status: "open" };
  for (const [status, portalStatus, staffLabel] of [
    ["unknown", "intakeStatus.unclear", /уточнения/],
    ["needs_reconfirmation", "intakeStatus.needsConfirmation", /подтвердить/],
  ]) {
    assert.equal(universityIntakeStatusKey({ ...past, status }, now), portalStatus);
    assert.match(universityIntakeLabel({ ...past, status }, now), staffLabel);
  }
  const unzoned = { ...past, deadlineTime: null, timezone: null };
  assert.equal(universityIntakeStatusKey(unzoned, now), "intakeStatus.needsConfirmation");
  assert.match(universityIntakeLabel(unzoned, now), /уточнить/);
  const abbreviated = { ...past, timezone: "CET" };
  assert.equal(universityIntakeStatusKey(abbreviated, now), "intakeStatus.needsConfirmation");
  assert.match(universityIntakeLabel(abbreviated, now), /уточнить/);
  assert.equal(universityIntakeStatusKey({ ...unzoned, status: "closed" }, now), "intakeStatus.closed");
  assert.match(universityIntakeLabel({ ...unzoned, status: "closed" }, now), /закрыт/);
});
test("query filters reject duplicate/unknown fields and retain non-initial countries", () => {
  assert.deepEqual(parseUniversityFilters({ q: "University", country: "DE", level: "master", offset: "30" }), { query: "University", country: "DE", level: "master", offset: 30 });
  for (const value of [{ country: ["CN", "MY"] }, { q: ["a", "b"] }, { case: id }, { offset: "01" }, { offset: "50001" }, { level: "all" }, { country: "China" }]) assert.equal(parseUniversityFilters(value), null);
});
test("written content stays strict; read content ignores unknown keys and copies none", () => {
  const content = clone();
  const extra = structuredClone(content);
  extra.newField = 1;
  extra.programs[0].newField = 1;
  extra.programs[0].intakes[0].newField = 1;
  assert.deepEqual(readUniversityContent(content), parseUniversityContent(content));
  assert.deepEqual(readUniversityContent(extra), parseUniversityContent(content));
  assert.equal(JSON.stringify(readUniversityContent(extra)).includes("newField"), false);
  // A legacy intake without an id stays without one on the read path too.
  const legacy = structuredClone(extra);
  delete legacy.programs[0].intakes[0].id;
  const legacyClean = structuredClone(content);
  delete legacyClean.programs[0].intakes[0].id;
  assert.deepEqual(readUniversityContent(legacy), parseUniversityContent(legacyClean));
  assert.equal(Object.hasOwn(readUniversityContent(legacy).programs[0].intakes[0], "id"), false);
  for (const broken of [{ ...content, newField: 1 }, { ...content, programs: [{ ...content.programs[0], newField: 1 }] }]) {
    assert.equal(parseUniversityContent(broken), null, "the editor and save action keep rejecting unknown keys");
  }
  const { overview: _missing, ...withoutOverview } = content;
  assert.equal(readUniversityContent(withoutOverview), null);
  assert.equal(readUniversityContent({ ...extra, verifiedOn: "2026-02-30" }), null);
});
test("published pages drop unknown extras; drafts reject them; malformed versions fail", () => {
  const item = { id, version: 1, publishedAt: "2026-09-10T00:00:00+00:00", content: clone() };
  assert.deepEqual(parseUniversityPage({ items: [item], nextOffset: null }), { items: [item], nextOffset: null });
  // Rule 3 (tolerant reader): a published page is a read response; an unknown
  // extra key is ignored at every level and never reaches the DTO.
  const extra = structuredClone(item);
  extra.source_registry_id = id;
  extra.content.registryNote = "raw";
  extra.content.programs[0].ranking = 1;
  extra.content.programs[0].intakes[0].internalNote = "raw";
  assert.deepEqual(parseUniversityPage({ items: [extra], nextOffset: null, total: 1 }), { items: [item], nextOffset: null });
  assert.equal(parseUniversityPage({ items: [item, item], nextOffset: null }), null);
  assert.equal(parseUniversityPage({ items: [{ ...item, version: "1" }], nextOffset: null }), null);
  // `reviewKind` is part of the draft DTO since the intake-id review (content | intake_ids); `intake_ids` needs a published base.
  const draft = { id, institutionId: null, baseVersion: 0, createdAt: "2026-09-10T00:00:00Z", status: "draft", content: clone(), reason: "Review source", reviewKind: "content" };
  assert.deepEqual(parseUniversityDrafts([draft]), [draft]);
  assert.equal(parseUniversityDrafts([{ ...draft, email: "private@example.invalid" }]), null);
  const withoutKind = { ...draft };
  delete withoutKind.reviewKind;
  assert.equal(parseUniversityDrafts([withoutKind]), null, "a draft without reviewKind is a foreign shape");
  assert.equal(parseUniversityDrafts([{ ...draft, reviewKind: "other" }]), null, "an unknown reviewKind is a foreign shape");
  assert.equal(parseUniversityDrafts([{ ...draft, reviewKind: "intake_ids" }]), null, "intake_ids needs a published institution and base version");
  assert.deepEqual(parseUniversityDrafts([{ ...draft, reviewKind: "intake_ids", institutionId: id, baseVersion: 1 }]), [{ ...draft, reviewKind: "intake_ids", institutionId: id, baseVersion: 1 }]);
});
test("real catalogue content renders known facts without missing-field or uncertain-intake UI", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  // Compile the actual shared reader and photo component. React, ReactDOM and
  // Next remain real package imports; the child uses their ordinary SSR exports
  // rather than inheriting this suite's react-server condition.
  const compiled = await build({
    stdin: {
      contents: `
        import { readFileSync } from "node:fs";
        import { createElement } from "react";
        import { renderToStaticMarkup } from "react-dom/server";
        import { UniversityContentView } from "./src/components/staff/universities/UniversityCatalogue";
        const entries = ${JSON.stringify(currentBundles)}.flatMap((name) =>
          JSON.parse(readFileSync("src/lib/server/" + name, "utf8")));
        process.stdout.write(JSON.stringify(entries.map(({ key, content }) => ({
          key,
          html: renderToStaticMarkup(createElement(UniversityContentView, { content, now: new Date() }))
        }))));
      `,
      resolveDir: root,
      sourcefile: "university-reader-render-check.tsx",
      loader: "tsx",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    target: "node22",
    packages: "external",
    jsx: "automatic",
    logLevel: "silent",
    // The reader renders on the server (UniversityPhoto reads the server-only photo resolver, #939). Next resolves
    // `server-only` to an empty module for server components; this plain-node child does the same and nothing else.
    plugins: [{
      name: "server-only-as-server-component",
      setup(b) {
        b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "server-only-empty" }));
        b.onLoad({ filter: /.*/, namespace: "server-only-empty" }, () => ({ contents: "export {};", loader: "js" }));
      },
    }],
  });
  const execution = spawnSync(process.execPath, ["--input-type=commonjs"], {
    cwd: root,
    input: compiled.outputFiles[0].text,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: "" },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  });
  assert.ifError(execution.error);
  assert.equal(execution.status, 0, execution.stderr);
  const rendered = JSON.parse(execution.stdout);
  assert.equal(rendered.length, current.length);
  const escape = (value) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" })[char]);
  for (const { key, content } of current) {
    const html = rendered.find((row) => row.key === key)?.html;
    assert.ok(html, key);
    assert.doesNotMatch(html, />Нужно уточнить<|Сроки набора в этой карточке не подтверждены|Что важно уточнить|точное время не указано|Опубликованная версия/, key);
    assert.doesNotMatch(html, /<h3\b[^>]*>[^<]*требуется подтверждение/i, `${key}: no editorial notices in programme headings`);
    assert.doesNotMatch(html, /<dl\b[^>]*>\s*<\/dl>/, key);
    assert.ok(html.includes(escape(content.overview)), `${key}: authored overview retained`);
    assert.ok(html.includes(`href="${escape(content.websiteUrl)}"`), `${key}: official website`);
    assert.ok(html.includes(`href="${escape(content.sourceUrl)}"`), `${key}: institutional source`);
    // PORT-9d: the photo comes from our managed bucket once the manifest says migrated, otherwise from the library's hotlink.
    if (content.photoKey === null) assert.ok(AWAITING_PHOTO.has(key) || WORKSHEET_CARD({ content }), `${key}: only cards awaiting a photo may have none`);
    else {
    assert.ok(html.includes(`src="${escape(universityPhotoUrl(content.photoKey) ?? UNIVERSITY_PHOTOS[content.photoKey].path)}"`), `${key}: real photo markup`);
    assert.ok(html.includes(`href="${escape(UNIVERSITY_PHOTOS[content.photoKey].licenseUrl)}"`), `${key}: photo attribution`);
    // Э6: one short Russian credit line — author, licence, «кадрировано»; no English licence notes.
    assert.match(html, /data-photo-credit="">Фото: <a\b[^>]*>[^<]+<span class="sr-only">[^<]*<\/span><\/a> · <a\b[^>]*>[^<]+<span class="sr-only">[^<]*<\/span><\/a> · кадрировано</u, `${key}: credit line`);
    assert.doesNotMatch(html, /embedding|no reuse license|All rights reserved|Public domain/u, `${key}: licence note translated`);
    }
    const articles = [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/g)].map((match) => match[1]);
    assert.equal(articles.length, content.programs.length, `${key}: authored programmes retained`);
    for (const [index, program] of content.programs.entries()) {
      const article = articles[index];
      assert.ok(article.includes(escape(program.title)), `${key}/${program.id}: title`);
      assert.ok(article.includes(escape(program.summary)), `${key}/${program.id}: authored requirements retained`);
      assert.ok(article.includes(`href="${escape(program.sourceUrl)}"`), `${key}/${program.id}: official programme source`);
      assert.equal(/<dt\b[^>]*>Длительность<\/dt>/.test(article), program.duration !== null, `${key}/${program.id}: duration row`);
      assert.equal(/<dt\b[^>]*>Язык обучения<\/dt>/.test(article), program.language !== null, `${key}/${program.id}: language row`);
      if (program.duration) assert.ok(article.includes(escape(program.duration)), `${key}/${program.id}: duration value`);
      if (program.language) assert.ok(article.includes(escape(program.language)), `${key}/${program.id}: language value`);
      // Э6: intakes are rows of the programme's table — the label is the row header.
      const shown = [...article.matchAll(/<th role="rowheader" scope="row"[^>]*>([\s\S]*?)<\/th>/g)].map((match) => match[1]);
      const known = program.intakes.filter((intake) => ["announced", "open", "closed"].includes(intake.status));
      assert.deepEqual(shown, known.map((intake) => escape(intake.label)), `${key}/${program.id}: only known intakes`);
      const cells = (name) => [...article.matchAll(new RegExp(`<td[^>]*data-cell="${name}"[^>]*>([\\s\\S]*?)</td>`, "g"))].map((match) => match[1]);
      assert.equal(cells("start").filter((cell) => cell.includes("<time")).length, known.filter((intake) => intake.startDate || intake.startMonth).length, `${key}/${program.id}: start dates`);
      assert.equal(cells("deadline").filter((cell) => cell.includes("<time")).length, known.filter((intake) => intake.applicationDeadline).length, `${key}/${program.id}: deadlines`);
    }
  }
  const apu = rendered.find((row) => row.key === "apu").html;
  assert.doesNotMatch(apu, /Ноябрь 2026 — уточнить день/);
  assert.match(apu, /datetime="2026-09-28"/i);
  const utm = rendered.find((row) => row.key === "utm").html;
  assert.match(utm, /datetime="2026-07-17"/i);
  assert.match(utm, /Приём[^<]*закрыт/);
  const ecust = rendered.find((row) => row.key === "ecust").html;
  assert.match(ecust, /datetime="2026-07-10"/i);
  assert.match(ecust, /self-sponsored/);
  assert.match(ecust, /30 апреля/);
  const macerata = rendered.find((row) => row.key === "university-of-macerata").html;
  assert.match(macerata, /12 лет/);
  assert.match(macerata, /английский B2/);
  assert.match(macerata, /Duolingo и EF SET не принимаются/);
  const ema = rendered.find((row) => row.key === "ecole-de-management-applique").html;
  assert.doesNotMatch(ema, /Язык обучения|язык группы уточнить/);
  const xisu = rendered.find((row) => row.key === "xi-an-international-studies-university").html;
  assert.match(xisu, /datetime="2026-03-31"/i);
  assert.match(xisu, /Срок подачи относится к стипендиальному маршруту набора 2026/);
});
