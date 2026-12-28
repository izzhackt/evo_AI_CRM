import assert from "node:assert/strict";
import { CARD_PHOTO_KEYS, buildSql as cardPhotoKeysSql } from "../scripts/catalog/card-photo-keys-sql.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { parseUniversityContent, parseUniversityDrafts, parseUniversityFilters, parseUniversityPage, readUniversityContent, universityPublicUrl, UNIVERSITY_PHOTOS } from "../src/lib/platform-university-catalog.ts";
import { universityBatchRequestId, universityContentHash, universityBatchRows } from "../src/lib/server/university-catalog-batch.ts";
import { isAgencyMediaLicense, ownerFileName } from "../src/lib/university-photo-rights.ts";
import { universityPhotoUrl } from "../src/lib/university-photo-url.ts";
import { photoKeyForCard } from "../scripts/catalog/china-photos-sql.mjs";
// The reader resolves managed photo addresses from NEXT_PUBLIC_SUPABASE_URL (docs/runbooks/selfhosted-cutover.md).
process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://supabase.evoadmissions.com";
const acceptedIdentities = JSON.parse(readFileSync(new URL("fixtures/university-catalog-accepted-identities.json", import.meta.url), "utf8"));
const clone = () => structuredClone(current.find((entry) => entry.key === "apu").content);
const id = "59948000-0000-4000-8000-000000000001";
const currentBundles = readdirSync(new URL("../src/lib/server/", import.meta.url)).filter((name) => /^university-catalog-reviewed-(?!content\.json$).+\.json$/.test(name));
const current = currentBundles.flatMap((name) => JSON.parse(readFileSync(new URL(`../src/lib/server/${name}`, import.meta.url), "utf8")));
// China 2026-11: the 118 new cards from the EVO worksheet come without a photo; campus photos follow as their own slice (the
// photoKey list lives inside a database function and needs a migration). They are recognised by their provenance note.
const WORKSHEET_CARD = ({ content }) => content.country === "CN" && content.photoKey === null && content.notes.includes("рабочей таблицы EVO");
test("the complete real research package parses, has campus photos, and retains existing identities", () => {
  assert.ok(current.length >= 140);
  const rows = universityBatchRows(current, []);
  assert.equal(rows.length, current.length);
  for (const entry of current) {
    assert.deepEqual(parseUniversityContent(entry.content), entry.content, entry.key);
    if (WORKSHEET_CARD(entry)) { assert.equal(entry.content.photoKey, null, entry.key); continue; }
    assert.ok(entry.content.photoKey, entry.key);
    const photo = UNIVERSITY_PHOTOS[entry.content.photoKey];
    assert.ok(photo?.caption && photo.author && photo.title && photo.license, entry.key);
    assert.ok(photo.path.startsWith("https://") || ownerFileName(photo.path) !== null, entry.key);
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
  assert.match(dictionary, /detailLead: "Программы и условия поступления\."/);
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
  // Migration 405 adds the photos of China cards taken from an agency site (owner decision 07.12.2026); photo-keys.json lists both slices.
  const agency = keysOf("405_platform_university_photo_keys_agency.sql");
  // Migration 426 adds the official-site photos of the second China slice (university photos sent by the owner on 10.12.2026,
  // each traced back to its own site); the two cards that already had a key keep it and only get a new photo address.
  const china2 = keysOf("426_platform_university_photo_keys_china_2.sql");
  // Migration 428 adds the official-site photo of the third China slice (university photo sent by the owner on 11.12.2026,
  // traced back to its own site).
  const china3 = keysOf("428_platform_university_photo_keys_china_3.sql");
  // Migration 441 adds the official-site photo of the fourth China slice (university photo sent by the owner on 10.12.2026,
  // traced back to its own site).
  const china4 = keysOf("441_platform_university_photo_keys_china_4.sql");
  // Migration 500 adds keys for the five catalogue cards that had no photo of their own (owner task 29.12.2026: new photos for 103 cards).
  const catalog103 = keysOf("500_platform_university_photo_keys_catalog_103.sql");
  assert.deepEqual([...china, ...agency, ...china2, ...china3, ...china4].sort(), c8.map(photoKeyForCard).sort());
  assert.deepEqual([...values, ...added, ...china, ...agency, ...china2, ...china3, ...china4, ...catalog103].sort(), Object.keys(UNIVERSITY_PHOTOS).sort());
  assert.match(sql, /platform_private\.valid_university_content\(jsonb\)/);
  assert.match(sql, /platform_private\.university_catalog_page\(uuid,text,text,text,uuid,integer\)/);
  assert.match(sql, /'doctorate','language'/);
  assert.doesNotMatch(sql, /INSERT INTO|UPDATE platform\.|GRANT |DROP /i);
});
test("the five cards with a new photo key carry it in the reviewed files, and the SQL touches nothing else by default", () => {
  assert.deepEqual(CARD_PHOTO_KEYS.map((card) => card.to).sort(), current.filter((row) => CARD_PHOTO_KEYS.some((card) => card.to === row.content.photoKey))
    .map((row) => row.key).sort());
  for (const card of CARD_PHOTO_KEYS) assert.ok(current.some((row) => row.content.name === card.name && row.content.country === card.country && row.content.photoKey === card.to), card.name);
  assert.match(cardPhotoKeysSql({ library: UNIVERSITY_PHOTOS }), /\nROLLBACK;\n$/);
  assert.match(cardPhotoKeysSql({ library: UNIVERSITY_PHOTOS, commit: true }), /\nCOMMIT;\n$/);
  assert.throws(() => cardPhotoKeysSql({ library: {} }), /missing from the photo library/);
  assert.throws(() => cardPhotoKeysSql({ library: { x: {} }, cards: [{ country: "MY", name: "A $run$ B", from: null, to: "x" }] }), /unexpected characters/);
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
test("content is closed at all nesting levels and rejects private metadata", () => {
  for (const target of ["root", "program"]) {
    const value = clone(); const row = target === "root" ? value : value.programs[0];
    row.internalNotes = "private"; assert.equal(parseUniversityContent(value), null);
  }
  for (const value of [null, {}, [], "text", 1]) assert.equal(parseUniversityContent(value), null);
});
test("HTTPS links reject credentials, ports, private literals, fragments and secrets", () => {
  for (const url of ["http://university.edu", "https://user:pass@university.edu", "https://127.0.0.1", "https://[::1]", "https://university.local", "https://university.edu:8080", "https://university.edu#token", "https://university.edu?token=x", "https://university.edu?%74oken=x", "https://university.edu?authorization", "https://university.edu\\@other.edu", " HTTPS://university.edu"]) assert.equal(universityPublicUrl(url), false, url);
  assert.equal(universityPublicUrl("https://future-university.ac.uk/course?id=123"), true);
});
test("dates, intakes (removed from the catalogue), repeated program IDs and control characters are rejected", () => {
  const variants = [
    (v) => v.programs[0].intakes = [{ label: "Сентябрь 2026" }],
    (v) => delete v.programs[0].intakes,
    (v) => v.verifiedOn = "2026-02-30",
    (v) => v.programs.push(structuredClone(v.programs[0])),
    (v) => v.programs[0].id = 1,
    (v) => v.name += "\u0000",
    (v) => v.programs = [],
  ];
  for (const mutate of variants) { const v = clone(); mutate(v); assert.equal(parseUniversityContent(v), null); }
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
  assert.deepEqual(readUniversityContent(content), parseUniversityContent(content));
  assert.deepEqual(readUniversityContent(extra), parseUniversityContent(content));
  assert.equal(JSON.stringify(readUniversityContent(extra)).includes("newField"), false);
  // Old content that still carries intakes reads as the same card with none: a reader ignores them, a writer rejects them.
  const legacy = structuredClone(content);
  legacy.programs[0].intakes = [{ label: "Сентябрь 2026", status: "open", note: "", whatever: 1 }];
  assert.deepEqual(readUniversityContent(legacy), content);
  assert.equal(parseUniversityContent(legacy), null);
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
  extra.content.programs[0].intakes = [{ internalNote: "raw" }];
  assert.deepEqual(parseUniversityPage({ items: [extra], nextOffset: null, total: 1 }), { items: [item], nextOffset: null });
  assert.equal(parseUniversityPage({ items: [item, item], nextOffset: null }), null);
  assert.equal(parseUniversityPage({ items: [{ ...item, version: "1" }], nextOffset: null }), null);
  // `reviewKind` is part of the draft DTO (content | intake_ids); old `intake_ids` drafts stay readable, `intake_ids` needs a published base.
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
test("real catalogue content renders known facts without missing-field or intake UI", async () => {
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
    if (content.photoKey === null) assert.ok(WORKSHEET_CARD({ content }), `${key}: only cards awaiting a photo may have none`);
    else {
    const agencyPhoto = isAgencyMediaLicense(UNIVERSITY_PHOTOS[content.photoKey].license);
    const photoSrc = universityPhotoUrl(content.photoKey);
    // A photo from an owner file has no address until it is in our bucket: no markup, never the file name as an address.
    if (photoSrc !== null) assert.ok(html.includes(`src="${escape(photoSrc)}"`), `${key}: real photo markup`);
    else assert.doesNotMatch(html, /src="owner-file:/u, `${key}: no file name as an address`);
    if (agencyPhoto) {
      // Owner decision 07.12.2026: the agency photo carries no caption, no source and no licence on screen.
      assert.doesNotMatch(html, /data-photo-credit/u, `${key}: no credit line for an agency photo`);
      assert.equal(html.includes(`href="${escape(UNIVERSITY_PHOTOS[content.photoKey].licenseUrl)}"`), false, `${key}: no source link for an agency photo`);
    } else {
    assert.ok(html.includes(`href="${escape(UNIVERSITY_PHOTOS[content.photoKey].licenseUrl)}"`), `${key}: photo attribution`);
    // Э6: one short Russian credit line — author, licence, «кадрировано»; no English licence notes.
    assert.match(html, /data-photo-credit="">Фото: <a\b[^>]*>[^<]+<span class="sr-only">[^<]*<\/span><\/a> · <a\b[^>]*>[^<]+<span class="sr-only">[^<]*<\/span><\/a> · кадрировано</u, `${key}: credit line`);
    assert.doesNotMatch(html, /embedding|no reuse license|All rights reserved|Public domain/u, `${key}: licence note translated`);
    }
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
      // Наборы ушли из каталога (решение владельца 04.12.2026): у программы нет строк наборов.
      assert.doesNotMatch(article, /<th role="rowheader" scope="row"|data-cell="(?:start|deadline)"/u, `${key}/${program.id}: no intake rows`);
    }
  }
  const apu = rendered.find((row) => row.key === "apu").html;
  assert.doesNotMatch(apu, /Ноябрь 2026 — уточнить день|datetime="2026-09-28"/i, "no intake dates on the card");
  const utm = rendered.find((row) => row.key === "utm").html;
  assert.doesNotMatch(utm, /datetime="2026-07-17"|Приём[^<]*закрыт/i, "no intake dates or status on the card");
  const ecust = rendered.find((row) => row.key === "ecust").html;
  assert.doesNotMatch(ecust, /datetime="2026-07-10"/i);
  const macerata = rendered.find((row) => row.key === "university-of-macerata").html;
  assert.match(macerata, /12 лет/);
  assert.match(macerata, /английский B2/);
  assert.match(macerata, /Duolingo и EF SET не принимаются/);
  const ema = rendered.find((row) => row.key === "ecole-de-management-applique").html;
  assert.doesNotMatch(ema, /Язык обучения|язык группы уточнить/);
  const xisu = rendered.find((row) => row.key === "xi-an-international-studies-university").html;
  assert.doesNotMatch(xisu, /datetime="2026-03-31"/i, "no intake deadline on the card");
});
