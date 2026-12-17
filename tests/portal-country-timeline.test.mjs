import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import {
  ABSOLUTE_DATE,
  BOARD_TIMELINE_STAGE,
  COUNTRY_TIMELINES,
  DIGIT_GROUP_SPACE,
  COUNTRY_TIMELINE_FILE_KEYS,
  FORBIDDEN_PROMISES,
  INTERNAL_MARKERS,
  TIMELINE_UNDECIDED,
  isTimelineChoice,
  parseCountryTimelineFile,
  selectCountryTimeline,
  TIMELINE_BOARD_STEPS,
  TIMELINE_MUST_HAVE_LABEL,
  timelineStepProgress,
  todayForTimeline,
} from "../src/lib/portal/country-timeline.ts";
import { COUNTRY_CHOICE_VALUES, parseStudentCountryChoice } from "../src/lib/portal/country-choice.ts";
import { timelineVideoHref, timelineVideoHrefs } from "../src/lib/portal/timeline-video-routes.ts";
import { publishedTimelineVideoKeys } from "../src/lib/timeline-video-player.ts";
import { STUDY_COUNTRY_CODES, studyCountryName } from "../src/lib/study-countries.ts";
import { widenedBy401 } from "./helpers/migration-401-stage-keys.mjs";

// «Путь поступления» на «Главной» (S4, план §8; контракт
// docs/portal/country-timeline-contract.md; миграция 284).
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const raw = (key) => JSON.parse(read(`src/content/timelines/${key}.json`));
const CHOICES = [...STUDY_COUNTRY_CODES, TIMELINE_UNDECIDED];
const BEFORE = "2026-10-16";
const AFTER = "2027-11-01";
const views = () => CHOICES.flatMap((choice) => ["ru", "ky"].flatMap((locale) => [BEFORE, AFTER].map((today) => ({
  choice, locale, today, view: selectCountryTimeline(choice, { locale, today }),
}))));
/** Every string the student sees in a view. */
const viewStrings = (view) => [
  view.countryName ?? "", view.intake.label, view.intake.note ?? "", ...view.disclaimers,
  ...view.steps.flatMap((step) => [step.title, step.summary, step.timing ?? "", step.note ?? "", step.doneWhen,
    ...step.items.flatMap((item) => [item.whoLabel, item.text, item.note ?? "", item.appliesTo ?? "", item.mustHaveLabel ?? "",
      ...item.links.map((link) => link.label)])]),
].filter(Boolean);
/** Every {ru, ky} object of a file outside the source registry, with its path. */
function l10nObjects(value, path = "$") {
  if (Array.isArray(value)) return value.flatMap((v, i) => l10nObjects(v, `${path}[${i}]`));
  if (typeof value !== "object" || value === null) return [];
  if ("ru" in value || "ky" in value) return [[path, value], ...("undated" in value && value.undated ? [[`${path}.undated`, value.undated]] : [])];
  return Object.entries(value).filter(([key]) => !(path === "$" && key === "sources"))
    .flatMap(([key, v]) => l10nObjects(v, `${path}.${key}`));
}

test("the content folder holds exactly the eight files and every file passes the strict schema", () => {
  const files = readdirSync(new URL("../src/content/timelines", import.meta.url)).filter((name) => name.endsWith(".json")).sort();
  assert.deepEqual(files, [...COUNTRY_TIMELINE_FILE_KEYS].map((key) => `${key}.json`).sort());
  assert.deepEqual(COUNTRY_TIMELINE_FILE_KEYS, ["cn", "my", "ae", "tr", "it", "cz", "pl", "undecided"]);
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) {
    const file = parseCountryTimelineFile(raw(key), key);
    assert.equal(file.schemaVersion, 1, key);
    assert.ok(file.steps.length >= 5 && file.steps.length <= 8, key);
    if (key !== "undecided") assert.equal(file.name.ru, studyCountryName(file.country, "ru"), key);
  }
  // The general route: the 7 operational stages of the product, in order, without dates.
  const general = COUNTRY_TIMELINES.undecided;
  assert.deepEqual(general.steps.map((step) => step.stageKeys), [["intake"], ["profile_and_route"], ["documents"],
    ["applications"], ["decisions"], ["visa_and_predeparture"], ["arrival_and_adaptation"]]);
  assert.ok(general.steps.every((step) => step.timing === null));
  assert.equal(general.intake.model, "none");
  // Titles of the general route are the stage names of the cabinet (admission.stage.*).
  const i18n = read("src/lib/portal/i18n.ts");
  for (const step of general.steps) {
    const stage = step.stageKeys[0];
    assert.match(i18n, new RegExp(`"stage\\.${stage}": "${step.title.ru.toLowerCase()}"`), stage);
    assert.match(i18n, new RegExp(`"stage\\.${stage}": "${step.title.ky.toLowerCase()}"`), stage);
  }
  assert.deepEqual(general.steps[3].title, { ru: "Подача заявок в университеты", ky: "Университеттерге арыз тапшыруу" });
  assert.doesNotMatch(JSON.stringify(raw("undecided")), /партн|өнөктөш/iu);
});

test("the strict parser refuses drifted content", () => {
  const cn = raw("cn");
  const broken = (mutate) => { const copy = structuredClone(cn); mutate(copy); return () => parseCountryTimelineFile(copy, "cn"); };
  const video = (c) => c.steps.flatMap((step) => step.checklist).flatMap((item) => item.links ?? []).find((link) => "video" in link);
  const cases = [
    [(c) => { c.extra = 1; }, /unknown key extra/],
    [(c) => { c.steps[0].optional = "yes"; }, /steps\[0\]\.optional.*not a boolean/],
    [(c) => { c.steps[0].optional = 1; }, /not a boolean/],
    [(c) => { c.steps[0].checklist[0].mustHave = false; }, /checklist\[0\]\.mustHave.*only true/],
    [(c) => { c.steps[0].checklist[0].mustHave = "yes"; }, /mustHave.*only true/],
    [(c) => { delete c.steps[0].title.ky; }, /missing ky/],
    [(c) => { c.steps[0].summary.ru = "Сроки \u2014 ориентир"; }, /em or en dash/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Мы гарантируем зачисление."; }, /forbidden promise/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Вы точно получите визу."; }, /forbidden promise/],
    [(c) => { c.steps[0].checklist[0].text.ky = "Ийгилик 100 % болот."; }, /forbidden promise/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Напишите в отдел продаж."; }, /internal detail/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Позвоните +996 (555) 12-34-56."; }, /internal detail/],
    // Spaced digit groups in a phone number fail earlier, on the no-break space rule.
    [(c) => { c.steps[0].checklist[0].text.ru = "Позвоните +996 555 123 456."; }, /digit groups need/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Сдайте до 1 мая 2027 года."; }, /needs an undated variant/],
    [(c) => { delete c.steps[0].timing.label.undated; }, /needs an undated variant/],
    [(c) => { c.steps[0].title.undated = { ru: "x", ky: "y" }; }, /undated variant for a text without a date/],
    [(c) => { c.steps[0].timing.label.undated = { ru: "Октябрь 2026", ky: "Октябрь" }; }, /absolute date in an undated field/],
    [(c) => { c.steps[0].timing.label.undated = null; }, /cannot be hidden/],
    [(c) => { for (const item of c.steps[0].checklist) item.status = "verify"; }, /confirmed item/],
    [(c) => { c.steps[0].checklist[0].status = "draft"; }, /not one of confirmed, verify/],
    [(c) => { c.steps[0].timing.basis = "estimate"; }, /no estimated timing/],
    [(c) => { c.steps[0].stageKeys = ["visa"]; }, /not one of intake/],
    [(c) => { c.steps[1].order = 3; }, /not 2/],
    [(c) => { c.steps.splice(1, 4); }, /5 to 8 steps/],
    [(c) => { c.sources.push({ id: "UNUSED", kind: "official", title: "x", url: "https://example.org", checkedOn: "2026-10-16" }); }, /unused source UNUSED/],
    [(c) => { c.sources[0].location = "~/Downloads/guide.docx"; }, /unknown key location/],
    [(c) => { c.sources[0].title = "~/Downloads/guide.docx"; }, /internal path/],
    [(c) => { c.steps[0].checklist[0].review = ["D01"]; }, /unknown key review/],
    [(c) => { c.disclaimers.decisions.ru = "Решение о зачислении принимают вузы."; }, /required disclaimer/],
    [(c) => { delete c.disclaimers.documents; }, /missing documents/],
    [(c) => { c.steps[1].checklist.find((item) => item.links).links[0].url = "http://csca.cn"; }, /https/],
    // Ссылки только у пунктов (03.12.2026): ссылка у шага — ошибка схемы.
    [(c) => { c.steps[1].links = [{ id: "x", label: { ru: "a", ky: "b" }, url: "https://example.org" }]; }, /links/],
    // Один id ссылки на весь файл.
    [(c) => { c.steps[6].checklist.find((item) => item.links).links[0].id = "csca"; }, /link id/],
    // Видео пути (390): у ссылки ровно одно из url или video; appModule только с url; ключ по шаблону.
    [(c) => { video(c).url = "https://example.org"; }, /exactly one of url or video/],
    [(c) => { delete video(c).video; }, /exactly one of url or video/],
    [(c) => { video(c).video = "Cn_Bad"; }, /not a video key/],
    [(c) => { video(c).video = 7; }, /not a video key/],
    [(c) => { video(c).appModule = "csca"; }, /appModule: only with url/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Зарегистрируйтесь на СSCA."; }, /mixed script word/],
    [(c) => { c.name.ru = "Китай континентальный"; }, /study-countries/],
    [(c) => { c.country = "MY"; }, /not CN/],
    [(c) => { c.steps[0].checklist[0].text.ru = "Сбор 2 500\u00a0долларов."; }, /digit groups need U\+00A0 or U\+202F/],
    [(c) => { c.steps[0].checklist[0].text.ky = "Жыйым 2\u2009500\u00a0доллар."; }, /digit groups need/],
    [(c) => { c.sources[0].title = "Пошлина 3 000 крон"; }, /digit groups need/],
  ];
  for (const [mutate, message] of cases) assert.throws(broken(mutate), message, String(message));
  assert.throws(() => parseCountryTimelineFile(raw("undecided"), "cn"), /not CN|unknown key|missing/);
  assert.throws(() => parseCountryTimelineFile(cn, "xx"), /unknown file key/);
});

// Review s4-web-review-1 F1: «на счёте не меньше 2» / «500 долларов США» on 1440 px.
test("money amounts never wrap: digit groups and the currency word use a no-break space", () => {
  const cn = raw("cn");
  const withText = (ru) => { const copy = structuredClone(cn); copy.steps[0].checklist[0].text.ru = ru; return copy; };
  // Exactly U+00A0 and U+202F are accepted between digit groups (the iPhone port takes the same two).
  for (const space of ["\u00a0", "\u202f"]) {
    assert.doesNotThrow(() => parseCountryTimelineFile(withText(`Сбор 2${space}500${space}долларов.`), "cn"), JSON.stringify(space));
  }
  for (const space of [" ", "\t", "\u2009", "\u2007", "\u3000"]) {
    assert.throws(() => parseCountryTimelineFile(withText(`Сбор 2${space}500\u00a0долларов.`), "cn"), /digit groups need/u, JSON.stringify(space));
  }
  assert.doesNotThrow(() => parseCountryTimelineFile(withText("Сбор 2500 долларов, 2 фото, 1 2345."), "cn"));
  // Every string of every file: no breaking space inside a number or before a currency word.
  const currency = /\d[^\S\u00a0\u202f](?:долл|USD|юан|евро|EUR|крон|чешск\p{L}* крон|чех крон|АКШ доллар|ринггит|MYR|лир|дирхам|AED|CNY|CZK)/u;
  const strings = (value) => (typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings)
    : value && typeof value === "object" ? Object.values(value).flatMap(strings) : []);
  let amounts = 0;
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) {
    for (const text of strings(raw(key))) {
      assert.doesNotMatch(text, DIGIT_GROUP_SPACE, `${key}: ${text}`);
      assert.doesNotMatch(text, currency, `${key}: ${text}`);
      amounts += (text.match(/\d\u00a0(?:\d{3}\u00a0)?(?:долл|юан|евро|чешск|чех|АКШ|крон)/gu) ?? []).length;
    }
  }
  assert.ok(amounts >= 20, `amounts with a no-break space: ${amounts}`);
  const bank = selectCountryTimeline("CN", { locale: "ru", today: BEFORE }).steps
    .flatMap((step) => step.items).find((item) => item.id === "cn-3-08");
  assert.match(bank.text, /не меньше 2\u00a0500\u00a0долларов США/u);
  const fee = selectCountryTimeline("CN", { locale: "ky", today: BEFORE }).steps
    .flatMap((step) => step.items).find((item) => item.id === "cn-3-08");
  assert.match(fee.text, /кеминде 2\u00a0500\u00a0АКШ доллары/u);
});

// Owner decision Q8 (18.10.2026): Italy shows the official funds amount for the visa
// with the year label; the amount is the Italian MFA FAQ for 2026/27 (IT-FAQ).
test("Italy shows the official visa funds amount with its year, and the year-free sentence after validUntil", () => {
  const note = (locale, today) => selectCountryTimeline("IT", { locale, today }).steps
    .flatMap((step) => step.items).find((item) => item.id === "it-7-02").note;
  assert.match(note("ru", BEFORE), /^На 2026\/27 учебный год нужно подтвердить 10\u00a0179,85\u00a0евро \(783,06\u00a0евро в месяц на 13 месяцев\)/u);
  assert.match(note("ky", BEFORE), /^2026\/27 окуу жылы үчүн 10\u00a0179,85\u00a0евро \(13 айга айына 783,06\u00a0евро\)/u);
  for (const locale of ["ru", "ky"]) {
    const after = note(locale, AFTER);
    assert.doesNotMatch(after, /\d/u, `${locale}: no amount and no year after validUntil`);
    assert.doesNotMatch(after, ABSOLUTE_DATE, locale);
  }
  const faq = raw("it").sources.find((source) => source.id === "IT-FAQ");
  assert.equal(faq.kind, "official");
  assert.match(faq.title, /783,06\u00a0евро в месяц на 13 месяцев, итого 10\u00a0179,85\u00a0евро/u);
  assert.equal(faq.checkedOn, "2026-10-18");
});

// Owner decision Q9: Turkey, UAE and Czechia have no EVO procedure, so the curator
// is described as someone who files or helps to file, never as someone who always files.
test("the curator is named as «подаёт или помогает подать» for Turkey, UAE and Czechia", () => {
  for (const [code, id] of [["TR", "tr-4-01"], ["TR", "tr-2-04"], ["AE", "ae-3-01"], ["CZ", "cz-3-04"]]) {
    const item = selectCountryTimeline(code, { locale: "ru", today: BEFORE }).steps.flatMap((step) => step.items).find((entry) => entry.id === id);
    assert.equal(item.who, "evo", id);
    assert.match(item.text, /подаёт.*или помогает подать/u, id);
    assert.doesNotMatch(item.text, /ведёт подачу|проверит заявки/u, id);
  }
});

// Review s4-web-review-1 F3: a self-serve student (tier approved) sees the
// timelines but not the sections of сопровождение (Shell.tsx, tiers ["assisted"]).
test("no timeline sends a student to a cabinet section their tier does not have", () => {
  const shell = read("src/components/portal/Shell.tsx");
  const assistedOnly = [...shell.matchAll(/key: "(nav\.[a-z]+)", tiers: \["assisted"\] \}/gu)].map((m) => m[1]);
  // 03.11.2026: «Уведомления» вошли во «Входящие» (nav.messages); «Оплата» снова пункт меню.
  assert.deepEqual(assistedOnly.sort(), ["nav.documents", "nav.messages", "nav.payments"]);
  const i18n = read("src/lib/portal/i18n.ts");
  const labels = assistedOnly.flatMap((key) => [...i18n.matchAll(new RegExp(`"${key.replace(".", "\\.")}": "([^"]+)"`, "gu"))].map((m) => m[1]));
  assert.deepEqual(labels.sort(), ["Входящие", "Документтер", "Документы", "Келген каттар", "Оплата", "Төлөм"].sort());
  for (const { choice, locale, today, view } of views()) {
    for (const text of viewStrings(view)) {
      for (const label of labels) assert.ok(!text.includes(`«${label}`), `${choice} ${locale} ${today}: ${text}`);
    }
  }
  const general = selectCountryTimeline(TIMELINE_UNDECIDED, { locale: "ru", today: BEFORE });
  assert.equal(general.steps[2].items.find((item) => item.id === "undecided-3-03").text,
    "Передавайте готовые документы по одному, не дожидаясь полного пакета: так ошибки найдутся раньше.");
});

test("every text is in RU and KY and the Kyrgyz is not a copy of the Russian", () => {
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) {
    const file = raw(key);
    assert.equal(file.kyStatus, "needs_native_proofreading", `${key}: KY is marked for native proofreading`);
    for (const [path, value] of l10nObjects(file)) {
      assert.deepEqual(Object.keys(value).filter((k) => k !== "undated").sort(), ["ky", "ru"], `${key} ${path}`);
      assert.ok(value.ru.trim() && value.ky.trim(), `${key} ${path}`);
      if (value.ru.length > 30) assert.notEqual(value.ru, value.ky, `${key} ${path}: KY equals RU`);
    }
  }
  // The same structure in both languages: a view has the same steps and items.
  for (const choice of CHOICES) {
    const ru = selectCountryTimeline(choice, { locale: "ru", today: BEFORE });
    const ky = selectCountryTimeline(choice, { locale: "ky", today: BEFORE });
    assert.deepEqual(ky.steps.map((s) => [s.id, s.items.map((i) => i.id)]), ru.steps.map((s) => [s.id, s.items.map((i) => i.id)]), choice);
  }
});

test("the three disclaimers are in every file and in every timeline shown", () => {
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) {
    const { disclaimers } = COUNTRY_TIMELINES[key];
    assert.match(disclaimers.timing.ru, /^Сроки ориентировочные/, key);
    assert.match(disclaimers.documents.ru, /^Окончательный список документов зависит от (вуза|университета)/, key);
    assert.match(disclaimers.decisions.ru, /^Решение о зачислении.*EVO их не гарантирует\.$/, key);
    assert.match(disclaimers.timing.ky, /^Мөөнөттөр болжолдуу/, key);
    assert.match(disclaimers.documents.ky, /^Документтердин акыркы тизмеси/, key);
    assert.match(disclaimers.decisions.ky, /EVO буларга кепилдик бербейт\.$/, key);
  }
  for (const { choice, locale, today, view } of views()) {
    assert.equal(view.disclaimers.length, 3, `${choice} ${locale} ${today}`);
    assert.match(view.disclaimers[0], locale === "ru" ? /^Сроки ориентировочные/ : /^Мөөнөттөр болжолдуу/);
    assert.match(view.disclaimers[2], locale === "ru" ? /EVO их не гарантирует\.$/ : /EVO буларга кепилдик бербейт\.$/);
  }
});

test("no promise, internal detail, dash or CSCA session date reaches a student", () => {
  for (const { choice, locale, today, view } of views()) {
    const label = `${choice} ${locale} ${today}`;
    for (const text of viewStrings(view)) {
      const outsideNegation = text.replace(/EVO их не гарантирует\.$|EVO буларга кепилдик бербейт\.$/u, "");
      for (const pattern of FORBIDDEN_PROMISES) assert.doesNotMatch(outsideNegation, pattern, `${label}: ${text}`);
      for (const pattern of INTERNAL_MARKERS) assert.doesNotMatch(text, pattern, `${label}: ${text}`);
      assert.doesNotMatch(text, /[\u2012-\u2015\u2212]/u, `${label}: ${text}`);
      assert.doesNotMatch(text, /~\/|Downloads|EVO_Знания|\.docx/u, `${label}: ${text}`);
    }
  }
  // The CSCA step of China: no session dates (they live in the CSCA module).
  const exams = selectCountryTimeline("CN", { locale: "ru", today: BEFORE }).steps.find((step) => step.id === "cn-2-exams");
  for (const text of [exams.title, exams.summary, ...exams.items.flatMap((item) => [item.text, item.note ?? ""])]) {
    assert.doesNotMatch(text, /\d{1,2}(\s+и\s+\d{1,2})?\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)/u, text);
  }
  // Nothing internal in the files either: they ship whole in the iPhone bundle.
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) {
    const text = read(`src/content/timelines/${key}.json`);
    // Official addresses may end in .docx or .pdf; internal paths never appear.
    assert.doesNotMatch(text, /"location"|"review"|~\/|Downloads|EVO_Знания|ОЗО|отдел[а-я]* продаж/u, key);
    for (const source of COUNTRY_TIMELINES[key].sources) {
      if (source.kind === "owner_guide" || source.kind === "evo_internal") assert.equal(source.url, undefined, `${key} ${source.id}`);
    }
  }
});

test("a must-have item shows «Обязательно» in the page language, other items no label (owner, 03.12.2026)", () => {
  const flagged = new Set(raw("cn").steps.flatMap((step) => step.checklist.filter((item) => item.mustHave === true).map((item) => item.id)));
  assert.ok(flagged.size > 0, "cn.json marks its must-have items");
  for (const locale of ["ru", "ky"]) {
    const items = selectCountryTimeline("CN", { locale, today: BEFORE }).steps.flatMap((step) => step.items);
    const labelled = items.filter((item) => item.mustHaveLabel !== null);
    assert.deepEqual(new Set(labelled.map((item) => item.id)), new Set(items.filter((item) => flagged.has(item.id)).map((item) => item.id)));
    for (const item of labelled) assert.equal(item.mustHaveLabel, TIMELINE_MUST_HAVE_LABEL[locale]);
  }
  for (const { view, locale } of views()) {
    for (const item of view.steps.flatMap((step) => step.items)) assert.ok(item.mustHaveLabel === null || item.mustHaveLabel === TIMELINE_MUST_HAVE_LABEL[locale]);
  }
});

test("verify items are never shown", () => {
  const verify = COUNTRY_TIMELINE_FILE_KEYS.flatMap((key) => COUNTRY_TIMELINES[key].steps
    .flatMap((step) => step.checklist.filter((item) => item.status === "verify").map((item) => item.id)));
  assert.ok(verify.includes("my-6-01"), "the Malaysia airport rule waits for a check (discrepancies D11)");
  for (const { view } of views()) {
    for (const step of view.steps) for (const item of step.items) assert.ok(!verify.includes(item.id), item.id);
  }
  const my = selectCountryTimeline("MY", { locale: "ru", today: BEFORE });
  assert.deepEqual(my.steps.find((step) => step.id === "my-6-arrival").items.map((item) => item.id), ["my-6-02", "my-6-03"]);
});

test("only an approved country is shown as its own timeline; the others show the general route with their name", () => {
  // 18.10.2026: the owner approved Italy, Turkey, UAE and Czechia (decisions Q10), so all six countries show their own path.
  assert.deepEqual(COUNTRY_TIMELINE_FILE_KEYS.filter((key) => COUNTRY_TIMELINES[key].status === "approved"),
    ["cn", "my", "ae", "tr", "it", "cz", "pl", "undecided"]);
  for (const code of STUDY_COUNTRY_CODES) {
    for (const locale of ["ru", "ky"]) {
      const view = selectCountryTimeline(code, { locale, today: BEFORE });
      // Страна списка без файла пути (Польша, 04.12.2026: текст ждёт владельца) показывает общий маршрут со своим названием.
      const approved = COUNTRY_TIMELINES[code.toLowerCase()]?.status === "approved";
      assert.equal(view.kind, approved ? "country" : "general", code);
      assert.equal(view.file, approved ? code.toLowerCase() : "undecided", code);
      assert.equal(view.countryCode, code);
      assert.equal(view.countryName, studyCountryName(code, locale));
      if (!approved) {
        assert.deepEqual(view, { ...selectCountryTimeline(TIMELINE_UNDECIDED, { locale, today: BEFORE }),
          choice: code, countryCode: code, countryName: studyCountryName(code, locale) }, code);
      }
    }
  }
  for (const [code, steps] of [["AE", 6], ["TR", 6], ["IT", 8], ["CZ", 7], ["PL", 6]]) {
    for (const locale of ["ru", "ky"]) {
      const view = selectCountryTimeline(code, { locale, today: BEFORE });
      assert.equal(view.kind, "country", `${code} ${locale}`);
      assert.equal(view.file, code.toLowerCase(), `${code} ${locale}`);
      assert.equal(view.steps.length, steps, `${code} ${locale}`);
      assert.ok(view.steps.every((step) => step.timing !== null), `${code} ${locale}: a country path has dates`);
    }
  }
  const undecided = selectCountryTimeline(TIMELINE_UNDECIDED, { locale: "ru", today: BEFORE });
  assert.equal(undecided.kind, "general");
  assert.equal(undecided.countryName, null);
  assert.equal(undecided.steps.length, 7);
  assert.ok(undecided.steps.every((step) => step.timing === null));
  // Unknown and form-only values are not a choice.
  for (const value of ["GB", "undecided", "cn", "", null, undefined, 1]) {
    assert.equal(isTimelineChoice(value), false, String(value));
    assert.equal(selectCountryTimeline(value, { today: BEFORE }), null, String(value));
  }
  assert.throws(() => selectCountryTimeline("CN", { today: "16.10.2026" }), /YYYY-MM-DD/);
});

test("after validUntil no absolute date is shown and the relative wording stays", () => {
  for (const key of COUNTRY_TIMELINE_FILE_KEYS) assert.equal(COUNTRY_TIMELINES[key].validUntil, "2027-10-31", key);
  const before = selectCountryTimeline("CN", { locale: "ru", today: "2027-10-31" });
  assert.equal(before.datesHidden, false);
  assert.equal(before.intake.label, "Набор на сентябрь 2027 года");
  assert.equal(before.steps[0].timing, "Октябрь и ноябрь 2026");
  const after = selectCountryTimeline("CN", { locale: "ru", today: "2027-11-01" });
  assert.equal(after.datesHidden, true);
  assert.equal(after.intake.label, "Набор на сентябрь");
  assert.equal(after.steps[0].timing, "Октябрь и ноябрь, примерно за 11 месяцев до начала учёбы");
  assert.deepEqual(after.steps.map((s) => s.items.map((i) => i.id)), before.steps.map((s) => s.items.map((i) => i.id)));
  for (const { choice, locale, today, view } of views()) {
    if (today !== AFTER) continue;
    for (const text of viewStrings(view)) assert.doesNotMatch(text, ABSOLUTE_DATE, `${choice} ${locale}: ${text}`);
  }
  assert.equal(todayForTimeline(new Date("2026-10-15T19:30:00Z")), "2026-10-16", "the student's day is Bishkek time");
});

test("the CSCA step links to the in-app module when it exists, otherwise to csca.cn", () => {
  const link = (modules) => selectCountryTimeline("CN", { locale: "ru", today: BEFORE, modules })
    .steps.find((step) => step.id === "cn-2-exams").items.find((item) => item.id === "cn-2-03").links;
  assert.deepEqual(link(undefined), [{ id: "csca", label: "CSCA: даты сессий и регистрация", href: "https://csca.cn", external: true }]);
  assert.deepEqual(link({ csca: "/portal/csca" }), [{ id: "csca", label: "CSCA: даты сессий и регистрация", href: "/portal/csca", external: false }]);
});

test("links sit on their own item, never at the bottom of a step (owner, 03.12.2026)", () => {
  for (const { view } of views()) {
    for (const step of view.steps) assert.equal("links" in step, false, step.id);
  }
  const cn = selectCountryTimeline("CN", { locale: "ru", today: BEFORE });
  const owner = (id) => cn.steps.flatMap((step) => step.items).filter((item) => item.links.some((link) => link.id === id)).map((item) => item.id);
  assert.deepEqual(owner("csca"), ["cn-2-03"]);
  assert.deepEqual(owner("insurance"), ["cn-7-04"]);
  const insurance = cn.steps.flatMap((step) => step.items).find((item) => item.id === "cn-7-04");
  assert.match(insurance.text, /lxbx\.net/u);
  assert.deepEqual(insurance.links, [{ id: "insurance", label: "Оплата медицинской страховки: lxbx.net", href: "https://www.lxbx.net/home", external: true }]);
});

test("a video link shows only when its key is published, through the one href builder (owner, 03.12.2026)", () => {
  const items = (options) => selectCountryTimeline("CN", { today: BEFORE, ...options }).steps.flatMap((step) => step.items);
  const videoLinks = (options) => items(options).flatMap((item) => item.links.filter((link) => link.id.endsWith("-video")).map((link) => [item.id, link]));
  // Без карты и с пустой картой видео-ссылок нет: мёртвой кнопки нет, а ссылка lxbx.net у пункта остаётся.
  assert.deepEqual(videoLinks({}), []);
  assert.deepEqual(videoLinks({ videos: {} }), []);
  assert.deepEqual(items({}).find((item) => item.id === "cn-7-04").links.map((link) => link.id), ["insurance"]);
  // Опубликован один ключ: видна только его ссылка. Веб - внутренний адрес той же вкладки.
  assert.deepEqual(videoLinks({ locale: "ky", videos: timelineVideoHrefs(["cn-insurance-buy"], "ky") }), [
    ["cn-7-04", { id: "insurance-video", label: "Видео: камсыздандырууну кантип төлөө керек", href: "/videos/cn-insurance-buy?lang=ky&from=portal", external: false }],
  ]);
  // Приложение: адрес сайта, внешний (браузер).
  assert.deepEqual(videoLinks({ videos: timelineVideoHrefs(["cn-insurance-buy", "cn-insurance-treatment"], "ru", "https://portal.example.test/") }), [
    ["cn-7-04", { id: "insurance-video", label: "Видео: как оплатить страховку", href: "https://portal.example.test/videos/cn-insurance-buy?lang=ru", external: true }],
    ["cn-8-06", { id: "treatment-video", label: "Видео: как лечиться по страховке", href: "https://portal.example.test/videos/cn-insurance-treatment?lang=ru", external: true }],
  ]);
  // Alipay и eSIM (07.12.2026, владелец): каждый у своего пункта, только когда опубликован, и не трогает прочие ссылки пункта.
  assert.deepEqual(videoLinks({ videos: timelineVideoHrefs(["cn-alipay"], "ru") }), [
    ["cn-7-05", { id: "alipay-video", label: "Видео: как настроить Alipay", href: "/videos/cn-alipay?lang=ru&from=portal", external: false }],
  ]);
  assert.deepEqual(videoLinks({ locale: "ky", videos: timelineVideoHrefs(["cn-esim", "cn-alipay"], "ky", "https://portal.example.test") }), [
    ["cn-7-05", { id: "alipay-video", label: "Видео: Alipayди кантип жөндөө керек", href: "https://portal.example.test/videos/cn-alipay?lang=ky", external: true }],
    ["cn-8-05", { id: "esim-video", label: "Видео: Кытай үчүн eSIM", href: "https://portal.example.test/videos/cn-esim?lang=ky", external: true }],
  ]);
  for (const id of ["cn-7-05", "cn-8-05"]) assert.deepEqual(items({}).find((item) => item.id === id).links, [], `${id} has no dead button before upload`);
  // Ключ из прототипа объекта ссылкой не становится.
  assert.deepEqual(videoLinks({ videos: Object.create({ "cn-insurance-buy": "/x" }) }), []);
  // Построитель: ключ не по шаблону и не http(s)-origin - null; язык только ru|ky.
  assert.equal(timelineVideoHref("Bad_Key", "ru"), null);
  assert.equal(timelineVideoHref("cn-insurance-buy", "en"), "/videos/cn-insurance-buy?lang=ru&from=portal");
  assert.equal(timelineVideoHref("cn-insurance-buy", "ru", "javascript:alert(1)"), null);
  assert.equal(timelineVideoHref("cn-insurance-buy", "ru", "https://portal.example.test/path"), null);
  assert.deepEqual(timelineVideoHrefs(["ok-key", "Bad"], "ru"), { "ok-key": "/videos/ok-key?lang=ru&from=portal" });
});

test("only well-formed, unique published rows give a video link key", () => {
  const row = (patch = {}) => ({ video_key: "cn-insurance-buy", title_ru: "Как оплатить", title_ky: "Кантип төлөө", source_kind: "youtube",
    object_path: null, external_url: null, youtube_id: "dQw4w9WgXcQ", ...patch });
  assert.deepEqual(publishedTimelineVideoKeys([row(), row({ video_key: "cn-insurance-treatment" })]), ["cn-insurance-buy", "cn-insurance-treatment"]);
  assert.deepEqual(publishedTimelineVideoKeys([row(), row()]), []);
  assert.deepEqual(publishedTimelineVideoKeys([row({ youtube_id: "short" }), row({ video_key: "cn-insurance-treatment" })]), ["cn-insurance-treatment"]);
  assert.deepEqual(publishedTimelineVideoKeys(null), []);
  assert.deepEqual(publishedTimelineVideoKeys({ video_key: "cn-insurance-buy" }), []);
});

test("the country choice answer parses strictly; the SQL list is the same product list", () => {
  assert.deepEqual(COUNTRY_CHOICE_VALUES, ["CN", "MY", "AE", "TR", "IT", "CZ", "PL", "AT", "DE", "UNDECIDED"]);
  const saved = { country: "UNDECIDED", source: "saved", savedAt: "2026-10-16T10:00:00.123456+00:00" };
  assert.deepEqual(parseStudentCountryChoice(saved), saved);
  assert.deepEqual(parseStudentCountryChoice({ country: "CN", source: "application", savedAt: null }), { country: "CN", source: "application", savedAt: null });
  assert.deepEqual(parseStudentCountryChoice({ country: "MY", source: "case", savedAt: null }), { country: "MY", source: "case", savedAt: null });
  assert.deepEqual(parseStudentCountryChoice({ country: null, source: "none", savedAt: null }), { country: null, source: "none", savedAt: null });
  for (const bad of [null, [], {}, { ...saved, extra: 1 }, { ...saved, country: "GB" }, { ...saved, country: "undecided" },
    { ...saved, savedAt: null }, { ...saved, savedAt: "yesterday" }, { country: "UNDECIDED", source: "application", savedAt: null },
    { country: "CN", source: "case", savedAt: saved.savedAt }, { country: "CN", source: "none", savedAt: null },
    { country: null, source: "saved", savedAt: saved.savedAt }, { country: "CN", source: "staff", savedAt: null }]) {
    assert.equal(parseStudentCountryChoice(bad), null, JSON.stringify(bad));
  }
  const sql = read("supabase/migrations/284_platform_student_country_choice.sql");
  assert.match(sql, /country = 'UNDECIDED' OR country = ANY \(platform_private\.study_country_codes\(\)\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION platform\.student_country_choice_v1\(\), platform\.set_student_country_choice_v1\(TEXT, UUID\)\nTO authenticated;/);
  // Free text of a case: every name of study-countries.json (RU, KY, site value) is recognised.
  const countries = JSON.parse(read("src/lib/study-countries.json")).countries;
  const mapping = sql.match(/FUNCTION platform_private\.study_country_from_text[\s\S]*?\$\$;/)[0];
  // 399 (Польша) and 452 (Австрия, Германия) add their spellings to that function by a checked fragment.
  const mapping399 = read("supabase/migrations/399_platform_poland_country.sql")
    + read("supabase/migrations/452_platform_austria_germany_countries.sql");
  for (const row of countries) {
    for (const name of [row.ru, row.ky, row.website]) {
      assert.match(mapping + mapping399, new RegExp(`WHEN '${name.toLowerCase().replace("ё", "е")}' THEN '${row.code}'`), `${row.code} ${name}`);
    }
  }
});

test("progress by the case stage: done before the current step, the first step of the stage is current (owner, 08.11.2026)", () => {
  const steps = (code) => selectCountryTimeline(code, { locale: "ru", today: "2026-10-16" }).steps;
  const states = (code, stage) => {
    const progress = timelineStepProgress(steps(code), stage);
    return progress === null ? null : steps(code).map((step) => progress[step.id]);
  };
  // Малайзия: шаги 4 и 5 одного этапа визы, сейчас первый из них; 6 и 7 — приезд.
  assert.deepEqual(states("MY", "visa_and_predeparture"), ["done", "done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(states("MY", "arrival_and_adaptation"), ["done", "done", "done", "done", "done", "current", "upcoming"]);
  assert.deepEqual(states("MY", "intake"), ["current", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
  // Китай: три шага «документов», сейчас первый; этап между шагами — следующий шаг.
  assert.deepEqual(states("CN", "documents"), ["done", "current", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(states("CN", "decisions"), ["done", "done", "done", "done", "done", "current", "upcoming", "upcoming"]);
  assert.deepEqual(states("CN", "profile_and_route"), ["current", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming", "upcoming"]);
  // Общий маршрут: по шагу на этап.
  assert.deepEqual(states(TIMELINE_UNDECIDED, "applications"), ["done", "done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  // Без дела, дело до сценария или неизвестный этап — без прогресса.
  for (const stage of [null, undefined, "", "admissions_handoff", "Documents", 3]) assert.equal(states("MY", stage), null, String(stage));
  assert.equal(timelineStepProgress([], "documents"), null);
});

test("the board column picks the step among steps of one stage (user, 09.11.2026)", () => {
  const steps = (code) => selectCountryTimeline(code, { locale: "ru", today: "2026-10-16" }).steps;
  const current = (code, stage, board) => {
    const progress = timelineStepProgress(steps(code), stage, board);
    return steps(code).findIndex((step) => progress[step.id] === "current") + 1;
  };
  // Малайзия: «Виза» (4) — подтверждено и виза; «Билет, SEV, MDAC и жильё» (5) — подготовка к выезду.
  assert.equal(current("MY", "visa_and_predeparture", "confirmed"), 4);
  assert.equal(current("MY", "visa_and_predeparture", "visa"), 4);
  assert.equal(current("MY", "visa_and_predeparture", "predeparture"), 5);
  const my5 = timelineStepProgress(steps("MY"), "visa_and_predeparture", "predeparture");
  assert.deepEqual(steps("MY").map((step) => my5[step.id]), ["done", "done", "done", "done", "current", "upcoming", "upcoming"]);
  // Италия: DSU (5) после подтверждения; «Студенческая виза D» (7) — виза и выезд, признание (6) пройдено.
  assert.equal(current("IT", "visa_and_predeparture", "confirmed"), 5);
  assert.equal(current("IT", "visa_and_predeparture", "visa"), 7);
  assert.equal(current("IT", "visa_and_predeparture", "predeparture"), 7);
  // Доска Италии (05.12.2026): «Стипендия» — DSU (5), «DDV» — признание образования (6).
  assert.equal(current("IT", "visa_and_predeparture", "scholarship"), 5);
  assert.equal(current("IT", "visa_and_predeparture", "ddv"), 6);
  // Колонка не закреплена за шагом, не из этого этапа или неизвестна — первый шаг этапа, как раньше.
  assert.equal(current("CN", "documents", "documents"), 2);
  assert.equal(current("MY", "documents", "documents"), 2);
  assert.equal(current("MY", "arrival_and_adaptation", "predeparture"), 6);
  for (const board of [null, undefined, "", "Visa", 3]) assert.equal(current("MY", "visa_and_predeparture", board), 4, String(board));
  // Этап дела дальше колонки (этап не из доски) — колонка не уточняет.
  assert.equal(current("MY", "arrival_and_adaptation", "visa"), 6);
});

test("board column → cabinet stage is the same rule in TypeScript and in migration 386 (one place in the database)", () => {
  const sql = widenedBy401(read("supabase/migrations/386_platform_case_stage_from_board.sql"));
  const fn = sql.slice(sql.indexOf("CREATE FUNCTION platform_private.case_portal_stage"), sql.indexOf("COMMENT ON FUNCTION platform_private.case_portal_stage"));
  const path = ["intake", "profile_and_route", "documents", "applications", "decisions", "visa_and_predeparture", "arrival_and_adaptation"];
  // Путь, на котором этап выводится из доски, — тот же список, что этапы пути кабинета.
  assert.match(fn, new RegExp(`WHEN p_operational_stage IN \\(${path.map((key) => `'${key}'`).join(",\\s*")}\\)`, "u"));
  // Каждая колонка доски — ровно одна строка WHEN в базе, и она совпадает с TS-копией; лишних колонок в базе нет.
  const pairs = Object.fromEntries([...fn.matchAll(/WHEN '([a-z_]+)' THEN '([a-z_]+)'/gu)].map(([, board, stage]) => [board, stage]));
  assert.deepEqual(pairs, { ...BOARD_TIMELINE_STAGE });
  assert.equal([...fn.matchAll(/WHEN '([a-z_]+)' THEN/gu)].length, Object.keys(BOARD_TIMELINE_STAGE).length);
  for (const stage of Object.values(BOARD_TIMELINE_STAGE)) assert.ok(path.includes(stage), stage);
  for (const steps of Object.values(TIMELINE_BOARD_STEPS)) for (const board of steps) assert.ok(board in BOARD_TIMELINE_STAGE);
  // Что обзор, список дел, профиль кабинета и досье читают эту функцию, проверяет поведением набор
  // supabase/tests/platform_case_stage_from_board.sql на настоящей цепочке миграций.
  // Чтение колонки доски (357) — только у вошедших, с теми же проверками кабинета, что у обзора.
  const sql357 = read("supabase/migrations/357_platform_portal_stage_follows_board.sql");
  assert.match(sql357, /GRANT EXECUTE ON FUNCTION platform\.student_portal_board_stage_v1\(\) TO authenticated;/u);
  assert.match(sql357, /REVOKE ALL ON FUNCTION platform\.student_portal_board_stage_v1\(\) FROM PUBLIC, anon/u);
  assert.match(sql357, /student_case\.portal_activated_at IS NOT NULL[\s\S]*platform_can_read_student_portal_case/u);
});

test("an optional step stays out of progress: never current, never done (owner, 09.11.2026)", () => {
  const steps = (code, locale = "ru") => selectCountryTimeline(code, { locale, today: "2026-10-16" }).steps;
  const states = (stage, board) => {
    const progress = timelineStepProgress(steps("TR"), stage, board);
    return steps("TR").map((step) => progress[step.id]);
  };
  const tr = steps("TR");
  assert.equal(tr[1].id, "tr-2-scholarship");
  assert.deepEqual(tr.map((step) => step.optional), [false, true, false, false, false, false]);
  assert.equal(tr[1].title, "Стипендия Türkiye Bursları");
  assert.equal(tr[1].timing, "Заявка с 10 января по 20 февраля, результаты в начале августа");
  // Документы: сейчас tr-3, профиль пройден, стипендия вне прогресса.
  assert.deepEqual(states("documents"), ["done", "optional", "current", "upcoming", "upcoming", "upcoming"]);
  assert.deepEqual(states("applications"), ["done", "optional", "done", "current", "upcoming", "upcoming"]);
  assert.deepEqual(states("decisions"), ["done", "optional", "done", "current", "upcoming", "upcoming"]);
  assert.deepEqual(states("profile_and_route"), ["current", "optional", "upcoming", "upcoming", "upcoming", "upcoming"]);
  // Колонка доски не может закрепить необязательный шаг: ни одна из колонок не ведёт на tr-2.
  for (const board of ["documents", "applications", "confirmed", "visa"]) {
    const progress = timelineStepProgress(tr, board === "documents" ? "documents" : board === "applications" ? "applications" : "decisions", board);
    assert.notEqual(progress["tr-2-scholarship"], "current", board);
    assert.equal(progress["tr-2-scholarship"], "optional", board);
  }
  // Другие страны без изменений: нет шагов «optional».
  for (const code of ["CN", "MY", "AE", "IT", "CZ", TIMELINE_UNDECIDED]) {
    assert.ok(steps(code).every((step) => step.optional === false), code);
    const progress = timelineStepProgress(steps(code), "documents");
    assert.ok(!Object.values(progress).includes("optional"), code);
  }
  // Парсер: true принимается, false тоже, другой тип отвергается.
  const trRaw = raw("tr");
  const withOptional = (value) => { const copy = structuredClone(trRaw); copy.steps[0].optional = value; return copy; };
  assert.equal(parseCountryTimelineFile(withOptional(true), "tr").steps[0].optional, true);
  assert.equal(parseCountryTimelineFile(withOptional(false), "tr").steps[0].optional, undefined);
  assert.throws(() => parseCountryTimelineFile(withOptional("true"), "tr"), /optional.*not a boolean/);
  // Всё необязательное: прогресса по обязательным нет, все шаги нейтральны.
  const only = [{ id: "x", stageKeys: ["documents"], optional: true }];
  assert.deepEqual(timelineStepProgress(only, "documents"), { x: "optional" });
});
