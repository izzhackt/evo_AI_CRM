// «Портал студента» в карточке лида и «Настройки → Портал студента» (срез 3 ряда, решения владельца 03.12.2026 и 04.12.2026,
// docs/PLAN_CHANGES.md): у лида один блок и то же слово «портал» (до 04.12.2026 «кабинет»), что у карточки дела, вместо «Доступа к порталу» и «Доступа к
// платформе»; письма-приглашения и «Подготовить кабинет» ушли. Состояние считает чистая `leadCabinetView` из прочитанного
// (регистрация студента по личной ссылке, дело лида, просмотр роли); страницы — настоящая сборка Lead 360 («Новый вид»), прежнего
// обзора лида и клиентского компонента «Настроек» на синтетических данных (tests/e2e/card-next-static-render.cjs --json, сценарии
// `leadcab-*`, `leadcab-old-*`, `settings-student-accounts`). Имена, ссылки и даты выдуманы, записей EVO здесь нет. Чтения, права
// и серверные действия страницы проверяют прежние наборы и база (341, 343, 363, 374); размеры, переполнение и доступность
// страниц — тот же harness с `--screenshots`.
//
// Тесты на поведение, а не на текст (CLAUDE.md, «Инженерные правила», правило 4, 04.12.2026): здесь проверяется, КАКОЕ слово словаря
// `cabinetWords` показано в каком состоянии, какое действие и какая ссылка ему положены, а не сами русские слова; смена слова в
// словаре эти тесты не ломает. Подписи кнопок, которые лежат внутри компонентов, а не в словаре, по тексту не проверяются: форму и
// кнопку узнают по устройству (скрытое поле, радиокнопки, ровно одна кнопка отправки). Русские слова остались только там, где они —
// предмет проверки: запрещённые слова (правило 8), фразы удалённого интерфейса и выдуманная причина отказа из harness.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { LEAD_CABINET_ID, leadCabinetView } from "../src/components/staff/profile/lead-cabinet-view.ts";
import { cabinetWords } from "../src/lib/v3/cabinet-wording.ts";

const LEAD = "dddddddd-3333-4333-8333-000000000001";
const CASE_A = "cccccccc-2222-4222-8222-000000000001";
const CASE_B = "cccccccc-2222-4222-8222-000000000002";
// Регистрация синтетического лида в harness (`registration()` в tests/e2e/card-next-static-render.cjs).
const APPLICATION = "11111111-5555-4555-8555-000000000003";
// Причина отказа в сценарии `leadcab-rejected`: выдуманные данные harness, а не слова интерфейса.
const HARNESS_REASON = "Нет паспорта и аттестата. Пришлите сканы и подайте регистрацию ещё раз.";
// Причина в проверках функции: выдуманный текст, который слов словаря не повторяет.
const REASON = "reason sample";

// --- слова: берём из словаря, второй раз их не пишем ----------------------------------------------------------------------

const leadWords = cabinetWords.lead;
/** Слово состояния (чип и свёрнутая строка группы) по коду состояния `leadCabinetView`. */
const WORD = {
  none: cabinetWords.state.none,
  pending: cabinetWords.state.pending,
  rejected: leadWords.rejected,
  approved: leadWords.approved,
  inCase: leadWords.inCase,
  closed: leadWords.closed,
};
const NONE_LINE = leadWords.lines.none;
const NONE_READ_ONLY = leadWords.lines.noneReadOnly;
const PENDING_LINE = cabinetWords.lines.pending;
const PENDING_READ_ONLY = leadWords.lines.pendingReadOnly;
const APPROVED_LINE = leadWords.lines.approved;
const IN_CASE_LINE = leadWords.lines.inCase;
const CLOSED_LINE = leadWords.lines.closed;
const OPEN_CASE = leadWords.openCase;

const registration = (status, fields = {}) => ({ status, decisionReason: null, studentCaseId: null, ...fields });
const caseOf = (state, studentCaseId = CASE_B) => ({ studentCaseId, state });
const view = (input = {}) => leadCabinetView({ application: null, leadCase: null, readOnly: false, leadId: LEAD, ...input });

test("dictionary: every word and line the lead block says exists as text, the six state words differ, a preview promises no action", () => {
  // Остальные проверки строят ожидание из словаря: пустое или пропавшее слово сошлось бы само с собой (`undefined` с `undefined`).
  const texts = { ...WORD, NONE_LINE, NONE_READ_ONLY, PENDING_LINE, PENDING_READ_ONLY, APPROVED_LINE, IN_CASE_LINE, CLOSED_LINE, OPEN_CASE,
    title: cabinetWords.title, decisionLabel: cabinetWords.decision.label,
    firstName: cabinetWords.open.firstName, lastName: cabinetWords.open.lastName, email: cabinetWords.open.email };
  for (const [name, value] of Object.entries(texts)) assert.ok(typeof value === "string" && value.trim() !== "", `${name} is a non-empty text`);
  assert.equal(new Set(Object.values(WORD)).size, 6, "six states, six different words: the closed row of the group tells them apart");
  assert.notEqual(NONE_LINE, NONE_READ_ONLY, "a preview does not promise the link");
  assert.notEqual(PENDING_LINE, PENDING_READ_ONLY, "a preview does not promise the decision");
  assert.ok(leadWords.lines.reason(REASON).includes(REASON), "the line of a rejection carries the reason itself");
});

// --- состояние: слово, тон, что предложить, куда вести и какие строки --------------------------------------------------

test("the six states: the word, the tone, the one thing offered, the case it leads to and the lines", () => {
  const states = [
    ["no registration, no case", {},
      { state: "none", word: WORD.none, tone: "neutral", action: "link", caseId: null, lines: [NONE_LINE] }],
    ["the registration waits", { application: registration("pending") },
      { state: "pending", word: WORD.pending, tone: "warn", action: "decide", caseId: null, lines: [PENDING_LINE] }],
    ["the registration was rejected", { application: registration("rejected", { decisionReason: REASON }) },
      { state: "rejected", word: WORD.rejected, tone: "neutral", action: null, caseId: null, lines: [leadWords.lines.reason(REASON)] }],
    ["the registration was approved", { application: registration("approved", { studentCaseId: CASE_A }) },
      { state: "approved", word: WORD.approved, tone: "ok", action: null, caseId: CASE_A, lines: [APPROVED_LINE] }],
    ["a case without a registration", { leadCase: caseOf("active", CASE_A) },
      { state: "inCase", word: WORD.inCase, tone: "neutral", action: null, caseId: CASE_A, lines: [IN_CASE_LINE] }],
    ["a case that waits for the sale is still a case", { leadCase: caseOf("pending", CASE_A) },
      { state: "inCase", word: WORD.inCase, tone: "neutral", action: null, caseId: CASE_A, lines: [IN_CASE_LINE] }],
    ["a closed case without a registration", { leadCase: caseOf("closed", CASE_A) },
      { state: "closed", word: WORD.closed, tone: "neutral", action: null, caseId: CASE_A, lines: [CLOSED_LINE] }],
  ];
  for (const [name, input, expected] of states) assert.deepEqual({ ...view(input) }, expected, name);
  assert.deepEqual(new Set(states.map(([, , expected]) => expected.state)), new Set(["none", "pending", "rejected", "approved", "inCase", "closed"]),
    "all six states are covered");
  assert.equal(LEAD_CABINET_ID, "lead-cabinet", "the anchor of the group in the lead data and of the card of the older overview");
});

test("what wins when facts disagree: a waiting registration beats the case, a decided one beats it too, the case alone is the fallback", () => {
  for (const state of ["pending", "active", "closed"]) {
    const leadCase = caseOf(state);
    const waiting = view({ application: registration("pending"), leadCase });
    assert.equal(waiting.state, "pending", `${state}: the registration is what needs a decision`);
    assert.equal(waiting.action, "decide", state);
    assert.equal(waiting.caseId, null, `${state}: nothing to open before the registration is decided`);
    assert.deepEqual(waiting.lines, [PENDING_LINE], state);
    const rejected = view({ application: registration("rejected", { decisionReason: REASON }), leadCase });
    assert.equal(rejected.state, "rejected", state);
    assert.equal(rejected.caseId, null, state);
    assert.equal(rejected.action, null, state);
    assert.equal(view({ application: registration("approved", { studentCaseId: CASE_A }), leadCase }).state, "approved", state);
  }
  // Одобренная регистрация ведёт в дело из самой регистрации; дело лида — запасной ответ, когда регистрация дела не назвала.
  assert.equal(view({ application: registration("approved", { studentCaseId: CASE_A }), leadCase: caseOf("active", CASE_B) }).caseId, CASE_A);
  assert.equal(view({ application: registration("approved"), leadCase: caseOf("active", CASE_B) }).caseId, CASE_B);
  assert.equal(view({ application: registration("approved"), leadCase: caseOf("closed", CASE_B) }).caseId, CASE_B);
  assert.equal(view({ application: registration("approved") }).caseId, null, "no case anywhere — no link");
});

test("read-only: a waiting registration has no action and state none has no link; what is already decided reads the same", () => {
  const waiting = view({ application: registration("pending"), readOnly: true });
  assert.deepEqual({ state: waiting.state, word: waiting.word, tone: waiting.tone, action: waiting.action, lines: waiting.lines },
    { state: "pending", word: WORD.pending, tone: "warn", action: null, lines: [PENDING_READ_ONLY] });
  const none = view({ readOnly: true });
  assert.deepEqual({ state: none.state, word: none.word, action: none.action, caseId: none.caseId, lines: none.lines },
    { state: "none", word: WORD.none, action: null, caseId: null, lines: [NONE_READ_ONLY] });
  // Лида, для которого ссылку создать, нет: ссылки нет и без просмотра роли.
  const orphan = view({ leadId: null });
  assert.equal(orphan.state, "none");
  assert.equal(orphan.action, null);
  assert.deepEqual(orphan.lines, [NONE_READ_ONLY]);
  // Решение регистрации лида не требует: решают регистрацию, а не лида.
  assert.equal(view({ application: registration("pending"), leadId: null }).action, "decide");
  // Решённое и дело в просмотре читаются так же, как без него: то же слово, те же строки, та же ссылка на дело.
  for (const input of [{ application: registration("rejected", { decisionReason: REASON }) }, { application: registration("approved", { studentCaseId: CASE_A }) },
    { leadCase: caseOf("active") }, { leadCase: caseOf("closed") }]) {
    assert.deepEqual(view({ ...input, readOnly: true }), view(input), JSON.stringify(input));
  }
});

test("the rejection reason is shown trimmed, an empty one adds no line, and only a rejection shows one", () => {
  assert.deepEqual(view({ application: registration("rejected", { decisionReason: `  ${REASON} \n` }) }).lines, [leadWords.lines.reason(REASON)]);
  for (const decisionReason of [null, "", "   ", "\n\t "]) {
    const rejected = view({ application: registration("rejected", { decisionReason }) });
    assert.equal(rejected.state, "rejected", JSON.stringify(decisionReason));
    assert.equal(rejected.word, WORD.rejected, JSON.stringify(decisionReason));
    assert.deepEqual(rejected.lines, [], JSON.stringify(decisionReason));
  }
  // Переносы строк внутри причины остаются: страница печатает её с `whitespace-pre-wrap`.
  const multiline = "first line.\nsecond line.";
  assert.deepEqual(view({ application: registration("rejected", { decisionReason: multiline }) }).lines, [leadWords.lines.reason(multiline)]);
  // Причина есть только у отказа: у ждущей и одобренной регистрации строки те же, с причиной и без.
  for (const status of ["pending", "approved"]) {
    const withReason = view({ application: registration(status, { decisionReason: REASON }) }).lines;
    assert.deepEqual(withReason, view({ application: registration(status) }).lines, status);
    assert.ok(!withReason.some((line) => line.includes(REASON)), status);
  }
});

test("every combination of registration, case, read-only and lead keeps the rules: who is offered what, where the link leads", () => {
  const applications = [null, registration("pending"), registration("rejected", { decisionReason: REASON }), registration("rejected"),
    registration("approved", { studentCaseId: CASE_A }), registration("approved")];
  const cases = [null, caseOf("pending"), caseOf("active"), caseOf("closed")];
  let combinations = 0;
  for (const application of applications) for (const leadCase of cases) for (const readOnly of [false, true]) for (const leadId of [LEAD, null]) {
    combinations += 1;
    const shown = view({ application, leadCase, readOnly, leadId });
    const label = JSON.stringify({ registration: application?.status ?? null, case: leadCase?.state ?? null, readOnly, lead: leadId !== null });
    if (application?.status === "pending") {
      assert.equal(shown.state, "pending", label);
      assert.equal(shown.action, readOnly ? null : "decide", label);
      assert.equal(shown.caseId, null, label);
    } else if (application?.status === "rejected") {
      assert.deepEqual([shown.state, shown.action, shown.caseId], ["rejected", null, null], label);
    } else if (application?.status === "approved") {
      assert.deepEqual([shown.state, shown.action, shown.caseId], ["approved", null, application.studentCaseId ?? leadCase?.studentCaseId ?? null], label);
    } else if (leadCase) {
      assert.deepEqual([shown.state, shown.action, shown.caseId], [leadCase.state === "closed" ? "closed" : "inCase", null, leadCase.studentCaseId], label);
    } else {
      assert.deepEqual([shown.state, shown.caseId], ["none", null], label);
      assert.equal(shown.action, readOnly || leadId === null ? null : "link", label);
    }
    // Результат нельзя править: страница и значок берут его готовым.
    assert.ok(Object.isFrozen(shown) && Object.isFrozen(shown.lines), label);
  }
  assert.equal(combinations, 6 * 4 * 2 * 2);
});

test("the result is frozen: nobody can change the word or the lines the page is about to print", () => {
  const shown = view({ application: registration("rejected", { decisionReason: REASON }) });
  assert.throws(() => { shown.word = "changed"; }, TypeError);
  assert.throws(() => { shown.lines.push("extra line"); }, TypeError);
  assert.deepEqual(shown.lines, [leadWords.lines.reason(REASON)]);
});

// --- слова: словарь владельца (правило 8 «Единый язык», 04.12.2026) ---------------------------------------------------------

// «Портал» — единственное слово (app.evoadmissions.com и личное пространство студента); «кабинет», «платформа» и «аккаунт» в тексте интерфейса нельзя;
// «заявка» — только заявка в университет, самостоятельная регистрация студента — «регистрация».
const FORBIDDEN = /платформ|аккаунт|заявк|кабинет/iu;
const SAMPLE = "sample";
const strings = (value, found = []) => {
  if (typeof value === "string") found.push(value);
  else if (typeof value === "function") found.push(value(SAMPLE));
  else if (value && typeof value === "object") for (const inner of Object.values(value)) strings(inner, found);
  return found;
};

test("the words of the lead block keep the vocabulary rule: no banned word in the title, in cabinetWords.lead or in what the block shows", () => {
  const words = strings([cabinetWords.title, cabinetWords.lead]);
  assert.ok(words.length >= 11, "the whole section is checked, the functions of the dictionary are called too");
  assert.ok(words.includes(leadWords.lines.reason(SAMPLE)), "a function of the dictionary is called with a sample");
  for (const word of words) assert.doesNotMatch(word, FORBIDDEN, word);
  // Слова, которые блок собирает из состояний, берутся из того же файла.
  const states = [{}, { readOnly: true }, { leadId: null }, { application: registration("pending") }, { application: registration("pending"), readOnly: true },
    { application: registration("rejected", { decisionReason: SAMPLE }) }, { application: registration("rejected") },
    { application: registration("approved", { studentCaseId: CASE_A }) }, { leadCase: caseOf("active") }, { leadCase: caseOf("closed") }];
  const shown = states.flatMap((input) => { const result = view(input); return [result.word, ...result.lines]; });
  assert.ok(shown.length >= 12);
  for (const line of shown) assert.doesNotMatch(line, FORBIDDEN, line);
});

// --- страницы: настоящая сборка Lead 360, прежнего обзора лида и «Настроек» -------------------------------------------------

const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/card-next-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]));
const page = (name) => pages.get(name) ?? assert.fail(`no scenario ${name}`);

// Разбор разметки: только то, что видит и нажимает человек. Подписи в тегах и их порядок атрибутов — не предмет проверки.
const ENTITIES = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&amp;": "&" };
/** Сущности, которые React пишет в разметку; за один проход, чтобы `&amp;lt;` не стало `<`. */
const decode = (value) => value.replace(/&(?:lt|gt|quot|amp|#x27|#39);/gu, (entity) => ENTITIES[entity]);
/** Скрипт, который React кладёт рядом с формами, — не то, что видит человек. */
const withoutScripts = (html) => html.replace(/<script\b[\s\S]*?<\/script>/gu, " ");
const text = (html) => decode(withoutScripts(html).replace(/<[^>]+>/gu, " ")).replace(/\s+/gu, " ").trim();
/** Слова, которые страница должна показать подряд, — с теми же одиночными пробелами, что у `text`. */
const said = (...parts) => parts.join(" ").replace(/\s+/gu, " ").trim();
/** Атрибуты тега: имя → значение (булев атрибут — пустая строка). */
const attributes = (tag) => Object.fromEntries([...tag.replace(/^<[\w-]+/u, "").matchAll(/([^\s"'<>/=]+)(?:="([^"]*)")?/gu)]
  .map(([, name, value]) => [name, decode(value ?? "")]));
/** Элементы с этим тегом; такие не вкладываются друг в друга (форма, кнопка, ссылка, подпись). */
const elements = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>([\\s\\S]*?)</${name}>`, "gu"))]
  .map(([, attrs, inner]) => ({ attrs: attributes(`<${name}${attrs}`), inner }));
const inputs = (html) => [...html.matchAll(/<input\b[^>]*>/gu)].map(([tag]) => {
  const attrs = attributes(tag);
  return { name: attrs.name ?? null, type: attrs.type ?? "text", value: attrs.value ?? null, checked: "checked" in attrs, required: "required" in attrs };
});
/** Кнопки: тип и подпись. Подпись нужна, чтобы сравнить один блок на двух страницах; текст её по словарю не ждём — она лежит в компоненте. */
const buttons = (html) => elements(html, "button").map(({ attrs, inner }) => ({ type: attrs.type ?? "submit", label: text(inner) }));
const links = (html) => elements(html, "a").filter(({ attrs }) => "href" in attrs).map(({ attrs, inner }) => ({ href: attrs.href, label: text(inner) }));
/** Формы: подпись для читалки, скрытые поля, радиокнопки и типы кнопок. */
const forms = (html) => elements(html, "form").map(({ attrs, inner }) => {
  const fields = inputs(inner);
  return {
    label: attrs["aria-label"] ?? null,
    hidden: Object.fromEntries(fields.filter(({ type }) => type === "hidden").map(({ name, value }) => [name, value])),
    radios: fields.filter(({ type }) => type === "radio").map(({ name, value, checked }) => ({ name, value, checked })),
    buttons: buttons(inner).map(({ type }) => type),
  };
});
/** Всё, что в куске разметки можно нажать или заполнить, по тегам: пусто — блок только читают. */
const controls = (html) => [...html.matchAll(/<(form|button|input|select|textarea|a)\b/gu)].map(([, tag]) => tag);
const withoutForms = (html) => html.replace(/<form\b[\s\S]*?<\/form>/gu, " ");
const chip = (html) => {
  const found = /<span\b[^>]*\bdata-tone="([a-z]+)"[^>]*>([^<]*)<\/span>/u.exec(html);
  return found ? { tone: found[1], word: decode(found[2]) } : null;
};
const count = (html, needle) => html.split(needle).length - 1;
// Ссылка «Открыть дело» — публичный адрес: `/profile`, дело, вкладка «Обзор» и якорь карточки кабинета.
const caseHref = (id) => `/profile?case=${id}&tab=overview#case-cabinet`;
const LEAD_PAGES = [...pages.keys()].filter((name) => name.startsWith("lead-") || name.startsWith("leadcab-"));
const NEW_VIEW_LEAD_PAGES = LEAD_PAGES.filter((name) => !name.startsWith("leadcab-old-"));

/** Элемент с этим `id`: от его тега до парного закрывающего (вложенные такие же теги считаются). */
function elementById(html, id) {
  const opening = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*\\sid="${id}"[^>]*>`, "u").exec(html);
  assert.ok(opening, `an element with the anchor #${id} is on the page`);
  const [openTag, name] = opening;
  const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, "gu");
  tags.lastIndex = opening.index + openTag.length;
  let depth = 1;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[1] ? -1 : 1;
    if (depth === 0) return { name, openTag, outer: html.slice(opening.index, tags.lastIndex) };
  }
  return assert.fail(`#${id}: the element ${name} is not closed`);
}
/** Группа «Кабинет студента» в данных лида: раскрытие с якорем. Якорь стоит на самом раскрытии — адрес `#lead-cabinet` открывает именно её. */
function cabinetGroup(html) {
  const group = elementById(html, LEAD_CABINET_ID);
  assert.equal(group.name, "details", "the anchor stands on the disclosure itself");
  assert.equal((group.outer.match(/<details\b/gu) ?? []).length, 1, "the slice is the whole group, with nothing nested in it");
  assert.equal((group.outer.match(/<summary\b/gu) ?? []).length, 1, "the group has one closed row");
  return group.outer;
}
/** Строка группы, пока она свёрнута: название и слово состояния. */
const summaryOf = (group) => text(group.slice(group.indexOf("<summary"), group.indexOf("</summary>")));
/** То, что видно в раскрытой группе. */
const bodyOf = (group) => group.slice(group.indexOf("</summary>") + "</summary>".length);

/** Ссылка для регистрации: одна форма для этого лида с одной кнопкой отправки; подпись кнопки лежит в компоненте и по тексту не проверяется. */
function assertLinkForm(html, where) {
  const found = forms(html);
  assert.equal(found.length, 1, `${where}: one form`);
  assert.equal(found[0].hidden.lead_id, LEAD, `${where}: the link is made for this lead`);
  assert.equal(found[0].hidden.application_id, undefined, `${where}: it is not the decision form`);
  assert.deepEqual(found[0].buttons, ["submit"], `${where}: one submit button in the form`);
  assert.deepEqual(buttons(html).map(({ type }) => type), ["submit"], `${where}: no other button`);
  assert.ok(buttons(html)[0].label, `${where}: the button has a label a person can read`);
}
/** Решение по регистрации: одна форма с подписью из словаря (не «заявки»), про эту регистрацию; «одобрить» выбрано, «отклонить» рядом; одна кнопка отправки. */
function assertDecisionForm(html, where) {
  const found = forms(html);
  assert.equal(found.length, 1, `${where}: one form`);
  assert.equal(found[0].label, cabinetWords.decision.label, `${where}: the form speaks of a registration, in the words of the dictionary`);
  assert.equal(found[0].hidden.application_id, APPLICATION, `${where}: the decision is about this registration`);
  assert.equal(found[0].hidden.lead_id, undefined, `${where}: it is not the link form`);
  assert.deepEqual(found[0].radios, [{ name: "decision", value: "approve", checked: true }, { name: "decision", value: "reject", checked: false }], where);
  assert.deepEqual(found[0].buttons, ["submit"], `${where}: one submit button in the form`);
  assert.deepEqual(buttons(html).map(({ type }) => type), ["submit"], `${where}: no other button`);
  assert.ok(buttons(html)[0].label, `${where}: the button has a label a person can read`);
}

test("page: the cabinet group stands in the lead data groups of every lead, last, with its own anchor, and says its state in the closed row", () => {
  assert.ok(NEW_VIEW_LEAD_PAGES.length >= 7 + 12, "the earlier lead scenarios and the cabinet ones are all checked");
  for (const name of NEW_VIEW_LEAD_PAGES) {
    const html = page(name);
    const group = cabinetGroup(html);
    // Один якорь на странице: прежней карточки обзора рядом с группой нет — у «Нового вида» блок один.
    assert.equal(count(html, ` id="${LEAD_CABINET_ID}"`), 1, `${name}: one anchor`);
    assert.ok(summaryOf(group).startsWith(`${cabinetWords.title} `), `${name}: the closed row names the group and says the state`);
    // Группы данных лида — раскрытия с общим именем (открыта одна): группа кабинета среди них последняя.
    const accordion = attributes(elementById(html, LEAD_CABINET_ID).openTag).name;
    assert.ok(accordion, `${name}: the groups share one accordion name`);
    const groups = [...html.matchAll(/<details\b[^>]*>/gu)].map(([tag]) => attributes(tag)).filter((attrs) => attrs.name === accordion);
    assert.ok(groups.length >= 2, `${name}: the cabinet is one of several groups`);
    assert.equal(groups.at(-1).id, LEAD_CABINET_ID, `${name}: it is the last group of the lead data`);
  }
});

test("page: state none offers the registration link for this lead, and nothing else", () => {
  for (const name of ["leadcab-none", "lead-early"]) {
    const group = cabinetGroup(page(name));
    const body = bodyOf(group);
    assert.equal(summaryOf(group), said(cabinetWords.title, WORD.none), name);
    assert.deepEqual(chip(body), { tone: "neutral", word: WORD.none }, name);
    assert.equal(text(withoutForms(body)), said(WORD.none, NONE_LINE), name);
    assertLinkForm(body, name);
    assert.deepEqual(links(body), [], `${name}: no case to open yet`);
  }
});

test("page: a waiting registration is decided right in the block, with the right to approve or reject", () => {
  const group = cabinetGroup(page("leadcab-pending"));
  const body = bodyOf(group);
  assert.equal(summaryOf(group), said(cabinetWords.title, WORD.pending));
  assert.deepEqual(chip(body), { tone: "warn", word: WORD.pending });
  assert.equal(text(withoutForms(body)), said(WORD.pending, PENDING_LINE));
  assertDecisionForm(body, "leadcab-pending");
  assert.deepEqual(links(body), [], "nothing to open before the registration is decided");
  // Ждущая регистрация главнее дела: у студента с делом блок тот же, «Открыть дело» не показывается.
  const withCase = cabinetGroup(page("leadcab-pending-case"));
  assert.equal(text(withCase), text(group));
  assert.deepEqual(links(withCase), []);
  assertDecisionForm(bodyOf(withCase), "leadcab-pending-case");
});

test("page: a rejected registration shows its reason and offers nothing", () => {
  const group = cabinetGroup(page("leadcab-rejected"));
  const body = bodyOf(group);
  assert.equal(summaryOf(group), said(cabinetWords.title, WORD.rejected));
  assert.deepEqual(chip(body), { tone: "neutral", word: WORD.rejected });
  assert.equal(text(body), said(WORD.rejected, leadWords.lines.reason(HARNESS_REASON)));
  assert.deepEqual(controls(body), [], "nothing to press: no form, no button, no link");
});

test("page: an approved registration and a case lead to the cabinet card in the case, and press nothing", () => {
  const expected = [
    ["leadcab-approved", WORD.approved, "ok", APPROVED_LINE],
    ["leadcab-case", WORD.inCase, "neutral", IN_CASE_LINE],
    ["leadcab-case-pending", WORD.inCase, "neutral", IN_CASE_LINE],
    ["leadcab-case-closed", WORD.closed, "neutral", CLOSED_LINE],
  ];
  for (const [name, word, tone, line] of expected) {
    const group = cabinetGroup(page(name));
    const body = bodyOf(group);
    assert.equal(summaryOf(group), said(cabinetWords.title, word), name);
    assert.deepEqual(chip(body), { tone, word }, name);
    assert.equal(text(body), said(word, line, OPEN_CASE), name);
    assert.deepEqual(links(body), [{ href: caseHref(CASE_A), label: OPEN_CASE }], name);
    assert.deepEqual(controls(body), ["a"], `${name}: the link is the only thing to press`);
  }
});

test("page: the link to the case ends at the cabinet card of that case's overview, which exists", () => {
  const link = links(bodyOf(cabinetGroup(page("leadcab-approved"))))[0];
  assert.ok(link, "the approved registration has the link");
  const target = new URL(link.href, "https://crm.example.invalid");
  assert.equal(target.pathname, "/profile");
  assert.equal(target.searchParams.get("case"), CASE_A);
  assert.equal(target.searchParams.get("tab"), "overview");
  assert.equal(target.hash, "#case-cabinet");
  // Настоящая страница этого дела (те же синтетические данные, что у tests/cabinet-card.test.mjs) несёт этот якорь.
  assert.match(page("case-curator-cabinet"), new RegExp(`id="${target.hash.slice(1)}"`, "u"));
});

test("page: a role preview reads the block and presses nothing; the link to the case stays only for a role that opens cases", () => {
  const none = cabinetGroup(page("leadcab-preview-none"));
  assert.equal(text(bodyOf(none)), said(WORD.none, NONE_READ_ONLY));
  assert.deepEqual(controls(none), [], "no link can be made from a preview");

  const waiting = cabinetGroup(page("leadcab-preview-pending"));
  assert.equal(summaryOf(waiting), said(cabinetWords.title, WORD.pending));
  assert.deepEqual(chip(bodyOf(waiting)), { tone: "warn", word: WORD.pending });
  assert.equal(text(bodyOf(waiting)), said(WORD.pending, PENDING_READ_ONLY));
  assert.deepEqual(controls(waiting), [], "no decision can be made from a preview");

  // Поступление открывает дела: ссылка остаётся, нажимать нечего. Продажи дел не открывают: ссылки нет.
  const admissions = cabinetGroup(page("leadcab-preview-case"));
  assert.equal(text(bodyOf(admissions)), said(WORD.inCase, IN_CASE_LINE, OPEN_CASE));
  assert.deepEqual(links(admissions), [{ href: caseHref(CASE_A), label: OPEN_CASE }]);
  assert.deepEqual(controls(admissions), ["a"]);
  const sales = cabinetGroup(page("leadcab-preview-sales-case"));
  assert.equal(summaryOf(sales), said(cabinetWords.title, WORD.inCase));
  assert.equal(text(bodyOf(sales)), said(WORD.inCase, IN_CASE_LINE));
  assert.deepEqual(controls(sales), []);
});

test("page: a salesperson who does not open cases sees the decided registration without the link", () => {
  const group = cabinetGroup(page("leadcab-sales-approved"));
  assert.equal(summaryOf(group), said(cabinetWords.title, WORD.approved));
  assert.equal(text(bodyOf(group)), said(WORD.approved, APPROVED_LINE));
  assert.deepEqual(controls(group), []);
});

test("page: the removed access block and its e-mail invitation are gone from every lead page, the older overview included", () => {
  // Договор «удалённый интерфейс не возвращается»: прежние фразы и якоря перечислены дословно намеренно — их на страницах быть не должно.
  const OLD_WORDS = /Доступ к порталу|Доступ к платформе|Подготовить кабинет|Проверить и подготовить доступ|Приглашение уйдёт на|Заявка на доступ|Анкета ожидает решения|Изменить причину|Провайдер подтвердил/u;
  const OLD_MARKUP = /portal-access|v3-lead-group-portal|student-portal-access-controls|student-portal-invite-email|legacy_curator_membership_id|invite_generation|name="operation"/u;
  assert.ok(LEAD_PAGES.length >= 7 + 12 + 6, "the earlier lead scenarios, the cabinet ones and the older overview are all checked");
  for (const name of LEAD_PAGES) {
    assert.doesNotMatch(text(page(name)), OLD_WORDS, name);
    assert.doesNotMatch(page(name), OLD_MARKUP, name);
  }
});

test("page: the blocks keep the vocabulary as rendered, the labels that live in components instead of the dictionary included", () => {
  const cards = LEAD_PAGES.filter((name) => name.startsWith("leadcab-old-") && name !== "leadcab-old-hidden");
  const blocks = [...NEW_VIEW_LEAD_PAGES.map((name) => [name, cabinetGroup(page(name))]), ...cards.map((name) => [name, elementById(page(name), LEAD_CABINET_ID).outer])];
  assert.ok(blocks.length >= 7 + 12 + 5, "every page with the block is checked");
  for (const [name, block] of blocks) {
    assert.doesNotMatch(text(block), FORBIDDEN, name);
    assert.doesNotMatch(decode(withoutScripts(block)), FORBIDDEN, `${name}: nor in a label or a title of the markup`);
  }
});

// --- прежний обзор лида: тот же блок карточкой «Кабинет студента» ---------------------------------------------------------

/** Карточка «Кабинет студента» прежнего обзора лида: от её тега до закрытия, якорь на странице один. */
function oldCard(html) {
  const card = elementById(html, LEAD_CABINET_ID);
  assert.equal(count(html, ` id="${LEAD_CABINET_ID}"`), 1, "one anchor on the page");
  assert.doesNotMatch(card.outer, /<summary\b|<details\b/u, "a card, not the collapsible group of Lead 360");
  return card.outer;
}
const headingOf = (html) => {
  const found = /<(h[1-6])\b[^>]*>([\s\S]*?)<\/\1>/u.exec(html);
  return found ? { text: text(found[2]), end: found.index + found[0].length } : null;
};
/** То, что видно под заголовком карточки. */
const oldBody = (card) => card.slice(headingOf(card)?.end ?? assert.fail("the card has a heading"));

test("page: the older lead overview shows the same block as a card titled like the group, with the same anchor", () => {
  for (const [old, current] of [["leadcab-old-none", "leadcab-none"], ["leadcab-old-pending", "leadcab-pending"], ["leadcab-old-approved", "leadcab-approved"]]) {
    const card = oldCard(page(old));
    assert.equal(headingOf(card)?.text, cabinetWords.title, old);
    const group = bodyOf(cabinetGroup(page(current)));
    assert.equal(text(oldBody(card)), text(group), `${old}: the same word, lines and buttons as in Lead 360`);
    assert.deepEqual(buttons(oldBody(card)), buttons(group), old);
    assert.deepEqual(links(oldBody(card)), links(group), old);
    assert.deepEqual(chip(oldBody(card)), chip(group), old);
  }
  assert.deepEqual(links(oldBody(oldCard(page("leadcab-old-approved")))), [{ href: caseHref(CASE_A), label: OPEN_CASE }]);
  // Тот, кто дел не открывает, ссылки не видит и здесь: у прежнего обзора своя проводка права.
  const sales = oldBody(oldCard(page("leadcab-old-sales-approved")));
  assert.equal(text(sales), said(WORD.approved, APPROVED_LINE));
  assert.deepEqual(links(sales), []);
  assertLinkForm(oldBody(oldCard(page("leadcab-old-none"))), "leadcab-old-none");
  assertDecisionForm(oldBody(oldCard(page("leadcab-old-pending"))), "leadcab-old-pending");
});

test("page: when the older overview has no sales to read, a waiting registration is shown without buttons, and with nothing to show there is no card", () => {
  const card = oldCard(page("leadcab-old-readonly"));
  assert.equal(text(oldBody(card)), said(WORD.pending, PENDING_READ_ONLY));
  assert.deepEqual(controls(card), []);
  const hidden = page("leadcab-old-hidden");
  assert.doesNotMatch(hidden, /\sid="lead-cabinet"/u);
  for (const word of [cabinetWords.title, WORD.none]) assert.ok(!text(hidden).includes(word), `the block says nothing: ${word}`);
});

// --- «Настройки → Кабинеты студентов» ---------------------------------------------------------------------------------------

test("settings: the form has the dictionary's three fields and one submit button, and none of the banned words", () => {
  const html = page("settings-student-accounts");
  const labels = elements(html, "label").map(({ inner }) => ({ label: text(inner), field: inputs(inner)[0]?.name }));
  assert.deepEqual(labels, [{ label: cabinetWords.open.firstName, field: "first_name" }, { label: cabinetWords.open.lastName, field: "last_name" },
    { label: cabinetWords.open.email, field: "email" }]);
  // На первом экране одна форма: три поля и одна кнопка отправки. Подпись кнопки лежит в компоненте, а не в словаре — по тексту не проверяется.
  const found = forms(html);
  assert.equal(found.length, 1, "one form");
  assert.deepEqual(found[0].buttons, ["submit"]);
  assert.deepEqual(buttons(html).map(({ type }) => type), ["submit"], "no other button before anything is created");
  assert.ok(buttons(html)[0].label, "the button has a label a person can read");
  assert.deepEqual(inputs(html).filter(({ type }) => type !== "hidden").map(({ name }) => name), ["first_name", "last_name", "email"]);
  // Имя и фамилия обязательны, почта — нет и проверяется как почта.
  const fields = Object.fromEntries(inputs(html).map(({ name, required, type }) => [name, { required, type }]));
  assert.deepEqual(fields.first_name, { required: true, type: "text" });
  assert.deepEqual(fields.last_name, { required: true, type: "text" });
  assert.deepEqual(fields.email, { required: false, type: "email" });
  assert.doesNotMatch(text(html), FORBIDDEN);
  assert.doesNotMatch(withoutScripts(html), FORBIDDEN, "nor in a label, a hint or a title of the markup");
});

test("settings: the sentences shown only after a click (refusals, the list of created cabinets, the copy button) have no banned words either", () => {
  // Статический рендер доходит до первого экрана: отказы, список созданных кабинетов и кнопка копирования сообщения появляются после
  // отправки формы, которой в тесте нет (серверное действие — граница с базой и Auth). Слова из словаря проверяют тест выше (подписи
  // формы) и tests/cabinet-card.test.mjs (весь словарь); собственные фразы компонента — здесь, без комментариев (их никто не видит).
  // Это единственное место этого файла, где читается исходник: пока фразы лежат в компоненте, а не в словаре, иначе их не достать.
  const source = readFileSync(new URL("../src/components/staff/settings-next/StudentAccountsNext.tsx", import.meta.url), "utf8");
  const shown = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  assert.ok((shown.match(/[А-Яа-яЁё]/gu) ?? []).length > 250, "the file is read: its own Russian sentences are left after the comments are cut");
  assert.doesNotMatch(shown, FORBIDDEN);
});
