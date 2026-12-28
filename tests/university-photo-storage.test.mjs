import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";

import {
  applyUniversityPhotoMigration,
  checkUniversityPhotoMigration,
  DERIVED_MAX_SIDE,
  RENDER_MAX_SOURCE_PIXELS,
  libraryEntryProblems,
  licenseAllowsRedistribution,
  planUniversityPhotoMigration,
  readStudentCatalogSites,
  readUniversityPhotoLibrary,
  runUniversityPhotoMigrationCli,
  REDISTRIBUTABLE_LICENSES,
  UNIVERSITY_PHOTO_BUCKET,
  UNIVERSITY_PHOTO_MANIFEST_SCHEMA,
  universityPhotoPublicUrl,
  universityPhotoRights,
} from "../scripts/portal/migrate-university-photos.mjs";
import {
  AGENCY_MEDIA_LICENSE,
  AGENCY_MEDIA_PHOTOS,
  agencyMediaAllowed,
  isOfficialMediaLicense,
  onOfficialSite,
  PHOTO_RIGHTS_AGENCY_MEDIA,
  PHOTO_RIGHTS_OFFICIAL_MEDIA,
  PHOTO_RIGHTS_OPEN_LICENSE,
  siteDomain,
} from "../src/lib/university-photo-rights.ts";
import {
  managedUniversityPhotoUrl,
  resolveManagedUniversityPhotoUrl,
  resolveUniversityPhotoSrcSet,
  resolveUniversityPhotoUrl,
  universityPhotoPublicBaseUrl,
  universityPhotoRenderBaseUrl,
  universityPhotoSrcSet,
  universityPhotoUrl,
} from "../src/lib/university-photo-url.ts";

// Photo base URLs derive from NEXT_PUBLIC_SUPABASE_URL (self-hosted): no project ref is pinned in src/.
// A former cloud project ref: keys that carry it are refused (no cloud path remains).
const CLOUD_REF = "abcdefghijklmnopqrst";
const SELFHOSTED_SUPABASE_URL = "https://supabase.evoadmissions.com";
process.env.NEXT_PUBLIC_SUPABASE_URL = SELFHOSTED_SUPABASE_URL;
const UNIVERSITY_PHOTO_PUBLIC_BASE_URL = universityPhotoPublicBaseUrl(SELFHOSTED_SUPABASE_URL);
const UNIVERSITY_PHOTO_RENDER_BASE_URL = universityPhotoRenderBaseUrl(SELFHOSTED_SUPABASE_URL);

// PORT-9d (docs/PLAN_CHANGES.md): managed-хранение фото вузов. Манифест
// закоммичен после реального --check; migrated=true появляется только после
// --apply координатора, поэтому до него поведение сайта не меняется вовсе.

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const library = readUniversityPhotoLibrary();
const sites = readStudentCatalogSites();
const manifest = JSON.parse(
  readFileSync(new URL("../scripts/portal/university-photos-manifest.json", import.meta.url), "utf8"),
);

const FIXTURE_PHOTOS = Object.freeze({ alpha: { path: "https://example.org/photos/alpha.jpg" } });
const migratedEntry = { status: "verified", migrated: true, objectPath: "alpha.jpg" };

test("URL helper prefers managed storage only for verified migrated manifest entries", () => {
  const base = UNIVERSITY_PHOTO_PUBLIC_BASE_URL;
  assert.equal(
    resolveUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, { alpha: migratedEntry }, base),
    `${base}/alpha.jpg`,
  );
  for (const entry of [
    { ...migratedEntry, migrated: false },
    { ...migratedEntry, status: "failed" },
    { ...migratedEntry, status: "ineligible" },
    { ...migratedEntry, objectPath: null },
    { ...migratedEntry, objectPath: "" },
  ]) {
    assert.equal(resolveUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, { alpha: entry }, base), FIXTURE_PHOTOS.alpha.path);
  }
  // Ключ без записи манифеста и вовсе неизвестный ключ.
  assert.equal(resolveUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, {}, base), FIXTURE_PHOTOS.alpha.path);
  assert.equal(resolveUniversityPhotoUrl("missing", FIXTURE_PHOTOS, { alpha: migratedEntry }, base), null);
  assert.equal(resolveUniversityPhotoUrl(null, FIXTURE_PHOTOS, { alpha: migratedEntry }, base), null);
  // Прототипные имена не читаются как записи.
  assert.equal(resolveUniversityPhotoUrl("toString", FIXTURE_PHOTOS, { alpha: migratedEntry }, base), null);
  // Runtime obeys the same key-bound, flat filename contract as the manifest.
  for (const extension of ["avif", "gif", "jpg", "png", "webp"]) {
    assert.equal(
      resolveUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, {
        alpha: { ...migratedEntry, objectPath: `alpha.${extension}` },
      }, base), `${base}/alpha.${extension}`,
    );
  }
  for (const objectPath of [
    "a b/ц.jpg", "../alpha.jpg", "./alpha.jpg", "/alpha.jpg", "alpha/../alpha.jpg",
    "alpha%2Ejpg", "alpha.jpg?download=1", "alpha.jpg#fragment", "alpha.jpg\n",
    "alpha.jpg/", "alpha.JPG", "alpha.svg", "other.jpg", "alpha-extra.jpg", "alpha..jpg",
    "https://example.org/alpha.jpg", "alpha\\alpha.jpg",
  ]) {
    assert.equal(
      resolveUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, {
        alpha: { ...migratedEntry, objectPath },
      }, base), FIXTURE_PHOTOS.alpha.path, objectPath,
    );
  }
});

test("the student resolver returns only the managed copy, never a hotlink (план 4.4, приёмка 7.6.5)", () => {
  const base = UNIVERSITY_PHOTO_PUBLIC_BASE_URL;
  assert.equal(resolveManagedUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, { alpha: migratedEntry }, base), `${base}/alpha.jpg`);
  for (const entries of [{}, { alpha: { ...migratedEntry, migrated: false } }, { alpha: { ...migratedEntry, status: "failed" } },
    { alpha: { ...migratedEntry, objectPath: "other.jpg" } }]) {
    assert.equal(resolveManagedUniversityPhotoUrl("alpha", FIXTURE_PHOTOS, entries, base), null, JSON.stringify(entries));
  }
  assert.equal(resolveManagedUniversityPhotoUrl(null, FIXTURE_PHOTOS, { alpha: migratedEntry }, base), null);
  assert.equal(resolveManagedUniversityPhotoUrl("toString", FIXTURE_PHOTOS, { alpha: migratedEntry }, base), null);
  for (const key of Object.keys(library)) {
    const url = managedUniversityPhotoUrl(key);
    if (manifest.entries[key].migrated === true) assert.equal(url, universityPhotoUrl(key), key);
    else assert.equal(url, null, key);
  }
});

test("staff screens fall back to the library address until migrated; the student resolver never does", () => {
  assert.equal(
    UNIVERSITY_PHOTO_PUBLIC_BASE_URL,
    `${SELFHOSTED_SUPABASE_URL}/storage/v1/object/public/${UNIVERSITY_PHOTO_BUCKET.id}`,
  );
  assert.equal(universityPhotoPublicUrl("x.jpg"), `${UNIVERSITY_PHOTO_PUBLIC_BASE_URL}/x.jpg`);
  for (const [key, record] of Object.entries(library)) {
    const resolved = universityPhotoUrl(key);
    const entry = manifest.entries[key];
    assert.equal(
      resolved,
      entry.migrated === true ? `${UNIVERSITY_PHOTO_PUBLIC_BASE_URL}/${entry.objectPath}` : record.path.startsWith("https://") ? record.path : null,
      key,
    );
  }
  assert.equal(universityPhotoUrl(null), null);
  assert.equal(universityPhotoUrl("no-such-university-key"), null);
});

test("photo URLs follow NEXT_PUBLIC_SUPABASE_URL: the cloud project today, the self-hosted origin after the cutover", () => {
  const managed = Object.entries(manifest.entries).find(([, entry]) => entry.status === "verified" && entry.migrated === true);
  assert.ok(managed, "the committed manifest has migrated photos");
  const [key, entry] = managed;
  const saved = process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    // cloud: the address is byte-for-byte what it was when it was pinned
    assert.equal(
      universityPhotoUrl(key),
      `${SELFHOSTED_SUPABASE_URL}/storage/v1/object/public/portal-university-photos/${entry.objectPath}`,
    );
    assert.match(universityPhotoSrcSet(key, [480]), /^https:\/\/supabase\.evoadmissions\.com\/storage\/v1\/render\/image\/public\/portal-university-photos\//u);
    for (const url of [SELFHOSTED_SUPABASE_URL, `${SELFHOSTED_SUPABASE_URL}/`]) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = url;
      assert.equal(universityPhotoUrl(key), `${SELFHOSTED_SUPABASE_URL}/storage/v1/object/public/portal-university-photos/${entry.objectPath}`);
      assert.equal(managedUniversityPhotoUrl(key), universityPhotoUrl(key));
      assert.equal(
        universityPhotoSrcSet(key, [480, 800]),
        `${SELFHOSTED_SUPABASE_URL}/storage/v1/render/image/public/portal-university-photos/${entry.objectPath}?width=480&height=2500&resize=contain&quality=70 480w, `
        + `${SELFHOSTED_SUPABASE_URL}/storage/v1/render/image/public/portal-university-photos/${entry.objectPath}?width=800&height=2500&resize=contain&quality=70 800w`,
      );
    }
    // the migration script builds the same public address for the selected origin
    assert.equal(universityPhotoPublicUrl("x.jpg", SELFHOSTED_SUPABASE_URL), `${SELFHOSTED_SUPABASE_URL}/storage/v1/object/public/portal-university-photos/x.jpg`);
    // a missing or unsafe origin stops clearly instead of producing a wrong address
    for (const bad of [undefined, "", "http://supabase.evoadmissions.com", "https://user@supabase.evoadmissions.com", "https://supabase.evoadmissions.com/rest/v1"]) {
      if (bad === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = bad;
      assert.throws(() => universityPhotoUrl(key), { name: "SupabaseConfigurationError" }, String(bad));
    }
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = saved;
  }
});

test("committed manifest schema is complete, honest and attribution-preserving", () => {
  assert.equal(manifest.schema, UNIVERSITY_PHOTO_MANIFEST_SCHEMA);
  assert.equal(manifest.projectRef, "selfhosted");
  assert.equal(manifest.bucket, UNIVERSITY_PHOTO_BUCKET.id);
  assert.equal(manifest.source, "src/lib/university-photo-library.json");
  assert.ok(!Number.isNaN(Date.parse(manifest.generatedAt)));
  assert.deepEqual(Object.keys(manifest.entries).sort(), Object.keys(library).sort());
  const counted = { verified: 0, ineligible: 0, failed: 0, migrated: 0 };
  for (const [key, entry] of Object.entries(manifest.entries)) {
    const record = library[key];
    assert.deepEqual(
      Object.keys(entry).filter(field => !["derivedFrom", "acceptedOn", "takedown", "ownerFile", "provenance", "note"].includes(field)).sort(),
      ["attribution", "bytes", "contentType", "finalUrl", "license", "licenseUrl", "migrated",
        "objectPath", "pageUrl", "reason", "rights", "sha256", "sourceUrl", "status"],
      key,
    );
    if (Object.hasOwn(entry, "derivedFrom")) {
      // A source above the imgproxy limit is stored as its reduced JPEG copy (C8, RENDER_MAX_SOURCE_PIXELS).
      assert.equal(entry.status, "verified", key);
      assert.equal(entry.contentType, "image/jpeg", key);
      assert.deepEqual(Object.keys(entry.derivedFrom).sort(), ["bytes", "contentType", "height", "sha256", "width"], key);
      assert.match(entry.derivedFrom.sha256, /^[0-9a-f]{64}$/u, key);
      assert.notEqual(entry.derivedFrom.sha256, entry.sha256, key);
      assert.ok(entry.derivedFrom.width * entry.derivedFrom.height > RENDER_MAX_SOURCE_PIXELS, key);
      assert.ok(Number.isSafeInteger(entry.derivedFrom.bytes) && entry.derivedFrom.bytes <= UNIVERSITY_PHOTO_BUCKET.file_size_limit, key);
    }
    // Агентские медиа: дата решения владельца и условие снятия лежат в самой записи манифеста.
    assert.equal(entry.rights === PHOTO_RIGHTS_AGENCY_MEDIA, Object.hasOwn(entry, "acceptedOn"), key);
    assert.equal(entry.rights === PHOTO_RIGHTS_AGENCY_MEDIA, Object.hasOwn(entry, "takedown"), key);
    if (entry.rights === PHOTO_RIGHTS_AGENCY_MEDIA) {
      assert.equal(entry.acceptedOn, "2026-12-07", key);
      assert.match(entry.takedown, /within 24 hours/u, key);
    }
    // Файл владельца: записи манифеста и библиотеки называют один и тот же файл (sha256), с пометкой и без текста для экрана.
    assert.equal(Object.hasOwn(entry, "ownerFile"), record.ownerFile !== undefined, key);
    if (record.ownerFile) {
      assert.equal(entry.ownerFile.sha256, record.ownerFile.sha256, key);
      assert.equal(entry.rights, PHOTO_RIGHTS_AGENCY_MEDIA, key);
      assert.match(entry.provenance, /^прислал владелец 07\.12\.2026, сайт агентства (?:studyinchina|eduprchina)$/u, key);
      if (entry.status === "verified" && !entry.derivedFrom) assert.equal(entry.sha256, record.ownerFile.sha256, key);
    }
    // Атрибуция CC переживает миграцию байт-в-байт: манифест дублирует библиотеку.
    assert.equal(entry.sourceUrl, record.path, key);
    assert.equal(entry.pageUrl, record.sourceUrl, key);
    assert.equal(entry.license, record.license, key);
    assert.equal(entry.licenseUrl, record.licenseUrl, key);
    assert.equal(entry.attribution, record.author, key);
    assert.ok(["verified", "ineligible", "failed"].includes(entry.status), key);
    // Основание копирования видно в манифесте и совпадает с правилом скрипта.
    assert.equal(entry.rights, universityPhotoRights(key, record, sites), key);
    assert.equal(entry.rights === null, entry.status === "ineligible", key);
    counted[entry.status] += 1;
    if (entry.migrated === true) counted.migrated += 1;
    assert.equal(typeof entry.migrated, "boolean", key);
    if (entry.migrated) assert.equal(entry.status, "verified", key);
    if (entry.status === "verified") {
      assert.match(entry.sha256, /^[0-9a-f]{64}$/u, key);
      assert.ok(Number.isSafeInteger(entry.bytes) && entry.bytes >= 1024 && entry.bytes <= UNIVERSITY_PHOTO_BUCKET.file_size_limit, key);
      assert.ok(UNIVERSITY_PHOTO_BUCKET.allowed_mime_types.includes(entry.contentType), key);
      assert.match(entry.objectPath, /^[a-z0-9][a-z0-9-]*\.(?:avif|gif|jpg|png|webp)$/u, key);
      // `<key>.<ext>`, or `<key>-<sha256 prefix>.<ext>` for a picture that replaced an earlier one.
      const extension = entry.objectPath.split(".").at(-1);
      assert.ok([`${key}.${extension}`, `${key}-${entry.sha256.slice(0, 12)}.${extension}`].includes(entry.objectPath), key);
      assert.ok(entry.rights === PHOTO_RIGHTS_OPEN_LICENSE
        ? licenseAllowsRedistribution(entry.license)
        : entry.rights === PHOTO_RIGHTS_AGENCY_MEDIA
          ? agencyMediaAllowed(key, record)
          : isOfficialMediaLicense(entry.license) && sites.has(key), key);
    } else {
      assert.equal(entry.sha256, null, key);
      assert.equal(entry.bytes, null, key);
      assert.equal(entry.contentType, null, key);
      assert.equal(entry.objectPath, null, key);
      assert.equal(entry.migrated, false, key);
      assert.equal(typeof entry.reason, "string", key);
      assert.ok(entry.reason.length > 0, key);
    }
    if (entry.status === "ineligible") {
      assert.equal(entry.reason, "license_not_redistributable", key);
      assert.equal(licenseAllowsRedistribution(entry.license), false, key);
    }
  }
  assert.deepEqual(manifest.totals, { entries: Object.keys(library).length, ...counted });
});

test("offline plan validates metadata and splits records by exact license allowlist", () => {
  const plan = planUniversityPhotoMigration(library);
  assert.equal(plan.totals.entries, Object.keys(library).length);
  assert.deepEqual(plan.invalid, []);
  assert.equal(plan.totals.eligible + plan.totals.ineligible, plan.totals.entries);
  for (const key of plan.eligible) {
    assert.ok(REDISTRIBUTABLE_LICENSES.includes(library[key].license) || plan.officialMedia.includes(key) || plan.agencyMedia.includes(key), key);
  }
  for (const { license } of plan.ineligible) assert.equal(REDISTRIBUTABLE_LICENSES.includes(license), false);
  // Официальные медиа: только вузы шести стран каталога студента и только
  // страница на домене официального сайта вуза.
  assert.equal(plan.totals.officialMedia, plan.officialMedia.length);
  // Агентские медиа: только явный список карточек (src/lib/university-photo-rights.ts), каждая вне списка официальных.
  assert.equal(plan.totals.agencyMedia, plan.agencyMedia.length);
  assert.ok(plan.agencyMedia.length >= 1);
  for (const key of plan.agencyMedia) {
    assert.ok(Object.hasOwn(AGENCY_MEDIA_PHOTOS, key), key);
    assert.equal(plan.officialMedia.includes(key), false, key);
  }
  for (const key of plan.officialMedia) {
    assert.ok(isOfficialMediaLicense(library[key].license), key);
    assert.ok(sites.get(key).every(website => onOfficialSite(library[key].sourceUrl, website)), key);
  }
  assert.ok(plan.ineligible.some(entry => entry.key === "european-university-cyprus"), "a photo of a university outside the product countries stays ineligible");
  // Review S3 веба, раунд 3: GBS Dubai и Guangzhou Huashang больше не с
  // сайтов агентства и родственной школы, а со своих официальных сайтов;
  // Chang’an University с Wikimedia Commons (CC BY-SA 3.0).
  for (const [key, domain] of [["gbs-global-banking-school-dubai-campus", "gbs.ac.ae"], ["guangzhou-huashang-vocational-college", "gzhsvc.edu.cn"]]) {
    assert.ok(plan.officialMedia.includes(key), key);
    assert.equal(siteDomain(new URL(library[key].sourceUrl).hostname), domain, key);
    assert.equal(siteDomain(new URL(library[key].path).hostname), domain, `${key}: the file is on the official site too`);
  }
  assert.equal(universityPhotoRights("chang-an-university", library["chang-an-university"], sites), PHOTO_RIGHTS_OPEN_LICENSE);
  for (const key of sites.keys()) {
    assert.doesNotMatch(`${library[key].path} ${library[key].sourceUrl}`, /englishpath\.com|gbabs\.hk/u, key);
  }

  assert.deepEqual(libraryEntryProblems("ok-key", { path: "https://a.example/x.jpg", author: "A", title: "T",
    caption: "C", sourceUrl: "https://a.example/", license: "CC0", licenseUrl: "https://a.example/l" }), []);
  assert.deepEqual(libraryEntryProblems("Bad_Key", null), ["key_format", "entry_shape"]);
  assert.ok(libraryEntryProblems("k", { path: "http://a.example/x.jpg", author: "A", title: "T",
    caption: "C", sourceUrl: "https://a.example/", license: "CC0", licenseUrl: "https://a.example/l" }).includes("path_not_https"));
  assert.ok(libraryEntryProblems("k", { path: "https://a.example/x.jpg", author: " ", title: "T",
    caption: "C", sourceUrl: "https://a.example/", license: "CC0", licenseUrl: "https://a.example/l" }).includes("author_missing"));
});

const CHECK_LIBRARY = Object.freeze({
  ok: { path: "https://photos.example/ok.jpg", author: "Author O", title: "Ok", caption: "Ok photo",
    sourceUrl: "https://pages.example/ok", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/" },
  gone: { path: "https://photos.example/gone.jpg", author: "Author G", title: "Gone", caption: "Gone photo",
    sourceUrl: "https://pages.example/gone", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" },
  official: { path: "https://uni.example/hero.jpg", author: "Uni — официальный сайт", title: "Hero", caption: "Hero photo",
    sourceUrl: "https://uni.example/", license: "Official-source embedding; no reuse license stated", licenseUrl: "https://uni.example/" },
});
const OK_BYTES = Buffer.alloc(2048, 7);
const imageResponse = bytes => new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } });

test("official media of a catalogue university are copied with a visible category; partners and foreign sites are not", async () => {
  assert.equal(siteDomain("admission.zstu.edu.cn"), "zstu.edu.cn");
  assert.equal(siteDomain("www.unibocconi.it"), "unibocconi.it");
  assert.equal(siteDomain("apply.ku.edu.tr"), "ku.edu.tr");
  assert.equal(onOfficialSite("https://sie.cjlu.edu.cn/a", "https://www.cjlu.edu.cn/"), true);
  assert.equal(onOfficialSite("https://www.englishpath.com/dubai", "https://gbs.ac.ae/"), false);
  assert.equal(onOfficialSite("http://www.zju.edu.cn/a", "https://www.zju.edu.cn/"), false);
  const official = CHECK_LIBRARY.official;
  const onSite = new Map([["official", ["https://www.uni.example/"]]]);
  assert.equal(universityPhotoRights("official", official, onSite), PHOTO_RIGHTS_OFFICIAL_MEDIA);
  assert.equal(universityPhotoRights("official", official, new Map()), null, "not in the student catalogue");
  assert.equal(universityPhotoRights("official", official, new Map([["official", ["https://partner.example/"]]])), null);
  assert.equal(universityPhotoRights("official", { ...official, license: "Official partner-source embedding; no reuse license stated" }, onSite), null);
  assert.equal(universityPhotoRights("ok", CHECK_LIBRARY.ok, new Map()), PHOTO_RIGHTS_OPEN_LICENSE);

  const fetchImpl = async url => (url === official.path ? imageResponse(OK_BYTES) : new Response("x", { status: 404 }));
  const result = await checkUniversityPhotoMigration({ library: { official }, sites: onSite, fetchImpl });
  assert.equal(result.manifest.entries.official.status, "verified");
  assert.equal(result.manifest.entries.official.rights, PHOTO_RIGHTS_OFFICIAL_MEDIA);
  assert.equal(result.manifest.entries.official.migrated, false);
});

test("a site that turns away a bare image request is asked once more with the page that shows the picture as referrer", async () => {
  const official = CHECK_LIBRARY.official;
  const onSite = new Map([["official", ["https://www.uni.example/"]]]);
  const run = async (answer) => {
    const referrers = [];
    const fetchImpl = async (url, init = {}) => { referrers.push(init.headers?.referer ?? null); return answer(init.headers?.referer ?? null); };
    const result = await checkUniversityPhotoMigration({ library: { official }, sites: onSite, fetchImpl });
    return { entry: result.manifest.entries.official, referrers };
  };
  // A guarded site: the bare request is refused, the one with the page address is served.
  const guarded = await run(referrer => (referrer === official.sourceUrl ? imageResponse(OK_BYTES) : new Response("hotlink", { status: 404 })));
  assert.equal(guarded.entry.status, "verified");
  assert.deepEqual(guarded.referrers, [null, official.sourceUrl], "the bare request goes first, the referrer only after a refusal");
  assert.equal(guarded.entry.pageUrl, official.sourceUrl);
  // A source that already answers keeps its single plain request.
  const open = await run(() => imageResponse(OK_BYTES));
  assert.equal(open.entry.status, "verified");
  assert.deepEqual(open.referrers, [null]);
  // A refusal that stays a refusal fails with its status; a server error is not asked again at all.
  const refused = await run(() => new Response("no", { status: 403 }));
  assert.equal(refused.entry.status, "failed");
  assert.equal(refused.entry.reason, "http_403");
  assert.deepEqual(refused.referrers, [null, official.sourceUrl]);
  const broken = await run(() => new Response("oops", { status: 500 }));
  assert.equal(broken.entry.reason, "http_500");
  assert.deepEqual(broken.referrers, [null]);
});

test("agency media: only the listed cards, only from the agency domain named for each; the R3 rule stays as it was", async () => {
  const record = {
    path: "https://media.china-admissions.com/uploads/school_pictures/Huanghuai_University_(HU)_2.png",
    author: "Huanghuai University — фото с сайта агентства China Admissions; фотограф не указан", title: "Huanghuai University, фото с сайта агентства",
    caption: "Главное здание Huanghuai University у воды; фотография с сайта агентства",
    sourceUrl: "https://apply.china-admissions.com/university/huanghuai-university/", license: AGENCY_MEDIA_LICENSE,
    licenseUrl: "https://apply.china-admissions.com/university/huanghuai-university/",
  };
  const key = "huanghuai-university";
  assert.ok(Object.hasOwn(AGENCY_MEDIA_PHOTOS, key));
  assert.equal(agencyMediaAllowed(key, record), true);
  assert.equal(universityPhotoRights(key, record, new Map()), PHOTO_RIGHTS_AGENCY_MEDIA, "no student-catalogue site is needed");
  // Another university with the same photo and licence: not on the list.
  assert.equal(agencyMediaAllowed("peking-university", record), false);
  assert.equal(universityPhotoRights("peking-university", record, new Map()), null);
  // A card that takes an owner file does not take an address: the same record with an https path is refused.
  assert.equal(agencyMediaAllowed("bohai-university", { ...record, sourceUrl: "https://studyinchinas.com/", path: "https://studyinchinas.com/a.jpg" }), false);
  // Another agency domain, for the page or for the file itself, for the listed card.
  assert.equal(agencyMediaAllowed(key, { ...record, sourceUrl: "https://studyinchinas.com/university/huanghuai-university/" }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, path: "https://cdn.other-agency.example/huanghuai.png" }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, path: "http://media.china-admissions.com/x.png" }), false, "https only");
  assert.equal(agencyMediaAllowed(key, { ...record, sourceUrl: "https://china-admissions.com.evil.example/x" }), false, "the domain, not a prefix");
  // The licence string is exact; the official-site licence does not open the agency category and vice versa.
  assert.equal(agencyMediaAllowed(key, { ...record, license: "Official-source embedding; no reuse license stated" }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, license: "All rights reserved" }), false);
  assert.equal(isOfficialMediaLicense(AGENCY_MEDIA_LICENSE), false);
  // R3 for everything else is unchanged: an agency photo of a catalogue university without the category stays ineligible,
  // an official photo of a catalogue university is still copied.
  const catalogue = new Map([[key, ["https://www.huanghuai.edu.cn/"]]]);
  assert.equal(universityPhotoRights(key, { ...record, license: "All rights reserved" }, catalogue), null);
  assert.equal(universityPhotoRights(key, { ...record, license: "Official-source embedding; no reuse license stated" }, catalogue), null,
    "the page is not on the university's own site");
  assert.equal(universityPhotoRights(key, { ...record, license: "Official-source embedding; no reuse license stated",
    sourceUrl: "https://www.huanghuai.edu.cn/", path: "https://www.huanghuai.edu.cn/a.jpg" }, catalogue), PHOTO_RIGHTS_OFFICIAL_MEDIA);

  // The plan and the check put every listed library entry into the new category; the manifest says since when and how it is taken down.
  const plan = planUniversityPhotoMigration({ [key]: record, other: { ...record, path: "https://media.china-admissions.com/b.png" } }, new Map());
  assert.deepEqual(plan.agencyMedia, [key]);
  assert.deepEqual(plan.ineligible.map(entry => entry.key), ["other"]);
  const fetchImpl = async url => (url === record.path ? imageResponse(OK_BYTES) : new Response("x", { status: 404 }));
  const result = await checkUniversityPhotoMigration({ library: { [key]: record }, sites: new Map(), fetchImpl });
  const entry = result.manifest.entries[key];
  assert.equal(entry.status, "verified");
  assert.equal(entry.rights, PHOTO_RIGHTS_AGENCY_MEDIA);
  assert.equal(entry.pageUrl, record.sourceUrl);
  assert.equal(entry.acceptedOn, "2026-12-07");
  assert.match(entry.takedown, /within 24 hours/u);
  assert.equal(entry.migrated, false);
});

test("owner file: the bytes come from disk and must match the sha256; missing, wrong sha and other categories are errors", async () => {
  const bytes = await sharp(Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, index) => (index * 37 + (index >> 3)) % 256)), { raw: { width: 64, height: 64, channels: 3 } })
    .jpeg({ quality: 95 }).toBuffer();
  assert.ok(bytes.byteLength >= 1024);
  const key = "bohai-university", name = "bohai-university_studyinchina_1.jpg";
  const record = { path: `owner-file:${name}`, author: "Bohai University — фото с сайта агентства studyinchina, прислал владелец; фотограф не указан",
    title: "Bohai University, фото с сайта агентства", caption: "Кампус Bohai University; фотография с сайта агентства",
    sourceUrl: "https://studyinchinas.com/", license: AGENCY_MEDIA_LICENSE, licenseUrl: "https://studyinchinas.com/",
    ownerFile: { sha256: sha256(bytes), site: "studyinchina", note: "увеличено из 375 px, 07.12.2026" } };
  const files = new Map([[name, bytes]]);
  const readOwnerFile = file => files.get(file) ?? null;
  const never = () => assert.fail("an owner file must not touch the network");

  // The rule: the listed card, its agency site and a file with a name and a sha256.
  assert.equal(agencyMediaAllowed(key, record), true);
  assert.equal(universityPhotoRights(key, record, new Map()), PHOTO_RIGHTS_AGENCY_MEDIA);
  assert.deepEqual(libraryEntryProblems(key, record), []);
  // Other categories and cards never take an owner file: an open licence, official media, a card off the list, another site.
  assert.equal(universityPhotoRights(key, { ...record, license: "CC BY 4.0" }, new Map()), null);
  assert.equal(universityPhotoRights(key, { ...record, license: "Official-source embedding; no reuse license stated" }, new Map([[key, ["https://studyinchinas.com/"]]])), null);
  assert.equal(universityPhotoRights("peking-university", record, new Map()), null);
  assert.equal(agencyMediaAllowed(key, { ...record, ownerFile: { ...record.ownerFile, site: "eduprchina" } }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, sourceUrl: "https://www.eduprchina.com/", licenseUrl: "https://www.eduprchina.com/" }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, ownerFile: { ...record.ownerFile, sha256: "xyz" } }), false);
  assert.equal(agencyMediaAllowed(key, { ...record, path: "owner-file:../secret.jpg" }), false);
  // An owner file without the matching shape is an invalid library entry, not a quiet skip.
  assert.deepEqual(libraryEntryProblems(key, { ...record, ownerFile: undefined }), ["owner_file_mismatch"]);
  assert.deepEqual(libraryEntryProblems(key, { ...record, path: "https://studyinchinas.com/a.jpg" }), ["owner_file_mismatch"]);
  assert.deepEqual(libraryEntryProblems(key, { ...record, ownerFile: { sha256: "xyz", site: "studyinchina" } }), ["owner_file_invalid"]);
  assert.deepEqual(libraryEntryProblems(key, { ...record, path: "owner-file:../a.jpg" }), ["path_owner_file_name"]);

  // check: the right sha passes; the manifest says whose file it is and carries the note, with no network call.
  const ok = await checkUniversityPhotoMigration({ library: { [key]: record }, sites: new Map(), fetchImpl: never, readOwnerFile });
  assert.equal(ok.exitCode, 0);
  const entry = ok.manifest.entries[key];
  assert.equal(entry.status, "verified");
  assert.equal(entry.rights, PHOTO_RIGHTS_AGENCY_MEDIA);
  assert.equal(entry.sha256, sha256(bytes));
  assert.equal(entry.sourceUrl, record.path);
  assert.deepEqual(entry.ownerFile, { sha256: sha256(bytes) });
  assert.equal(entry.provenance, "прислал владелец 07.12.2026, сайт агентства studyinchina");
  assert.equal(entry.note, "увеличено из 375 px, 07.12.2026");
  assert.equal(entry.migrated, false);

  // check: a wrong sha, a missing file and a file that is not an image fail the whole run and write no manifest.
  const wrongSha = await checkUniversityPhotoMigration({ library: { [key]: record }, sites: new Map(), fetchImpl: never, readOwnerFile: () => Buffer.concat([bytes, Buffer.from("x")]) });
  assert.equal(wrongSha.exitCode, 1);
  assert.equal(wrongSha.manifest, null);
  assert.deepEqual(wrongSha.report.ownerFailures, [{ key, reason: "owner_file_sha_mismatch" }]);
  const missing = await checkUniversityPhotoMigration({ library: { [key]: record }, sites: new Map(), fetchImpl: never, readOwnerFile: () => null });
  assert.equal(missing.exitCode, 1);
  assert.equal(missing.manifest, null);
  assert.deepEqual(missing.report.ownerFailures, [{ key, reason: "owner_file_missing" }]);
  const notImage = Buffer.alloc(2048, 7);
  const garbage = await checkUniversityPhotoMigration({ library: { [key]: { ...record, ownerFile: { ...record.ownerFile, sha256: sha256(notImage) } } }, sites: new Map(), fetchImpl: never, readOwnerFile: () => notImage });
  assert.equal(garbage.exitCode, 1);
  assert.match(garbage.report.ownerFailures[0].reason, /^unsupported_content_type/u);

  // apply: the bytes are read from disk, compared with the sha256 and uploaded; a missing or changed file is an error.
  const manifestOf = value => ({ ...ok.manifest, entries: { [key]: value } });
  const calls = [];
  let bucketReads = 0;
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url.endsWith(`/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`)) {
      bucketReads += 1;
      return Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
    }
    if (method === "POST" && url.endsWith(`/storage/v1/object/${UNIVERSITY_PHOTO_BUCKET.id}/${key}.jpg`)) {
      assert.equal(sha256(Buffer.from(init.body)), sha256(bytes));
      return Response.json({ Key: `${key}.jpg` }, { status: 200 });
    }
    if (url === universityPhotoPublicUrl(`${key}.jpg`)) return imageResponse(bytes);
    throw new Error(`unexpected request: ${method} ${url}`);
  };
  const applied = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: manifestOf(entry), fetchImpl, readOwnerFile });
  assert.equal(applied.exitCode, 0);
  assert.deepEqual(applied.report.uploaded, [key]);
  assert.equal(applied.manifest.entries[key].migrated, true);
  assert.equal(calls.filter(call => call.includes("owner-file")).length, 0, "the owner file name is never fetched as an address");
  for (const [label, read, reason] of [["missing", () => null, "owner_file_missing"], ["changed", () => Buffer.concat([bytes, Buffer.from("x")]), "owner_file_sha_mismatch"]]) {
    const failed = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: manifestOf(entry), readOwnerFile: read,
      fetchImpl: async (url, init = {}) => url.includes("/storage/v1/bucket") ? fetchImpl(url, init) : assert.fail(`${label}: nothing may be uploaded`) });
    assert.equal(failed.exitCode, 1, label);
    assert.deepEqual(failed.report.failures, [{ key, reason }], label);
    assert.equal(failed.manifest.entries[key].migrated, false, label);
    assert.equal(failed.manifest.entries[key].status, "verified", `${label}: the entry stays as it was`);
  }
});

test("check --only re-checks named keys and keeps every other entry byte for byte", async () => {
  const previous = { schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA, generatedAt: "2026-10-01T00:00:00.000Z", entries: {
    ok: { sourceUrl: CHECK_LIBRARY.ok.path, finalUrl: null, pageUrl: CHECK_LIBRARY.ok.sourceUrl, license: CHECK_LIBRARY.ok.license,
      licenseUrl: CHECK_LIBRARY.ok.licenseUrl, attribution: CHECK_LIBRARY.ok.author, rights: PHOTO_RIGHTS_OPEN_LICENSE,
      sha256: "a".repeat(64), bytes: 4096, contentType: "image/jpeg", objectPath: "ok.jpg", status: "verified", reason: null, migrated: true },
    gone: { sourceUrl: CHECK_LIBRARY.gone.path, finalUrl: null, pageUrl: CHECK_LIBRARY.gone.sourceUrl, license: CHECK_LIBRARY.gone.license,
      licenseUrl: CHECK_LIBRARY.gone.licenseUrl, attribution: CHECK_LIBRARY.gone.author, rights: PHOTO_RIGHTS_OPEN_LICENSE,
      sha256: null, bytes: null, contentType: null, objectPath: null, status: "failed", reason: "check_pending_library_updated", migrated: false },
  } };
  const library = { ok: CHECK_LIBRARY.ok, gone: CHECK_LIBRARY.gone };
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(url);
    if (url === CHECK_LIBRARY.gone.path) return imageResponse(OK_BYTES);
    throw new Error(`unexpected url: ${url}`);
  };
  const result = await checkUniversityPhotoMigration({ library, sites: new Map(), fetchImpl, previous, only: ["gone"] });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(requests, [CHECK_LIBRARY.gone.path], "only the named key reaches the network");
  assert.deepEqual(result.manifest.entries.ok, previous.entries.ok, "the migrated entry is untouched");
  assert.equal(result.manifest.entries.gone.status, "verified");
  assert.equal(result.manifest.entries.gone.sha256, sha256(OK_BYTES));
  assert.equal(result.manifest.entries.gone.objectPath, "gone.jpg");
  assert.equal(result.manifest.totals.migrated, 1);
  // Другая запись разошлась с библиотекой: нужна полная --check, не частичная.
  const stale = await checkUniversityPhotoMigration({ library: { ...library, ok: { ...CHECK_LIBRARY.ok, author: "Someone else" } },
    sites: new Map(), fetchImpl() { assert.fail("a stale manifest must not reach the network"); }, previous, only: ["gone"] });
  assert.equal(stale.exitCode, 1);
  assert.deepEqual(stale.report.stale, ["ok"]);
  const unknown = await checkUniversityPhotoMigration({ library, sites: new Map(), fetchImpl() { assert.fail("no network"); }, previous, only: ["nope"] });
  assert.equal(unknown.report.status, "only_invalid");
  // CLI: --check --only=a,b принимается, иные формы нет.
  const lines = [];
  assert.equal(await runUniversityPhotoMigrationCli(["--check", "--only=Bad Key"], { write: (line) => lines.push(line) }), 1);
  assert.match(lines[0], /arguments_invalid/u);
});

test("check is read-only, records failures honestly and never drops entries", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, method: init?.method ?? "GET" });
    if (url === CHECK_LIBRARY.ok.path) return imageResponse(OK_BYTES);
    if (url === CHECK_LIBRARY.gone.path) return new Response("missing", { status: 404 });
    throw new Error(`unexpected url: ${url}`);
  };
  const result = await checkUniversityPhotoMigration({ library: CHECK_LIBRARY, fetchImpl, concurrency: 1 });
  assert.equal(result.exitCode, 0);
  assert.ok(requests.every(request => request.method === "GET"));
  // A photo that answers is fetched once; a refusal (404) is asked once more with the page as referrer, then recorded as failed.
  assert.deepEqual(requests.map(request => request.url).sort(), [CHECK_LIBRARY.gone.path, CHECK_LIBRARY.gone.path, CHECK_LIBRARY.ok.path]);
  assert.deepEqual(Object.keys(result.manifest.entries), ["gone", "official", "ok"]);
  const ok = result.manifest.entries.ok;
  assert.equal(ok.status, "verified");
  assert.equal(ok.sha256, sha256(OK_BYTES));
  assert.equal(ok.bytes, OK_BYTES.byteLength);
  assert.equal(ok.objectPath, "ok.jpg");
  assert.equal(ok.migrated, false);
  assert.equal(ok.attribution, "Author O");
  assert.equal(result.manifest.entries.gone.status, "failed");
  assert.equal(result.manifest.entries.gone.reason, "http_404");
  assert.equal(result.manifest.entries.official.status, "ineligible");
  assert.equal(result.manifest.entries.official.rights, null);
  assert.equal(ok.rights, PHOTO_RIGHTS_OPEN_LICENSE);
  assert.deepEqual(result.report.failed, [{ key: "gone", reason: "http_404" }]);
  assert.deepEqual(result.manifest.totals, { entries: 3, verified: 1, ineligible: 1, failed: 1, migrated: 0 });
});

test("re-check preserves migrated only while sha256 and objectPath are unchanged", async () => {
  const fetchImpl = async url => (url === CHECK_LIBRARY.ok.path ? imageResponse(OK_BYTES) : new Response("x", { status: 404 }));
  const previousSame = { schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA,
    entries: { ok: { migrated: true, sha256: sha256(OK_BYTES), objectPath: "ok.jpg" } } };
  const kept = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: previousSame });
  assert.equal(kept.manifest.entries.ok.migrated, true);
  const previousDrifted = { schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA,
    entries: { ok: { migrated: true, sha256: "0".repeat(64), objectPath: "ok.jpg" } } };
  const drifted = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: previousDrifted });
  assert.equal(drifted.manifest.entries.ok.migrated, false);
  assert.equal(drifted.manifest.entries.ok.reason, "source_drifted_since_migration");
});

const APPLY_MANIFEST = Object.freeze({ schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA, generatedAt: "2026-09-20T00:00:00.000Z",
  projectRef: "selfhosted", bucket: UNIVERSITY_PHOTO_BUCKET.id, source: "src/lib/university-photo-library.json",
  totals: { entries: 1, verified: 1, ineligible: 0, failed: 0, migrated: 0 },
  entries: { ok: { sourceUrl: CHECK_LIBRARY.ok.path, finalUrl: null, pageUrl: CHECK_LIBRARY.ok.sourceUrl,
    license: CHECK_LIBRARY.ok.license, licenseUrl: CHECK_LIBRARY.ok.licenseUrl, attribution: CHECK_LIBRARY.ok.author,
    sha256: sha256(OK_BYTES), bytes: OK_BYTES.byteLength, contentType: "image/jpeg", objectPath: "ok.jpg",
    status: "verified", reason: null, migrated: false } } });
const transportKey = "sb_secret_synthetic_transport_only_123";
const applyEnvironment = Object.freeze({ NEXT_PUBLIC_SUPABASE_URL: SELFHOSTED_SUPABASE_URL,
  EVO_PLATFORM_SUPABASE_SECRET_KEY: transportKey });

test("a new picture under an existing key gets its own file name; the old file is never overwritten", async () => {
  const bytes = Buffer.alloc(4096, 7), sha = createHash("sha256").update(bytes).digest("hex");
  const fetchImpl = async () => imageResponse(bytes);
  const first = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl });
  const live = { ...first.manifest, entries: { ok: { ...first.manifest.entries.ok, sourceUrl: "https://upload.wikimedia.org/old.jpg", migrated: true } } };
  const next = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: live });
  const entry = next.manifest.entries.ok;
  assert.equal(entry.migrated, false, "the new file is not in the bucket yet");
  const extension = first.manifest.entries.ok.objectPath.split(".").at(-1);
  assert.equal(entry.objectPath, `ok-${sha.slice(0, 12)}.${extension}`);
  const again = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: next.manifest });
  assert.equal(again.manifest.entries.ok.objectPath, entry.objectPath, "a second check keeps the name");
  const uploaded = { ...next.manifest, entries: { ok: { ...entry, migrated: true } } };
  const settled = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: uploaded });
  assert.equal(settled.manifest.entries.ok.migrated, true);
  // The site shows the new file only by its own key.
  const url = (key, objectPath) => resolveManagedUniversityPhotoUrl(key, { [key]: { path: "https://x.example/a.jpg" } },
    { [key]: { status: "verified", migrated: true, objectPath } }, "https://base.example");
  assert.equal(url("ok", entry.objectPath), `https://base.example/${entry.objectPath}`);
  assert.equal(url("ok", "ok-campus.jpg"), null);
  assert.equal(url("other", entry.objectPath), null);
});

test("apply refuses to start without environment credentials and before any network", async () => {
  for (const environment of [{}, { NEXT_PUBLIC_SUPABASE_URL: applyEnvironment.NEXT_PUBLIC_SUPABASE_URL }]) {
    const result = await applyUniversityPhotoMigration({ environment, manifest: APPLY_MANIFEST,
      fetchImpl() { assert.fail("apply without credentials must not reach the network"); } });
    assert.equal(result.exitCode, 1);
    assert.equal(result.report.status, "configuration_invalid");
    assert.equal(result.report.mutationAttempted, false);
    assert.equal(result.manifest, null);
  }
  const foreign = await applyUniversityPhotoMigration({ manifest: APPLY_MANIFEST,
    environment: { ...applyEnvironment, NEXT_PUBLIC_SUPABASE_URL: "https://other.supabase.co" },
    fetchImpl() { assert.fail("foreign project must not reach the network"); } });
  assert.equal(foreign.report.status, "project_mismatch");
  const missingManifest = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: null,
    fetchImpl() { assert.fail("apply without manifest must not reach the network"); } });
  assert.equal(missingManifest.exitCode, 1);
  assert.equal(missingManifest.report.status, "manifest_missing_run_check_first");
});

test("apply creates the exact absent public bucket, uploads manifest-verified bytes and flips migrated", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url.endsWith(`/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`)) {
      return calls.filter(call => call.startsWith("GET") && call.includes("/storage/v1/bucket/")).length === 1
        ? Response.json({ code: "NoSuchBucket" }, { status: 404 })
        : Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
    }
    if (url.endsWith("/storage/v1/bucket") && method === "POST") {
      assert.deepEqual(JSON.parse(init.body), { ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
      return Response.json({ name: UNIVERSITY_PHOTO_BUCKET.name }, { status: 200 });
    }
    if (url === CHECK_LIBRARY.ok.path) return imageResponse(OK_BYTES);
    if (method === "POST" && url.endsWith(`/storage/v1/object/${UNIVERSITY_PHOTO_BUCKET.id}/ok.jpg`)) {
      assert.equal(init.headers["x-upsert"], "false");
      assert.equal(init.headers["content-type"], "image/jpeg");
      assert.equal(sha256(Buffer.from(init.body)), sha256(OK_BYTES));
      return Response.json({ Key: "ok.jpg" }, { status: 200 });
    }
    if (url === universityPhotoPublicUrl("ok.jpg")) return imageResponse(OK_BYTES);
    throw new Error(`unexpected request: ${method} ${url}`);
  };
  const result = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: APPLY_MANIFEST, fetchImpl });
  assert.equal(result.exitCode, 0);
  assert.equal(result.report.status, "applied");
  assert.equal(result.report.bucketStatus, "created_and_verified");
  assert.deepEqual(result.report.uploaded, ["ok"]);
  assert.deepEqual(result.report.failures, []);
  assert.equal(result.manifest.entries.ok.migrated, true);
  assert.equal(result.manifest.totals.migrated, 1);
  assert.equal(calls.filter(call => call.startsWith("POST")).length, 2);
  assert.equal(JSON.stringify(result).includes(transportKey), false);
});

test("apply targets exactly the self-hosted origin when NEXT_PUBLIC_SUPABASE_URL is the self-hosted stack (cutover)", async () => {
  const base = SELFHOSTED_SUPABASE_URL;
  const urls = [];
  let bucketReads = 0;
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (url === CHECK_LIBRARY.ok.path) return imageResponse(OK_BYTES);
    urls.push(`${method} ${url}`);
    if (url === `${base}/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`) {
      bucketReads += 1;
      return bucketReads === 1
        ? Response.json({ code: "NoSuchBucket" }, { status: 404 })
        : Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
    }
    if (url === `${base}/storage/v1/bucket` && method === "POST") return Response.json({ name: UNIVERSITY_PHOTO_BUCKET.name }, { status: 200 });
    if (method === "POST" && url === `${base}/storage/v1/object/${UNIVERSITY_PHOTO_BUCKET.id}/ok.jpg`) return Response.json({ Key: "ok.jpg" }, { status: 200 });
    if (url === universityPhotoPublicUrl("ok.jpg", base)) return imageResponse(OK_BYTES);
    throw new Error(`unexpected request: ${method} ${url}`);
  };
  const selfHosted = { NEXT_PUBLIC_SUPABASE_URL: base, EVO_PLATFORM_SUPABASE_SECRET_KEY: transportKey };
  const result = await applyUniversityPhotoMigration({ environment: selfHosted, manifest: APPLY_MANIFEST, fetchImpl });
  assert.equal(result.report.status, "applied");
  assert.ok(urls.length >= 4 && urls.every(call => call.split(" ")[1].startsWith(`${base}/`)), urls.join("\n"));

  // JWT keys: the self-hosted stack has no `ref` claim (the check is skipped); a cloud key is not sent there.
  const jwt = payload => `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
  const never = () => assert.fail("a rejected key must not reach the network");
  const cloudKeyToSelfHosted = await applyUniversityPhotoMigration({ manifest: APPLY_MANIFEST, fetchImpl: never,
    environment: { ...selfHosted, EVO_PLATFORM_SUPABASE_SECRET_KEY: jwt({ role: "service_role", ref: CLOUD_REF }) } });
  assert.equal(cloudKeyToSelfHosted.report.status, "credential_invalid");
  const noRefKey = await applyUniversityPhotoMigration({ manifest: APPLY_MANIFEST,
    environment: { ...selfHosted, EVO_PLATFORM_SUPABASE_SECRET_KEY: jwt({ role: "service_role" }) }, fetchImpl });
  assert.equal(noRefKey.report.status, "applied");
  // neighbours of the exact origin never match
  for (const url of ["https://supabase.evoadmissions.com.attacker.invalid", "https://evoadmissions.com", "https://supabase.evoadmissions.com:8443", "http://supabase.evoadmissions.com", `https://${CLOUD_REF}.supabase.co`]) {
    const refused = await applyUniversityPhotoMigration({ manifest: APPLY_MANIFEST, fetchImpl: never,
      environment: { ...selfHosted, NEXT_PUBLIC_SUPABASE_URL: url } });
    assert.match(refused.report.status, /^(project_mismatch|configuration_invalid)$/u, url);
  }
});

test("apply records drifted sources as unmigratable instead of uploading them", async () => {
  const drifted = Buffer.alloc(4096, 9);
  const fetchImpl = async (url, init = {}) => {
    if (url.endsWith(`/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`)) {
      return Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
    }
    if (url === CHECK_LIBRARY.ok.path) return imageResponse(drifted);
    assert.fail(`unexpected request: ${init.method ?? "GET"} ${url}`);
  };
  const result = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: APPLY_MANIFEST, fetchImpl });
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.status, "applied_with_failures");
  assert.deepEqual(result.report.failures, [{ key: "ok", reason: "content_drifted" }]);
  assert.equal(result.manifest.entries.ok.status, "failed");
  assert.equal(result.manifest.entries.ok.migrated, false);
});

// C8 (20.11.2026): imgproxy of the self-hosted stack refuses sources above 16.8 MP, so such a source is stored as one
// reduced JPEG copy; everything else stays byte for byte.
const solidJpeg = (width, height) => sharp({ create: { width, height, channels: 3, background: { r: 40, g: 110, b: 170 } } })
  .jpeg({ quality: 70 }).toBuffer();

test("a source above the imgproxy limit is stored as one reduced JPEG copy; a smaller source stays byte for byte", async () => {
  assert.equal(RENDER_MAX_SOURCE_PIXELS, 16_800_000);
  const big = await solidJpeg(5200, 3400), small = await solidJpeg(1600, 1000);
  assert.ok(5200 * 3400 > RENDER_MAX_SOURCE_PIXELS);
  const fetchImpl = async (url) => (url === CHECK_LIBRARY.ok.path ? imageResponse(big)
    : url === CHECK_LIBRARY.gone.path ? imageResponse(small) : new Response("x", { status: 404 }));
  const library = { ok: CHECK_LIBRARY.ok, gone: CHECK_LIBRARY.gone };
  const first = await checkUniversityPhotoMigration({ library, sites: new Map(), fetchImpl, concurrency: 1 });
  const derived = first.manifest.entries.ok;
  assert.equal(derived.status, "verified");
  assert.equal(derived.contentType, "image/jpeg");
  assert.equal(derived.objectPath, "ok.jpg");
  assert.deepEqual(derived.derivedFrom, { sha256: sha256(big), bytes: big.byteLength, contentType: "image/jpeg", width: 5200, height: 3400 });
  assert.notEqual(derived.sha256, sha256(big));
  const kept = first.manifest.entries.gone;
  assert.equal(kept.sha256, sha256(small));
  assert.equal(Object.hasOwn(kept, "derivedFrom"), false);
  const again = await checkUniversityPhotoMigration({ library, sites: new Map(), fetchImpl, concurrency: 1 });
  assert.equal(again.manifest.entries.ok.sha256, derived.sha256, "the reduced copy is deterministic");

  // Apply re-derives from the re-downloaded source and uploads exactly the recorded copy: long side 4096, same ratio.
  let uploaded = null;
  const applyFetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    if (url.endsWith(`/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`)) {
      return Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
    }
    if (url === CHECK_LIBRARY.ok.path) return imageResponse(big);
    if (method === "POST" && url.endsWith(`/storage/v1/object/${UNIVERSITY_PHOTO_BUCKET.id}/ok.jpg`)) {
      assert.equal(init.headers["content-type"], "image/jpeg");
      uploaded = Buffer.from(init.body);
      return Response.json({ Key: "ok.jpg" }, { status: 200 });
    }
    if (url === universityPhotoPublicUrl("ok.jpg")) return imageResponse(uploaded);
    throw new Error(`unexpected request: ${method} ${url}`);
  };
  const manifest = { ...APPLY_MANIFEST, entries: { ok: derived } };
  const applied = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest, fetchImpl: applyFetch });
  assert.equal(applied.report.status, "applied");
  assert.equal(sha256(uploaded), derived.sha256);
  const { width, height } = await sharp(uploaded).metadata();
  assert.equal(width, DERIVED_MAX_SIDE);
  assert.equal(height, Math.round((3400 * DERIVED_MAX_SIDE) / 5200));
  assert.ok(width * height <= RENDER_MAX_SOURCE_PIXELS);
  assert.deepEqual(applied.manifest.entries.ok.derivedFrom, derived.derivedFrom);

  // A source that changed after --check is not uploaded, reduced or not.
  const changed = await solidJpeg(5300, 3400);
  const drift = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest, fetchImpl: async (url, init = {}) => (
    url === CHECK_LIBRARY.ok.path ? imageResponse(changed) : applyFetch(url, init)) });
  assert.deepEqual(drift.report.failures, [{ key: "ok", reason: "content_drifted" }]);
});

test("the limit is strict, a square source fits after reduction, and apply refuses a source that changed only in metadata", async () => {
  // Exactly 16 800 000 pixels stays as is; one more column is reduced.
  const atLimit = await solidJpeg(4200, 4000), overLimit = await solidJpeg(4201, 4000), square = await solidJpeg(5000, 5000);
  const library = { ok: CHECK_LIBRARY.ok, gone: CHECK_LIBRARY.gone, official: { ...CHECK_LIBRARY.ok, path: "https://photos.example/square.jpg" } };
  const bytesFor = { [CHECK_LIBRARY.ok.path]: atLimit, [CHECK_LIBRARY.gone.path]: overLimit, "https://photos.example/square.jpg": square };
  const checked = await checkUniversityPhotoMigration({ library, sites: new Map(), concurrency: 1,
    fetchImpl: async (url) => (bytesFor[url] ? imageResponse(bytesFor[url]) : new Response("x", { status: 404 })) });
  assert.equal(checked.manifest.entries.ok.sha256, sha256(atLimit));
  assert.equal(Object.hasOwn(checked.manifest.entries.ok, "derivedFrom"), false);
  assert.equal(checked.manifest.entries.gone.derivedFrom.width, 4201);
  assert.equal(checked.manifest.entries.official.derivedFrom.width, 5000);

  // The same frame with a JPEG comment segment (COM right after SOI, pixels untouched): other source bytes, the very
  // same reduced copy. Apply must not upload it under the old derivedFrom.
  const big = await solidJpeg(5200, 3400);
  const note = Buffer.from("changed metadata");
  const commented = Buffer.concat([big.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, note.length + 2]), note, big.subarray(2)]);
  assert.notEqual(sha256(commented), sha256(big));
  const checkWith = async (source) => (await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, sites: new Map(),
    fetchImpl: async (url) => (url === CHECK_LIBRARY.ok.path ? imageResponse(source) : new Response("x", { status: 404 })) })).manifest.entries.ok;
  const derived = await checkWith(big);
  assert.equal((await checkWith(commented)).sha256, derived.sha256, "the copy itself does not change");
  const result = await applyUniversityPhotoMigration({ environment: applyEnvironment, manifest: { ...APPLY_MANIFEST, entries: { ok: derived } },
    fetchImpl: async (url, init = {}) => {
      if (url.endsWith(`/storage/v1/bucket/${UNIVERSITY_PHOTO_BUCKET.id}`)) {
        return Response.json({ ...UNIVERSITY_PHOTO_BUCKET, allowed_mime_types: [...UNIVERSITY_PHOTO_BUCKET.allowed_mime_types] });
      }
      if (url === CHECK_LIBRARY.ok.path) return imageResponse(commented);
      assert.fail(`unexpected request: ${init.method ?? "GET"} ${url}`);
    } });
  assert.deepEqual(result.report.failures, [{ key: "ok", reason: "content_drifted" }]);
});

test("re-check keeps a migrated reduced copy while its source is unchanged, whatever bytes another encoder gives", async () => {
  const big = await solidJpeg(5200, 3400);
  const fetchImpl = async (url) => (url === CHECK_LIBRARY.ok.path ? imageResponse(big) : new Response("x", { status: 404 }));
  const stored = { sha256: "b".repeat(64), bytes: 123456 };
  const previous = (sourceSha) => ({ schema: UNIVERSITY_PHOTO_MANIFEST_SCHEMA, entries: { ok: { migrated: true, objectPath: "ok.jpg", ...stored,
    derivedFrom: { sha256: sourceSha, bytes: big.byteLength, contentType: "image/jpeg", width: 5200, height: 3400 } } } });
  const kept = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: previous(sha256(big)) });
  assert.equal(kept.manifest.entries.ok.migrated, true);
  assert.equal(kept.manifest.entries.ok.sha256, stored.sha256, "the bucket keeps the bytes that were uploaded");
  assert.equal(kept.manifest.entries.ok.bytes, stored.bytes);
  const drifted = await checkUniversityPhotoMigration({ library: { ok: CHECK_LIBRARY.ok }, fetchImpl, previous: previous("0".repeat(64)) });
  assert.equal(drifted.manifest.entries.ok.migrated, false);
  assert.equal(drifted.manifest.entries.ok.reason, "source_drifted_since_migration");
});

test("CLI: offline default plan, explicit modes only, no secret leakage", async () => {
  let written = "";
  const write = value => { written += value; };
  assert.equal(await runUniversityPhotoMigrationCli([], { write }), 0);
  const plan = JSON.parse(written);
  assert.equal(plan.schema, "evo-university-photos-plan/v1");
  assert.equal(plan.totals.entries, Object.keys(library).length);
  assert.equal(plan.totals.invalid, 0);

  written = "";
  assert.equal(await runUniversityPhotoMigrationCli(["--unknown"], { write }), 1);
  assert.match(written, /arguments_invalid/u);
  written = "";
  assert.equal(await runUniversityPhotoMigrationCli(["--apply", transportKey], { write }), 1);
  assert.equal(written.includes(transportKey), false);
  // --apply без env падает на конфигурации до сети и не переписывает манифест.
  written = "";
  let manifestWrites = 0;
  const exitCode = await runUniversityPhotoMigrationCli(["--apply"], { write, environment: {},
    manifest: APPLY_MANIFEST, writeManifest: () => { manifestWrites += 1; },
    fetchImpl() { assert.fail("no network without credentials"); } });
  assert.equal(exitCode, 1);
  assert.match(written, /configuration_invalid/u);
  assert.equal(manifestWrites, 0);
});

test("reduced copies (srcset) exist only for verified migrated photos and keep the aspect ratio (план A)", () => {
  const render = UNIVERSITY_PHOTO_RENDER_BASE_URL;
  assert.equal(render, UNIVERSITY_PHOTO_PUBLIC_BASE_URL.replace("/object/public/", "/render/image/public/"));
  assert.equal(
    resolveUniversityPhotoSrcSet("alpha", FIXTURE_PHOTOS, { alpha: migratedEntry }, render, [480, 800]),
    `${render}/alpha.jpg?width=480&height=2500&resize=contain&quality=70 480w, ${render}/alpha.jpg?width=800&height=2500&resize=contain&quality=70 800w`,
  );
  for (const entry of [{ ...migratedEntry, migrated: false }, { ...migratedEntry, status: "ineligible" }, { ...migratedEntry, objectPath: "beta.jpg" }]) {
    assert.equal(resolveUniversityPhotoSrcSet("alpha", FIXTURE_PHOTOS, { alpha: entry }, render, [480]), null, "a hotlink is never resized by us");
  }
  assert.equal(resolveUniversityPhotoSrcSet("alpha", FIXTURE_PHOTOS, { alpha: migratedEntry }, render, []), null);
  assert.equal(resolveUniversityPhotoSrcSet(null, FIXTURE_PHOTOS, { alpha: migratedEntry }, render, [480]), null);
  assert.equal(resolveUniversityPhotoSrcSet("toString", FIXTURE_PHOTOS, { alpha: migratedEntry }, render, [480]), null);

  // Real manifest: every migrated photo gets reduced copies, every hotlink none.
  for (const [key, entry] of Object.entries(manifest.entries)) {
    const srcSet = universityPhotoSrcSet(key, [480, 800]);
    if (entry.status === "verified" && entry.migrated === true) {
      assert.match(srcSet, new RegExp(`^${render.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/${key}(?:-[0-9a-f]{12})?\\.[a-z]+\\?width=480&height=2500&resize=contain&quality=70 480w, `), key);
    } else {
      assert.equal(srcSet, null, key);
    }
  }
  // The frame falls back to the original src once before it reports a failure.
  const frame = readFileSync(new URL("../src/components/platform/universities/UniversityPhotoFrame.tsx", import.meta.url), "utf8");
  assert.match(frame, /onError=\{\(\) => \(reduced \? setOriginalOnly\(src\) : setFailedUrl\(src\)\)\}/u);
  // A load that failed before hydration is replayed through the same onError (no broken-image icon).
  assert.match(frame, /useRef<HTMLImageElement \| null>/u);
  assert.match(frame, /image\.complete && image\.naturalWidth === 0\) image\.dispatchEvent\(new Event\("error"\)\)/u);
  assert.match(frame, /<img\s+ref=\{ref\}/u);
});
