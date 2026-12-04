// «Кабинет студента» в карточке лида и «Настройки → Кабинеты студентов» (срез 3 ряда, решения владельца 03.12.2026 и 04.12.2026,
// docs/PLAN_CHANGES.md): у лида один блок и то же слово «кабинет», что у карточки дела, вместо «Доступа к порталу» и «Доступа к
// платформе»; письма-приглашения и «Подготовить кабинет» ушли. Состояние считает чистая `leadCabinetView` из прочитанного
// (регистрация студента по личной ссылке, дело лида, просмотр роли); страницы — настоящая сборка Lead 360 («Новый вид»), прежнего
// обзора лида и клиентского компонента «Настроек» на синтетических данных (tests/e2e/card-next-static-render.cjs --json, сценарии
// `leadcab-*`, `leadcab-old-*`, `settings-student-accounts`). Имена, ссылки и даты выдуманы, записей EVO здесь нет. Чтения, права
// и серверные действия страницы проверяют прежние наборы и база (341, 343, 363, 374); размеры, переполнение и доступность
// страниц — тот же harness с `--screenshots`.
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

const NONE_LINE = "Студент регистрируется сам по личной ссылке. Когда он пришлёт регистрацию, её можно будет одобрить здесь.";
const NONE_READ_ONLY = "В режиме просмотра ссылка для регистрации недоступна.";
const PENDING_LINE = "Студент сам прислал регистрацию. Одобрение откроет ему кабинет.";
const PENDING_READ_ONLY = "Студент прислал регистрацию. В режиме просмотра решение недоступно.";
const APPROVED_LINE = "Одобрение открыло студенту кабинет. Состояние кабинета — в деле.";
const IN_CASE_LINE = "Кабинет открывают и смотрят в деле.";
const CLOSED_LINE = "Состояние кабинета — в деле.";

const registration = (status, fields = {}) => ({ status, decisionReason: null, studentCaseId: null, ...fields });
const caseOf = (state, studentCaseId = CASE_B) => ({ studentCaseId, state });
const view = (input = {}) => leadCabinetView({ application: null, leadCase: null, readOnly: false, leadId: LEAD, ...input });

// --- состояние: слово, тон, что предложить, куда вести и какие строки --------------------------------------------------

test("the six states: the word, the tone, the one thing offered, the case it leads to and the lines", () => {
  const states = [
    ["no registration, no case", {},
      { state: "none", word: "Кабинета нет", tone: "neutral", action: "link", caseId: null, lines: [NONE_LINE] }],
    ["the registration waits", { application: registration("pending") },
      { state: "pending", word: "Ждёт решения", tone: "warn", action: "decide", caseId: null, lines: [PENDING_LINE] }],
    ["the registration was rejected", { application: registration("rejected", { decisionReason: "Не прислал документы" }) },
      { state: "rejected", word: "Регистрацию отклонили", tone: "neutral", action: null, caseId: null, lines: ["Причина: Не прислал документы"] }],
    ["the registration was approved", { application: registration("approved", { studentCaseId: CASE_A }) },
      { state: "approved", word: "Регистрация одобрена", tone: "ok", action: null, caseId: CASE_A, lines: [APPROVED_LINE] }],
    ["a case without a registration", { leadCase: caseOf("active", CASE_A) },
      { state: "inCase", word: "Дело создано", tone: "neutral", action: null, caseId: CASE_A, lines: [IN_CASE_LINE] }],
    ["a case that waits for the sale still says «Дело создано»", { leadCase: caseOf("pending", CASE_A) },
      { state: "inCase", word: "Дело создано", tone: "neutral", action: null, caseId: CASE_A, lines: [IN_CASE_LINE] }],
    ["a closed case without a registration", { leadCase: caseOf("closed", CASE_A) },
      { state: "closed", word: "Дело закрыто", tone: "neutral", action: null, caseId: CASE_A, lines: [CLOSED_LINE] }],
  ];
  for (const [name, input, expected] of states) assert.deepEqual({ ...view(input) }, expected, name);
  assert.equal(LEAD_CABINET_ID, "lead-cabinet", "the anchor of the group in «Данные лида» and of the card of the older overview");
});

test("what wins when facts disagree: a waiting registration beats the case, a decided one beats it too, the case alone is the fallback", () => {
  for (const state of ["pending", "active", "closed"]) {
    const leadCase = caseOf(state);
    const waiting = view({ application: registration("pending"), leadCase });
    assert.equal(waiting.state, "pending", `${state}: the registration is what needs a decision`);
    assert.equal(waiting.action, "decide", state);
    assert.equal(waiting.caseId, null, `${state}: nothing to open before the registration is decided`);
    assert.deepEqual(waiting.lines, [PENDING_LINE], state);
    const rejected = view({ application: registration("rejected", { decisionReason: "Причина" }), leadCase });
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

test("read-only: a waiting registration has no buttons and «Кабинета нет» has no link; what is already decided reads the same", () => {
  const waiting = view({ application: registration("pending"), readOnly: true });
  assert.deepEqual({ state: waiting.state, word: waiting.word, tone: waiting.tone, action: waiting.action, lines: waiting.lines },
    { state: "pending", word: "Ждёт решения", tone: "warn", action: null, lines: [PENDING_READ_ONLY] });
  const none = view({ readOnly: true });
  assert.deepEqual({ state: none.state, word: none.word, action: none.action, caseId: none.caseId, lines: none.lines },
    { state: "none", word: "Кабинета нет", action: null, caseId: null, lines: [NONE_READ_ONLY] });
  // Лида, для которого ссылку создать, нет: ссылки нет и без просмотра роли.
  const orphan = view({ leadId: null });
  assert.equal(orphan.state, "none");
  assert.equal(orphan.action, null);
  assert.deepEqual(orphan.lines, [NONE_READ_ONLY]);
  // Решение регистрации лида не требует: решают регистрацию, а не лида.
  assert.equal(view({ application: registration("pending"), leadId: null }).action, "decide");
  // Решённое и дело в просмотре читаются так же, как без него: то же слово, те же строки, та же ссылка на дело.
  for (const input of [{ application: registration("rejected", { decisionReason: "Причина" }) }, { application: registration("approved", { studentCaseId: CASE_A }) },
    { leadCase: caseOf("active") }, { leadCase: caseOf("closed") }]) {
    assert.deepEqual(view({ ...input, readOnly: true }), view(input), JSON.stringify(input));
  }
});

test("the rejection reason is shown trimmed, an empty one adds no line, and only a rejection shows one", () => {
  assert.deepEqual(view({ application: registration("rejected", { decisionReason: "  Не прислал документы \n" }) }).lines, ["Причина: Не прислал документы"]);
  for (const decisionReason of [null, "", "   ", "\n\t "]) {
    const rejected = view({ application: registration("rejected", { decisionReason }) });
    assert.equal(rejected.state, "rejected", JSON.stringify(decisionReason));
    assert.equal(rejected.word, "Регистрацию отклонили", JSON.stringify(decisionReason));
    assert.deepEqual(rejected.lines, [], JSON.stringify(decisionReason));
  }
  // Переносы строк внутри причины остаются: страница печатает её с `whitespace-pre-wrap`.
  assert.deepEqual(view({ application: registration("rejected", { decisionReason: "Нет паспорта.\nНет аттестата." }) }).lines, ["Причина: Нет паспорта.\nНет аттестата."]);
  for (const status of ["pending", "approved"]) {
    assert.ok(!view({ application: registration(status, { decisionReason: "Причина" }) }).lines.some((line) => line.includes("Причина")), status);
  }
});

test("every combination of registration, case, read-only and lead keeps the rules: who is offered what, where the link leads", () => {
  const applications = [null, registration("pending"), registration("rejected", { decisionReason: "Причина" }), registration("rejected"),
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
  const shown = view({ application: registration("rejected", { decisionReason: "Причина" }) });
  assert.throws(() => { shown.word = "Кабинет открыт"; }, TypeError);
  assert.throws(() => { shown.lines.push("Лишняя строка"); }, TypeError);
  assert.deepEqual(shown.lines, ["Причина: Причина"]);
});

// --- слова: одно слово «кабинет» ---------------------------------------------------------------------------------------

const FORBIDDEN = /портал|платформ|аккаунт|заявк/iu;
const strings = (value, found = []) => {
  if (typeof value === "string") found.push(value);
  else if (typeof value === "function") found.push(value("Образец"));
  else if (value && typeof value === "object") for (const inner of Object.values(value)) strings(inner, found);
  return found;
};

test("the words of the lead block say «кабинет»: no «портал», «платформа», «аккаунт» or «заявка» in cabinetWords.lead or in what the block shows", () => {
  const words = strings(cabinetWords.lead);
  assert.ok(words.length >= 11, "the whole section is checked, the functions of the dictionary are called too");
  assert.ok(words.includes("Причина: Образец"), "a function of the dictionary is called with a sample");
  for (const word of words) assert.doesNotMatch(word, FORBIDDEN, word);
  // Слова, которые блок собирает из состояний, берутся из того же файла.
  const states = [{}, { readOnly: true }, { leadId: null }, { application: registration("pending") }, { application: registration("pending"), readOnly: true },
    { application: registration("rejected", { decisionReason: "Причина" }) }, { application: registration("rejected") },
    { application: registration("approved", { studentCaseId: CASE_A }) }, { leadCase: caseOf("active") }, { leadCase: caseOf("closed") }];
  const shown = states.flatMap((input) => { const result = view(input); return [result.word, ...result.lines]; });
  assert.ok(shown.length >= 12);
  for (const line of shown) assert.doesNotMatch(line, FORBIDDEN, line);
  assert.equal(cabinetWords.title, "Кабинет студента");
});

// --- страницы: настоящая сборка Lead 360, прежнего обзора лида и «Настроек» -------------------------------------------------

const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/card-next-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]));
const page = (name) => pages.get(name) ?? assert.fail(`нет сценария ${name}`);
// Скрипт, который React кладёт рядом с формами, — не то, что видит человек.
const text = (html) => html.replace(/<script\b[\s\S]*?<\/script>/gu, " ").replace(/<[^>]+>/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const buttons = (html) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)].map((match) => text(match[1]));
const links = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gu)]
  .map((match) => ({ href: match[1].replaceAll("&amp;", "&"), label: text(match[2]) }));
const chip = (html) => {
  const found = /<span class="v3-chip[^"]*" data-tone="([a-z]+)">([^<]*)<\/span>/u.exec(html);
  return found ? { tone: found[1], word: found[2] } : null;
};
const caseHref = (id) => `/profile?case=${id}&tab=overview#case-cabinet`;
const LEAD_PAGES = [...pages.keys()].filter((name) => name.startsWith("lead-") || name.startsWith("leadcab-"));
const NEW_VIEW_LEAD_PAGES = LEAD_PAGES.filter((name) => !name.startsWith("leadcab-old-"));

/** Группа «Кабинет студента» в «Данных лида»: от её раскрытия до закрытия (других раскрытий внутри неё нет). */
function cabinetGroup(html) {
  const start = html.indexOf(`<details name="lead-edit" id="${LEAD_CABINET_ID}"`);
  assert.ok(start > 0, "the group «Кабинет студента» is on the page");
  const group = html.slice(start, html.indexOf("</details>", start) + "</details>".length);
  assert.equal((group.match(/<details\b/gu) ?? []).length, 1, "the slice is the whole group, with nothing nested in it");
  return group;
}
/** Строка группы, пока она свёрнута: название и слово состояния. */
const summaryOf = (group) => text(group.slice(group.indexOf("<summary"), group.indexOf("</summary>")));
/** То, что видно в раскрытой группе. */
const bodyOf = (group) => group.slice(group.indexOf("</summary>") + "</summary>".length);

test("page: the group «Кабинет студента» stands in «Данные лида» of every lead, last, with its own anchor, and nothing else answers to the old one", () => {
  assert.ok(NEW_VIEW_LEAD_PAGES.length >= 7 + 12, "the earlier lead scenarios and the cabinet ones are all checked");
  for (const name of NEW_VIEW_LEAD_PAGES) {
    const html = page(name);
    const group = cabinetGroup(html);
    assert.equal((html.match(/ id="lead-cabinet"/gu) ?? []).length, 1, `${name}: one anchor`);
    assert.match(group, /^<details name="lead-edit" id="lead-cabinet" data-lead-group="" data-testid="v3-lead-group-cabinet"/u, `${name}: the group the address anchor opens`);
    assert.match(summaryOf(group), /^Кабинет студента /u, `${name}: the closed row names the group and says the state`);
    const groups = [...html.matchAll(/<details name="lead-edit"[^>]*data-testid="(v3-lead-group-[a-z]+)"/gu)].map((match) => match[1]);
    assert.equal(groups.at(-1), "v3-lead-group-cabinet", `${name}: it is the last group of «Данные лида»`);
    // Блока прежнего обзора рядом нет: у «Нового вида» он один.
    assert.doesNotMatch(html, /<section id="lead-cabinet"/u, name);
  }
});

test("page: «Кабинета нет» offers «Ссылка для регистрации» for this lead, and nothing else", () => {
  for (const name of ["leadcab-none", "lead-early"]) {
    const group = cabinetGroup(page(name));
    const body = bodyOf(group);
    assert.equal(summaryOf(group), "Кабинет студента Кабинета нет", name);
    assert.deepEqual(chip(body), { tone: "neutral", word: "Кабинета нет" }, name);
    assert.equal(text(body), `Кабинета нет ${NONE_LINE} Ссылка для регистрации`, name);
    assert.deepEqual(buttons(body), ["Ссылка для регистрации"], name);
    assert.deepEqual(links(body), [], `${name}: no case to open yet`);
    assert.match(body, new RegExp(`<input type="hidden" name="lead_id" value="${LEAD}"/>`, "u"), `${name}: the link is made for this lead`);
    assert.match(body, /data-state="none"/u, name);
  }
});

test("page: a waiting registration is decided right in the block, with the word «регистрация» and the right to approve or reject", () => {
  const group = cabinetGroup(page("leadcab-pending"));
  const body = bodyOf(group);
  assert.equal(summaryOf(group), "Кабинет студента Ждёт решения");
  assert.deepEqual(chip(body), { tone: "warn", word: "Ждёт решения" });
  assert.equal(text(body), `Ждёт решения ${PENDING_LINE} Решение Одобрить Отклонить После одобрения студент получит доступ к кабинету. Одобрить и открыть кабинет`);
  assert.deepEqual(buttons(body), ["Одобрить и открыть кабинет"]);
  assert.match(body, /<form [^>]*aria-label="Решение по регистрации"/u);
  assert.doesNotMatch(body, /Решение по заявке|Отклонить заявку|Обновить заявку/u);
  // Решение — об этой регистрации; «Одобрить» выбрано, «Отклонить» рядом.
  assert.match(body, /name="application_id" value="11111111-5555-4555-8555-000000000003"/u);
  const radios = [...body.matchAll(/<input type="radio"[^>]*>/gu)].map(([tag]) => ({ value: /value="([^"]+)"/u.exec(tag)?.[1], checked: /\bchecked=""/u.test(tag) }));
  assert.deepEqual(radios, [{ value: "approve", checked: true }, { value: "reject", checked: false }]);
  assert.deepEqual(links(body), [], "nothing to open before the registration is decided");
  // Ждущая регистрация главнее дела: у студента с делом блок тот же, «Открыть дело» не показывается.
  const withCase = cabinetGroup(page("leadcab-pending-case"));
  assert.equal(text(withCase), text(group));
  assert.deepEqual(links(withCase), []);
  assert.deepEqual(buttons(withCase), ["Одобрить и открыть кабинет"]);
});

test("page: a rejected registration shows its reason and offers nothing", () => {
  const group = cabinetGroup(page("leadcab-rejected"));
  const body = bodyOf(group);
  assert.equal(summaryOf(group), "Кабинет студента Регистрацию отклонили");
  assert.deepEqual(chip(body), { tone: "neutral", word: "Регистрацию отклонили" });
  assert.equal(text(body), "Регистрацию отклонили Причина: Нет паспорта и аттестата. Пришлите сканы и подайте регистрацию ещё раз.");
  assert.deepEqual(buttons(body), []);
  assert.deepEqual(links(body), []);
  assert.doesNotMatch(body, /<form\b/u);
});

test("page: an approved registration and a case lead to the cabinet card in the case, and press nothing", () => {
  const expected = [
    ["leadcab-approved", "Регистрация одобрена", "ok", APPROVED_LINE],
    ["leadcab-case", "Дело создано", "neutral", IN_CASE_LINE],
    ["leadcab-case-closed", "Дело закрыто", "neutral", CLOSED_LINE],
  ];
  for (const [name, word, tone, line] of expected) {
    const group = cabinetGroup(page(name));
    const body = bodyOf(group);
    assert.equal(summaryOf(group), `Кабинет студента ${word}`, name);
    assert.deepEqual(chip(body), { tone, word }, name);
    assert.equal(text(body), `${word} ${line} Открыть дело`, name);
    assert.deepEqual(links(body), [{ href: caseHref(CASE_A), label: "Открыть дело" }], name);
    assert.deepEqual(buttons(body), [], name);
    assert.doesNotMatch(body, /<form\b/u, name);
  }
});

test("page: the link «Открыть дело» ends at the card «Кабинет студента» of that case's overview, which exists", () => {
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

test("page: a role preview reads the block and presses nothing; «Открыть дело» stays only for a role that opens cases", () => {
  const none = cabinetGroup(page("leadcab-preview-none"));
  assert.equal(text(bodyOf(none)), `Кабинета нет ${NONE_READ_ONLY}`);
  assert.deepEqual(buttons(none), []);
  assert.doesNotMatch(none, /<form\b|name="lead_id"/u, "no link can be made from a preview");

  const waiting = cabinetGroup(page("leadcab-preview-pending"));
  assert.equal(summaryOf(waiting), "Кабинет студента Ждёт решения");
  assert.deepEqual(chip(bodyOf(waiting)), { tone: "warn", word: "Ждёт решения" });
  assert.equal(text(bodyOf(waiting)), `Ждёт решения ${PENDING_READ_ONLY}`);
  assert.deepEqual(buttons(waiting), []);
  assert.doesNotMatch(waiting, /<form\b|name="application_id"|Решение по регистрации/u, "no decision can be made from a preview");

  // Поступление открывает дела: ссылка остаётся, нажимать нечего. Продажи дел не открывают: ссылки нет.
  const admissions = cabinetGroup(page("leadcab-preview-case"));
  assert.equal(text(bodyOf(admissions)), `Дело создано ${IN_CASE_LINE} Открыть дело`);
  assert.deepEqual(links(admissions), [{ href: caseHref(CASE_A), label: "Открыть дело" }]);
  assert.deepEqual(buttons(admissions), []);
  const sales = cabinetGroup(page("leadcab-preview-sales-case"));
  assert.equal(summaryOf(sales), "Кабинет студента Дело создано");
  assert.equal(text(bodyOf(sales)), `Дело создано ${IN_CASE_LINE}`);
  assert.deepEqual(links(sales), []);
  assert.deepEqual(buttons(sales), []);
});

test("page: a salesperson who does not open cases sees the decided registration without the link", () => {
  const group = cabinetGroup(page("leadcab-sales-approved"));
  assert.equal(summaryOf(group), "Кабинет студента Регистрация одобрена");
  assert.equal(text(bodyOf(group)), `Регистрация одобрена ${APPROVED_LINE}`);
  assert.deepEqual(links(group), []);
  assert.deepEqual(buttons(group), []);
});

test("page: «Доступ к порталу» and the e-mail invitation are gone from every lead page, the older overview included", () => {
  const OLD_WORDS = /Доступ к порталу|Доступ к платформе|Подготовить кабинет|Проверить и подготовить доступ|Приглашение уйдёт на|Заявка на доступ|Анкета ожидает решения|Изменить причину|Провайдер подтвердил/u;
  const OLD_MARKUP = /portal-access|v3-lead-group-portal|student-portal-access-controls|student-portal-invite-email|legacy_curator_membership_id|invite_generation|name="operation"/u;
  assert.ok(LEAD_PAGES.length >= 7 + 12 + 6, "the earlier lead scenarios, the cabinet ones and the older overview are all checked");
  for (const name of LEAD_PAGES) {
    assert.doesNotMatch(text(page(name)), OLD_WORDS, name);
    assert.doesNotMatch(page(name), OLD_MARKUP, name);
  }
});

// --- прежний обзор лида: тот же блок карточкой «Кабинет студента» ---------------------------------------------------------

/** Карточка «Кабинет студента» прежнего обзора лида: от её тега до закрытия. */
function oldCard(html) {
  const start = html.indexOf('<section id="lead-cabinet"');
  assert.ok(start >= 0, "the older overview has the card «Кабинет студента»");
  assert.equal((html.match(/ id="lead-cabinet"/gu) ?? []).length, 1, "one anchor on the page");
  return html.slice(start, html.indexOf("</section>", start) + "</section>".length);
}
/** То, что видно под заголовком карточки. */
const oldBody = (card) => card.slice(card.indexOf("</header>") + "</header>".length);

test("page: the older lead overview shows the same block as a card titled «Кабинет студента» with the same anchor", () => {
  for (const [old, current] of [["leadcab-old-none", "leadcab-none"], ["leadcab-old-pending", "leadcab-pending"], ["leadcab-old-approved", "leadcab-approved"]]) {
    const card = oldCard(page(old));
    assert.match(card, /^<section id="lead-cabinet"[^>]*><header[^>]*><h2[^>]*>Кабинет студента<\/h2><\/header>/u, old);
    assert.doesNotMatch(page(old), /data-testid="v3-lead-group-cabinet"/u, `${old}: the older overview has no group of Lead 360`);
    const group = bodyOf(cabinetGroup(page(current)));
    assert.equal(text(oldBody(card)), text(group), `${old}: the same word, lines and buttons as in Lead 360`);
    assert.deepEqual(buttons(oldBody(card)), buttons(group), old);
    assert.deepEqual(links(oldBody(card)), links(group), old);
    assert.deepEqual(chip(oldBody(card)), chip(group), old);
  }
  assert.deepEqual(links(oldBody(oldCard(page("leadcab-old-approved")))), [{ href: caseHref(CASE_A), label: "Открыть дело" }]);
  // Тот, кто дел не открывает, ссылки не видит и здесь: у прежнего обзора своя проводка права.
  const sales = oldBody(oldCard(page("leadcab-old-sales-approved")));
  assert.equal(text(sales), `Регистрация одобрена ${APPROVED_LINE}`);
  assert.deepEqual(links(sales), []);
  assert.deepEqual(buttons(oldBody(oldCard(page("leadcab-old-none")))), ["Ссылка для регистрации"]);
  assert.deepEqual(buttons(oldBody(oldCard(page("leadcab-old-pending")))), ["Одобрить и открыть кабинет"]);
});

test("page: when the older overview has no sales to read, a waiting registration is shown without buttons, and with nothing to show there is no card", () => {
  const card = oldCard(page("leadcab-old-readonly"));
  assert.equal(text(oldBody(card)), `Ждёт решения ${PENDING_READ_ONLY}`);
  assert.deepEqual(buttons(oldBody(card)), []);
  assert.doesNotMatch(card, /<form\b|name="application_id"/u);
  const hidden = page("leadcab-old-hidden");
  assert.doesNotMatch(hidden, / id="lead-cabinet"|data-testid="lead-cabinet"/u);
  assert.doesNotMatch(text(hidden), /Кабинет студента|Кабинета нет/u);
});

// --- «Настройки → Кабинеты студентов» ---------------------------------------------------------------------------------------

test("settings: the form says «Имя», «Фамилия», «Почта, если есть» and «Создать кабинет», and none of «портал», «платформа», «аккаунт», «заявка»", () => {
  const html = page("settings-student-accounts");
  const labels = [...html.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gu)]
    .map(([, inner]) => ({ label: text(inner), field: /<input [^>]*name="([^"]+)"/u.exec(inner)?.[1] }));
  assert.deepEqual(labels, [{ label: "Имя", field: "first_name" }, { label: "Фамилия", field: "last_name" }, { label: "Почта, если есть", field: "email" }]);
  assert.deepEqual(buttons(html), ["Создать кабинет"]);
  // Имя и фамилия обязательны, почта — нет и проверяется как почта.
  const fields = Object.fromEntries([...html.matchAll(/<input\b[^>]*>/gu)].map(([tag]) => [/name="([^"]+)"/u.exec(tag)?.[1],
    { required: /\brequired=""/u.test(tag), type: /\btype="([^"]+)"/u.exec(tag)?.[1] ?? "text" }]));
  assert.deepEqual(fields.first_name, { required: true, type: "text" });
  assert.deepEqual(fields.last_name, { required: true, type: "text" });
  assert.deepEqual(fields.email, { required: false, type: "email" });
  // Всё, что человек видит на первом экране, целиком.
  assert.equal(text(html), "Создать кабинет Имя Фамилия Почта, если есть Создать кабинет Студент входит по логину и временному паролю и сразу придумывает свой. Без почты он позже добавит её в профиле.");
  assert.doesNotMatch(text(html), FORBIDDEN);
  assert.doesNotMatch(html.replace(/<script\b[\s\S]*?<\/script>/gu, ""), FORBIDDEN, "nor in a label, a hint or a title of the markup");
});

test("settings: the sentences shown only after a click (refusals, the list of created cabinets, the copy button) have no forbidden words either", () => {
  // Статический рендер доходит до первого экрана: отказы, список созданных кабинетов и «Скопировать сообщение для WhatsApp» появляются после
  // отправки формы, которой в тесте нет (серверное действие — граница с базой и Auth). Слова из словаря проверяет тест выше; собственные
  // фразы компонента — здесь, без комментариев (их никто не видит).
  const source = readFileSync(new URL("../src/components/staff/settings-next/StudentAccountsNext.tsx", import.meta.url), "utf8");
  const shown = source.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
  assert.match(shown, /Кабинеты создаёт только администратор\./u, "the file is read: its own sentences are in it");
  assert.doesNotMatch(shown, FORBIDDEN);
});
