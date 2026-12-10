// «Китайский» (миграция 417): правила контракта и настоящий поток действий через синтетические порты. Офлайн-проверка
// поведения: ни Auth, ни база, ни интерфейс не заявляются (границу базы держит набор supabase/tests/platform_chinese_lesson.sql).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import ts from "typescript";

import * as contract from "../src/lib/portal/chinese-lesson.ts";
import * as csca from "../src/lib/portal/csca-home-card.ts";
import { source as sourceWord } from "../src/lib/v3/wording.ts";

const {
  CHINESE_LESSON_SOURCE_KEY,
  bishkekMomentToIso,
  chineseLessonAvailableFor,
  chineseLessonLinkText,
  chineseLessonState,
  chineseLessonWhen,
  chineseRecordingDate,
  isoToBishkekFields,
  parseChineseLessonCard,
  parseChineseLessonStaff,
  validateChineseLessonInput,
  validateChineseRecordingInput,
} = contract;

const id = (n) => `41700000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const URL_OK = "https://zoom.example.invalid/j/1234567890";
const STARTS = "2026-12-12T05:00:00Z";

const lesson = (patch = {}) => ({
  id: id(1), startsAt: STARTS, title: "Урок 4 · Время и даты", signedUp: false, signedUpAt: null, joinUrl: null, ...patch,
});
const signedLesson = (patch = {}) => lesson({ signedUp: true, signedUpAt: "2026-12-10T08:00:00Z", joinUrl: URL_OK, ...patch });

// ---------------------------------------------------------------------------
// Кому виден раздел: то же правило, что у Портала (уровень доступа + выбор страны), второго правила нет.
// ---------------------------------------------------------------------------
test("a prospect always sees the section; a client only with the country China", () => {
  assert.equal(chineseLessonAvailableFor("approved", null), true);
  assert.equal(chineseLessonAvailableFor("approved", { country: "MY" }), true);
  assert.equal(chineseLessonAvailableFor("assisted", { country: "CN" }), true);
  for (const choice of [{ country: "MY" }, { country: "UNDECIDED" }, { country: null }, null]) {
    assert.equal(chineseLessonAvailableFor("assisted", choice), false, JSON.stringify(choice));
  }
  for (const tier of [undefined, null, "", "staff", "admin"]) {
    assert.equal(chineseLessonAvailableFor(tier, { country: "CN" }), false, String(tier));
  }
});

test("the client rule is exactly the CSCA rule (one country rule, not two)", () => {
  for (const choice of [{ country: "CN" }, { country: "MY" }, { country: "UNDECIDED" }, { country: null }, null]) {
    assert.equal(chineseLessonAvailableFor("assisted", choice), csca.cscaAvailableFor(choice));
  }
});

// ---------------------------------------------------------------------------
// Чтение: терпимое к лишним ключам, строгое к форме; ссылка только у записавшегося.
// ---------------------------------------------------------------------------
test("the card decoder ignores unknown keys and never hands a link to a student who is not signed up", () => {
  const card = parseChineseLessonCard({ audience: "prospect", extra: 1, lesson: { ...lesson(), futureField: "x", joinUrl: URL_OK } });
  assert.deepEqual(card, { audience: "prospect", lesson: lesson(), recordings: [] });
  assert.equal(card.lesson.joinUrl, null);
  assert.equal(chineseLessonState(card), "open");
  const signed = parseChineseLessonCard({ audience: "client", lesson: signedLesson() });
  assert.equal(chineseLessonState(signed), "signed");
  assert.equal(signed.lesson.joinUrl, URL_OK);
  assert.equal(chineseLessonState(parseChineseLessonCard({ audience: "prospect", lesson: null })), "empty");
});

test("a malformed card fails closed instead of drawing a half card", () => {
  const broken = [
    null, [], "x", {}, { audience: "prospect" }, { audience: "staff", lesson: null },
    { audience: "prospect", lesson: { ...lesson(), id: "not-a-uuid" } },
    { audience: "prospect", lesson: { ...lesson(), startsAt: "tomorrow" } },
    { audience: "prospect", lesson: { ...lesson(), startsAt: "2026-12-12T11:00:00+06:00" } },
    { audience: "prospect", lesson: { ...lesson(), title: "" } },
    { audience: "prospect", lesson: { ...lesson(), title: "я".repeat(81) } },
    { audience: "prospect", lesson: { ...lesson(), signedUp: "yes" } },
    // Записан, но без ссылки или с небезопасной ссылкой: экран не должен рисовать «Перейти к уроку».
    { audience: "prospect", lesson: signedLesson({ joinUrl: null }) },
    { audience: "prospect", lesson: signedLesson({ joinUrl: "http://zoom.example.invalid/j/1" }) },
    { audience: "prospect", lesson: signedLesson({ joinUrl: "javascript:alert(1)" }) },
    { audience: "prospect", lesson: signedLesson({ signedUpAt: null }) },
  ];
  for (const value of broken) assert.equal(parseChineseLessonCard(value), null, JSON.stringify(value));
});

test("the CRM read keeps names with lead and case ids and rejects drift", () => {
  const staff = {
    lesson: { id: id(1), startsAt: STARTS, title: null, joinUrl: URL_OK, past: false },
    signups: {
      count: 2,
      items: [
        { name: "Нурлан А.", isClient: false, leadId: id(5), caseId: id(6), signedUpAt: "2026-12-10T08:00:00Z", extra: true },
        { name: "Айдана Б.", isClient: true, leadId: null, caseId: id(7), signedUpAt: "2026-12-10T09:00:00Z" },
      ],
    },
  };
  const parsed = parseChineseLessonStaff(staff);
  assert.equal(parsed.signups.count, 2);
  assert.deepEqual(parsed.signups.items.map((item) => [item.name, item.isClient, item.leadId, item.caseId]),
    [["Нурлан А.", false, id(5), id(6)], ["Айдана Б.", true, null, id(7)]]);
  assert.equal(parseChineseLessonStaff({ lesson: null, signups: { count: 0, items: [] } }).lesson, null);
  for (const broken of [
    null, {}, { lesson: null }, { lesson: null, signups: { count: -1, items: [] } },
    { lesson: null, signups: { count: 1, items: [{ name: "x", isClient: false, leadId: "bad", caseId: null, signedUpAt: STARTS }] } },
    { ...staff, lesson: { ...staff.lesson, joinUrl: "http://zoom.example.invalid/j/1" } },
  ]) assert.equal(parseChineseLessonStaff(broken), null, JSON.stringify(broken));
});

// ---------------------------------------------------------------------------
// Время: вводят и показывают по Бишкеку (UTC+6).
// ---------------------------------------------------------------------------
test("Bishkek date and time convert to a real instant and back", () => {
  assert.equal(bishkekMomentToIso("2026-12-12", "11:00"), STARTS);
  assert.equal(bishkekMomentToIso("2026-12-12", "00:30"), "2026-12-11T18:30:00Z");
  assert.deepEqual(isoToBishkekFields(STARTS), { date: "2026-12-12", time: "11:00" });
  assert.deepEqual(isoToBishkekFields("2026-12-11T18:30:00Z"), { date: "2026-12-12", time: "00:30" });
  for (const [date, time] of [["2026-02-31", "11:00"], ["2026-13-01", "11:00"], ["2026-12-12", "24:00"], ["2026-12-12", "11:60"],
    ["12.12.2026", "11:00"], ["2026-12-12", "11:00:00"], ["", ""], [null, "11:00"], ["2026-12-12", undefined]]) {
    assert.equal(bishkekMomentToIso(date, time), null, `${date} ${time}`);
  }
});

test("the lesson time is shown in Bishkek time in both Portal languages", () => {
  const ru = chineseLessonWhen(STARTS, "ru");
  assert.match(ru, /11:00/u);
  assert.match(ru, /12/u);
  assert.match(ru, /суббота/iu);
  assert.match(chineseLessonWhen(STARTS, "ky"), /11:00/u);
  assert.equal(chineseLessonWhen("not a date", "ru"), null);
  assert.equal(chineseLessonLinkText(URL_OK), "zoom.example.invalid/j/1234567890");
  assert.equal(chineseLessonLinkText("https://youtu.be/abc/"), "youtu.be/abc");
});

// ---------------------------------------------------------------------------
// Ввод сотрудника: та же строгость, что в базе.
// ---------------------------------------------------------------------------
const NOW = new Date("2026-12-09T08:00:00Z");
const form = (patch = {}) => ({ date: "2026-12-12", time: "11:00", title: "  Урок 4  ", url: `  ${URL_OK}  `, ...patch });

test("a valid lesson form becomes one strict command; the title is optional", () => {
  assert.deepEqual(validateChineseLessonInput(form(), NOW), { ok: true, value: { startsAt: STARTS, title: "Урок 4", joinUrl: URL_OK } });
  assert.equal(validateChineseLessonInput(form({ title: "   " }), NOW).value.title, null);
});

test("an invalid lesson form names the first wrong field and writes nothing", () => {
  const cases = [
    [{ date: "2026-12-08" }, "date"], // прошлое
    [{ date: "2028-12-12" }, "date"], // дальше чем на год
    [{ date: "" }, "date"],
    [{ date: "2026-02-31" }, "date"],
    [{ time: "25:00" }, "time"],
    [{ title: "я".repeat(81) }, "title"],
    [{ title: "Тема\u0007" }, "title"],
    [{ url: "http://zoom.example.invalid/j/1" }, "url"],
    [{ url: "javascript:alert(1)" }, "url"],
    [{ url: "https://zoom.example.invalid/a b" }, "url"],
    [{ url: "" }, "url"],
    [{ url: undefined }, "url"],
  ];
  for (const [patch, field] of cases) {
    assert.deepEqual(validateChineseLessonInput(form(patch), NOW), { ok: false, field }, JSON.stringify(patch));
  }
});

test("a lesson that is already running keeps its time and still lets staff fix the link", () => {
  const running = "2026-12-09T04:00:00Z"; // 10:00 по Бишкеку, час назад
  const input = form({ date: "2026-12-09", time: "10:00" });
  assert.equal(validateChineseLessonInput(input, NOW).ok, false);
  assert.equal(validateChineseLessonInput(input, NOW, running).ok, true);
  assert.equal(validateChineseLessonInput(form({ date: "2026-12-09", time: "09:00" }), NOW, running).ok, false);
});

// ---------------------------------------------------------------------------
// Одна подпись источника лида.
// ---------------------------------------------------------------------------
test("the lead source has a stable code and one label in the wording dictionary", () => {
  assert.equal(CHINESE_LESSON_SOURCE_KEY, "chinese_lesson");
  assert.equal(sourceWord(CHINESE_LESSON_SOURCE_KEY), "Китайский: урок");
});

// ---------------------------------------------------------------------------
// Действия студента: реальный поток через порты.
// ---------------------------------------------------------------------------
const compile = (path) => ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const compiled = {
  actions: compile("src/lib/portal/chinese-lesson-actions.ts"),
  access: compile("src/lib/portal/chinese-lesson-access.ts"),
  source: compile("src/lib/portal/chinese-lesson-source.ts"),
  staffActions: compile("src/lib/platform-chinese-lesson-actions.ts"),
  staffSource: compile("src/lib/v3/chinese-lesson-source.ts"),
};

function portalHarness({ tier = "approved", choice = { country: null }, choiceThrows = false, rpc = () => ({ data: null, error: null }) } = {}) {
  const calls = [], refreshed = [], redirects = [];
  let choiceReads = 0;
  const actions = {}, access = {}, source = {};
  const requirePort = (name) => {
    if (name === "server-only") return {};
    if (name === "next/cache") return { revalidatePath: (path) => refreshed.push(path) };
    if (name === "next/navigation") return { redirect: (to) => { redirects.push(to); throw new Error(`NEXT_REDIRECT:${to}`); } };
    if (name.endsWith("student-portal-guards")) return { requireStudentPortalActor: async () => ({ accessTier: tier }) };
    if (name.endsWith("country-choice-source")) {
      return { readStudentCountryChoice: async () => { choiceReads += 1; if (choiceThrows) throw new Error("choice unavailable"); return choice; } };
    }
    if (name.endsWith("supabase/server")) {
      return { createSupabaseServerClient: async () => ({
        schema(schema) { assert.equal(schema, "platform"); return this; },
        async rpc(rpcName, args) { calls.push([rpcName, args]); return rpc(rpcName, args); },
      }) };
    }
    if (name.endsWith("chinese-lesson-access")) return access;
    if (name.endsWith("chinese-lesson-source")) return source;
    if (name.endsWith("chinese-lesson.ts") || name.endsWith("/chinese-lesson")) return contract;
    if (name.endsWith("csca-home-card.ts")) return csca;
    throw new Error(`Unexpected import: ${name}`);
  };
  runInNewContext(compiled.source, { exports: source, require: requirePort, crypto: globalThis.crypto });
  runInNewContext(compiled.access, { exports: access, require: requirePort });
  runInNewContext(compiled.actions, { exports: actions, require: requirePort });
  return { actions: plainActions(actions), access, source, calls, refreshed, redirects, choiceReads: () => choiceReads };
}

// Результаты действий создаются в отдельном контексте vm: сравниваем их как обычные данные.
const plain = (value) => JSON.parse(JSON.stringify(value ?? null));
const plainActions = (actions) => Object.fromEntries(Object.entries(actions).map(([name, fn]) => [name, async (...args) => plain(await fn(...args))]));

const CARD_OPEN = { audience: "prospect", lesson: lesson() };
const CARD_SIGNED = { audience: "prospect", lesson: signedLesson() };

test("a prospect signs up: one RPC with the lesson id, the page is refreshed, the link arrives", async () => {
  const h = portalHarness({ rpc: () => ({ data: CARD_SIGNED, error: null }) });
  const result = await h.actions.signUpForChineseLessonAction(id(1));
  assert.equal(result.ok, true);
  assert.equal(result.card.lesson.joinUrl, URL_OK);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], "portal_chinese_lesson_sign_up_v1");
  assert.equal(h.calls[0][1].p_lesson_id, id(1));
  assert.match(h.calls[0][1].p_request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.deepEqual(h.refreshed, ["/portal/chinese"]);
  // Не клиенту выбор страны не нужен.
  assert.equal(h.choiceReads(), 0);
});

test("cancelling goes through its own RPC and returns the card without the link", async () => {
  const h = portalHarness({ rpc: () => ({ data: CARD_OPEN, error: null }) });
  const result = await h.actions.cancelChineseLessonSignUpAction(id(1));
  assert.equal(result.ok, true);
  assert.equal(result.card.lesson.joinUrl, null);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], "portal_chinese_lesson_cancel_v1");
  assert.equal(h.calls[0][1].p_lesson_id, id(1));
  assert.equal(typeof h.calls[0][1].p_request_id, "string");
});

test("a client with China signs up; a client with another country or an unreadable choice never reaches the RPC", async () => {
  const china = portalHarness({ tier: "assisted", choice: { country: "CN" }, rpc: () => ({ data: { audience: "client", lesson: signedLesson() }, error: null }) });
  assert.equal((await china.actions.signUpForChineseLessonAction(id(1))).ok, true);
  assert.equal(china.calls.length, 1);
  for (const harness of [
    portalHarness({ tier: "assisted", choice: { country: "MY" } }),
    portalHarness({ tier: "assisted", choice: { country: null } }),
    portalHarness({ tier: "assisted", choiceThrows: true }),
    portalHarness({ tier: "staff" }),
  ]) {
    assert.deepEqual(await harness.actions.signUpForChineseLessonAction(id(1)), { ok: false, reason: "unavailable" });
    assert.deepEqual(await harness.actions.cancelChineseLessonSignUpAction(id(1)), { ok: false, reason: "unavailable" });
    assert.equal(harness.calls.length, 0);
  }
});

test("a bad lesson id is refused before any RPC", async () => {
  const h = portalHarness();
  for (const bad of [undefined, null, "", "x", 5, {}, `${id(1)} `]) {
    assert.deepEqual(await h.actions.signUpForChineseLessonAction(bad), { ok: false, reason: "unavailable" });
  }
  assert.equal(h.calls.length, 0);
});

test("a lesson that changed meanwhile returns the fresh card instead of a stale success", async () => {
  const fresh = { audience: "prospect", lesson: lesson({ id: id(2) }) };
  const h = portalHarness({
    rpc: (name) => (name === "portal_chinese_lesson_sign_up_v1" ? { data: null, error: { code: "PT409", message: "chinese_lesson_changed" } } : { data: fresh, error: null }),
  });
  const result = await h.actions.signUpForChineseLessonAction(id(1));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "changed");
  assert.equal(result.card.lesson.id, id(2));
  assert.deepEqual(h.calls.map(([name]) => name), ["portal_chinese_lesson_sign_up_v1", "portal_chinese_lesson_v1"]);
});

test("a database refusal, a transport error and a malformed answer are a plain failure, never a success", async () => {
  for (const rpc of [
    () => ({ data: null, error: { code: "42501", message: "Chinese lesson unavailable" } }),
    () => ({ data: null, error: { code: "XX000", message: "boom" } }),
    () => ({ data: { audience: "prospect" }, error: null }),
    () => ({ data: signedLesson(), error: null }),
    () => { throw new Error("network"); },
  ]) {
    const h = portalHarness({ rpc });
    assert.deepEqual(await h.actions.signUpForChineseLessonAction(id(1)), { ok: false, reason: "unavailable" });
    assert.deepEqual(h.refreshed, []);
  }
});

test("the page guard sends a student without the section to Home", async () => {
  const blocked = portalHarness({ tier: "assisted", choice: { country: "MY" } });
  await assert.rejects(blocked.access.requireChineseLessonPortalActor(), /NEXT_REDIRECT:\/portal/u);
  assert.deepEqual(blocked.redirects, ["/portal"]);
  const open = portalHarness({ tier: "assisted", choice: { country: "CN" } });
  assert.equal((await open.access.requireChineseLessonPortalActor()).accessTier, "assisted");
  const prospect = portalHarness({ tier: "approved" });
  assert.equal(await prospect.access.chineseLessonAccessForCurrentStudent(), true);
});

// ---------------------------------------------------------------------------
// «Записи уроков» (миграция 422): терпимое чтение, строгая запись.
// ---------------------------------------------------------------------------
const rec = (n, patch = {}) => ({ id: id(100 + n), title: `Урок ${n}`, url: `https://rec.example.invalid/${n}`, addedAt: "2026-12-10T08:00:00Z", ...patch });

test("recordings: a card without the key reads as no recordings, a list keeps its order and drops malformed items", () => {
  assert.deepEqual(parseChineseLessonCard({ audience: "prospect", lesson: null }).recordings, []);
  assert.deepEqual(parseChineseLessonCard({ audience: "prospect", lesson: null, recordings: "x" }).recordings, []);
  assert.deepEqual(parseChineseLessonCard({ audience: "prospect", lesson: null, recordings: null }).recordings, []);
  const card = parseChineseLessonCard({
    audience: "client",
    lesson: lesson(),
    recordings: [
      rec(1, { future: true }),
      rec(2, { url: "http://rec.example.invalid/2" }),
      rec(3, { url: "javascript:alert(1)" }),
      rec(4, { title: "" }),
      rec(5, { id: "bad" }),
      rec(6, { addedAt: "yesterday" }),
      null,
      rec(7),
    ],
  });
  assert.deepEqual(card.recordings.map((item) => item.title), ["Урок 1", "Урок 7"]);
  assert.deepEqual(Object.keys(card.recordings[0]).sort(), ["addedAt", "id", "title", "url"]);
  // Битые записи не портят карточку урока: она остаётся читаемой.
  assert.equal(card.lesson.id, id(1));
});

test("recordings reach the CRM read as well, and a missing key is an empty list", () => {
  const base = { lesson: null, signups: { count: 0, items: [] } };
  assert.deepEqual(parseChineseLessonStaff(base).recordings, []);
  assert.deepEqual(parseChineseLessonStaff({ ...base, recordings: [rec(1), rec(2, { url: "ftp://x.example.invalid/2" })] }).recordings.map((r) => r.title), ["Урок 1"]);
});

test("the recording form is strict: a title and an https link, trimmed", () => {
  assert.deepEqual(validateChineseRecordingInput({ title: "  Урок 1  ", url: " https://rec.example.invalid/1 " }),
    { ok: true, value: { title: "Урок 1", url: "https://rec.example.invalid/1" } });
  for (const [patch, field] of [
    [{ title: "   " }, "title"], [{ title: "я".repeat(81) }, "title"], [{ title: "Урок\u0007" }, "title"], [{ title: 5 }, "title"],
    [{ url: "http://rec.example.invalid/1" }, "url"], [{ url: "https://rec.example.invalid/a b" }, "url"], [{ url: "" }, "url"],
    [{ url: "https://rec.example.invalid/" + "a".repeat(480) }, "url"], [{ url: null }, "url"],
  ]) {
    assert.deepEqual(validateChineseRecordingInput({ title: "Урок 1", url: "https://rec.example.invalid/1", ...patch }), { ok: false, field }, JSON.stringify(patch));
  }
});

test("a recording date is shown by Bishkek time as dd.MM.yyyy", () => {
  assert.equal(chineseRecordingDate("2026-12-10T20:30:00Z", "ru"), "11.12.2026");
  assert.equal(chineseRecordingDate("nonsense", "ru"), null);
});

// ---------------------------------------------------------------------------
// Действия сотрудника.
// ---------------------------------------------------------------------------
const STAFF_ANSWER = { lesson: { id: id(1), startsAt: STARTS, title: "Урок 4", joinUrl: URL_OK, past: false }, signups: { count: 0, items: [] } };

function staffHarness({ admin = true, rpc = () => ({ data: STAFF_ANSWER, error: null }) } = {}) {
  const calls = [], refreshed = [];
  const actions = {}, source = {};
  const requirePort = (name) => {
    if (name === "server-only") return {};
    if (name === "next/cache") return { revalidatePath: (path) => refreshed.push(path) };
    if (name.endsWith("platform-guards")) return { requirePlatformStaffActor: async () => ({ organizationId: id(90) }) };
    if (name.endsWith("marketing-source.ts")) return { canUseMarketing: () => admin };
    if (name.endsWith("supabase/server.ts")) {
      return { createSupabaseServerClient: async () => ({
        schema(schema) { assert.equal(schema, "platform"); return this; },
        async rpc(rpcName, args) { calls.push([rpcName, args]); return rpc(rpcName, args); },
      }) };
    }
    if (name.endsWith("action-form-fields")) {
      return { exactActionStringFields: (formData, keys) => {
        const entries = [...formData.entries()];
        if (entries.some(([key]) => !keys.includes(key)) || keys.some((key) => !formData.has(key))) return null;
        return new Map(entries);
      } };
    }
    if (name.endsWith("v3/chinese-lesson-source") || name.endsWith("chinese-lesson-source.ts")) return source;
    if (name.endsWith("portal/chinese-lesson") || name.endsWith("chinese-lesson.ts")) return contract;
    throw new Error(`Unexpected import: ${name}`);
  };
  runInNewContext(compiled.staffSource, { exports: source, require: requirePort });
  runInNewContext(compiled.staffActions, { exports: actions, require: requirePort });
  return { actions: plainActions(actions), calls, refreshed };
}
const toForm = (fields) => { const data = new FormData(); for (const [k, v] of Object.entries(fields)) data.set(k, v); return data; };
const future = () => {
  const d = new Date(Date.now() + 3 * 86_400_000 + 6 * 3_600_000);
  return { date: d.toISOString().slice(0, 10), time: "11:00" };
};

test("the Admin sets a lesson: Bishkek time becomes UTC, an empty title becomes null, the CRM page is refreshed", async () => {
  const h = staffHarness();
  const { date, time } = future();
  const state = await h.actions.setChineseLessonAction({ status: "idle" }, toForm({ date, time, title: " ", url: URL_OK }));
  assert.deepEqual(state, { status: "saved" });
  const [, [rpcName, args]] = h.calls;
  assert.equal(rpcName, "staff_chinese_lesson_set_v1");
  assert.equal(args.p_starts_at, bishkekMomentToIso(date, time));
  assert.equal(args.p_title, null);
  assert.equal(args.p_join_url, URL_OK);
  assert.deepEqual(h.refreshed, ["/marketing"]);
});

test("an invalid lesson form is refused with the field and writes nothing", async () => {
  const h = staffHarness();
  const { date, time } = future();
  assert.deepEqual(await h.actions.setChineseLessonAction({ status: "idle" }, toForm({ date, time, title: "", url: "http://zoom.example.invalid/j/1" })),
    { status: "invalid", field: "url" });
  assert.deepEqual(await h.actions.setChineseLessonAction({ status: "idle" }, toForm({ date: "2020-01-01", time, title: "", url: URL_OK })),
    { status: "invalid", field: "date" });
  assert.deepEqual(await h.actions.setChineseLessonAction({ status: "idle" }, toForm({ date, time, title: "", url: URL_OK, extra: "x" })),
    { status: "invalid" });
  assert.equal(h.calls.some(([name]) => name === "staff_chinese_lesson_set_v1"), false);
  assert.deepEqual(h.refreshed, []);
});

test("anyone who is not the real Admin is refused before the database is touched", async () => {
  const h = staffHarness({ admin: false });
  const { date, time } = future();
  assert.deepEqual(await h.actions.setChineseLessonAction({ status: "idle" }, toForm({ date, time, title: "", url: URL_OK })), { status: "forbidden" });
  assert.deepEqual(await h.actions.clearChineseLessonAction({ status: "idle" }, toForm({})), { status: "forbidden" });
  assert.equal(h.calls.length, 0);
});

test("clearing the lesson calls its own RPC; a database refusal or malformed answer is not a success", async () => {
  const cleared = { lesson: null, signups: { count: 0, items: [] } };
  const h = staffHarness({ rpc: () => ({ data: cleared, error: null }) });
  assert.deepEqual(await h.actions.clearChineseLessonAction({ status: "idle" }, toForm({})), { status: "cleared" });
  assert.deepEqual(plain(h.calls), [["staff_chinese_lesson_clear_v1", null]]);
  assert.deepEqual(h.refreshed, ["/marketing"]);
  const refused = staffHarness({ rpc: () => ({ data: null, error: { code: "42501", message: "marketing_forbidden" } }) });
  assert.deepEqual(await refused.actions.clearChineseLessonAction({ status: "idle" }, toForm({})), { status: "forbidden" });
  const drift = staffHarness({ rpc: () => ({ data: { lesson: null }, error: null }) });
  assert.deepEqual(await drift.actions.clearChineseLessonAction({ status: "idle" }, toForm({})), { status: "unavailable" });
  assert.deepEqual(drift.refreshed, []);
});

test("the Admin adds and removes a recording through their own RPCs; bad input and non-Admins never reach the database", async () => {
  const answer = { ...STAFF_ANSWER, recordings: [rec(1)] };
  const h = staffHarness({ rpc: () => ({ data: answer, error: null }) });
  assert.deepEqual(await h.actions.addChineseRecordingAction({ status: "idle" }, toForm({ title: " Урок 1 ", url: "https://rec.example.invalid/1" })), { status: "added" });
  assert.deepEqual(plain(h.calls.at(-1)), ["staff_chinese_lesson_recording_add_v1", { p_title: "Урок 1", p_url: "https://rec.example.invalid/1" }]);
  assert.deepEqual(await h.actions.removeChineseRecordingAction({ status: "idle" }, toForm({ id: id(101) })), { status: "removed" });
  assert.deepEqual(plain(h.calls.at(-1)), ["staff_chinese_lesson_recording_remove_v1", { p_recording_id: id(101) }]);
  assert.deepEqual(h.refreshed, ["/marketing", "/marketing"]);
  const writes = h.calls.length;
  assert.deepEqual(await h.actions.addChineseRecordingAction({ status: "idle" }, toForm({ title: "Урок", url: "http://rec.example.invalid/1" })), { status: "invalid", field: "url" });
  assert.deepEqual(await h.actions.addChineseRecordingAction({ status: "idle" }, toForm({ title: "", url: "https://rec.example.invalid/1" })), { status: "invalid", field: "title" });
  assert.deepEqual(await h.actions.addChineseRecordingAction({ status: "idle" }, toForm({ title: "Урок", url: "https://rec.example.invalid/1", extra: "x" })), { status: "invalid" });
  assert.deepEqual(await h.actions.removeChineseRecordingAction({ status: "idle" }, toForm({ id: "not-a-uuid" })), { status: "invalid" });
  assert.equal(h.calls.length, writes);
  const other = staffHarness({ admin: false });
  assert.deepEqual(await other.actions.addChineseRecordingAction({ status: "idle" }, toForm({ title: "Урок", url: "https://rec.example.invalid/1" })), { status: "forbidden" });
  assert.deepEqual(await other.actions.removeChineseRecordingAction({ status: "idle" }, toForm({ id: id(101) })), { status: "forbidden" });
  assert.equal(other.calls.length, 0);
});
