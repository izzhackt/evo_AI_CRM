// Мелкие правки видов продаж (09.12.2026): «Сегодня» → «Ждут вас», воронка (карточка и строка этапа, «Этап» в «Фильтрах»), «WhatsApp»
// (строка списка, шапка, поле ответа). Настоящие компоненты рисуются на синтетических данных; проверяется то, что видит человек.
//
//   node --conditions=react-server --experimental-strip-types --test tests/sales-view-details.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { splitPhones } from "../src/components/staff/pipeline-next/split-phones.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const LINK_SHIM = `const React = require("react");
function Link(props) { const { href, prefetch, scroll, replace, children, ...rest } = props; return React.createElement("a", { ...rest, href: String(href) }, children); }
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;`;

const ENTRY = `
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TodayRow } from "@/components/staff/today/TodayRow";
import { LeadCardNext } from "@/components/staff/pipeline-next/LeadCardNext";
import { decisionStages, leadCreatedWord, shownStages, stageFilterMenu } from "@/components/staff/pipeline-next/pipeline-next-model";
import { salesPipelineSteps } from "@/lib/sales-pipeline-steps";
import { PipelineStageList } from "@/components/staff/pipeline-next/PipelineStageList";
import { SectionTabs } from "@/components/kit/SectionTabs";
import { InboxNextRow } from "@/components/staff/inbox-next/InboxNextRow";
import { InboxComposer } from "@/components/staff/inbox/InboxComposer";

const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));
const NOW = "2026-12-09T06:00:00.000Z";
const NUMBER = "Номер +996 ••• 25 62 82";
const request = { key: "lead:1", source: "requests", band: "waiting", title: "Новая заявка", who: { name: NUMBER, href: "/profile?id=1" },
  reason: "нет ответственного · звонок", due: null, since: null, waitingDays: 2, openHref: "/requests?open=lead:1", task: null };
const other = { ...request, key: "lead:2", source: "leads", band: "overdue", title: "Позвонить клиенту", reason: "действие просрочено" };
const lead = (patch = {}) => ({ id: "l1", name: "Звонок +996 ••• 25 62 82", source: "phone_call", stageKey: "new", nextAction: null, nextActionAt: null, isTest: false, createdAt: "2026-12-09T03:07:00.000Z",
  workflow: { currentOwnerDisplayName: "Айжан Примерова", nextActionDueDate: null }, ...patch });
const card = (patch) => render(LeadCardNext, { lead: lead(patch), terminal: false, selected: false, today: "2026-12-09", href: "/pipeline?lead=l1", onOpen: () => {}, dueWord: null });
const row = (patch) => render(PipelineStageList, { leads: [lead(patch)], selectedId: null, showOwner: true, today: "2026-12-09", hrefFor: () => "/pipeline?lead=l1", openLead: () => () => {} });
const steps = salesPipelineSteps().map((step) => ({ key: step.key, title: step.label }));
const tabs = [{ key: "all", label: "Все", count: 9, href: "/list" }, { key: "last", label: "Последняя", count: 5, href: "/list?tab=last" }];
const stageMenu = (focus, truncated) => stageFilterMenu(steps, ["new", "new", "no_answer", "handed_off"].map((stageKey) => lead({ stageKey })), focus, truncated, (stage) => (stage === "all" ? "/pipeline" : "/pipeline?stage=" + stage));
const conversation = { id: "c1", person: "WhatsApp", phone: "+996 ••• 12 46 64", queue: "sales", status: "open", updatedAt: "08.12 12:40", listTime: "08.12", lastMessage: null,
  waitingSince: "08.10 12:40", waitingSinceIso: new Date(Date.now() - 63 * 86_400_000 - 5_000).toISOString(), awaitingReplyFor: "63 дн", href: "/inbox?conversation=c1" };
const composer = { fieldId: "f", value: "Здравствуйте", onChange: () => {}, onSend: () => {}, blocked: false, textareaRef: { current: null } };

process.stdout.write(JSON.stringify({
  todayRequest: render(TodayRow, { item: request, nowIso: NOW }),
  todayOther: render(TodayRow, { item: other, nowIso: NOW }),
  cardBare: card({}), cardAction: card({ nextAction: "Позвонить" }), cardNobody: card({ workflow: { currentOwnerDisplayName: null, nextActionDueDate: null } }),
  created: ["2026-12-09T03:07:00.000Z", "2026-12-08T09:41:00.000Z", "2026-12-07T18:30:00.000Z", "2026-12-07T17:30:00.000Z"].map((at) => leadCreatedWord(at, "2026-12-09")),
  boardEmpty: shownStages(steps, [], "all").map((stage) => stage.key), boardFocus: shownStages(steps, [], "contacting").map((stage) => stage.key),
  boardOld: shownStages(steps, [lead({ stageKey: "contacting" })], "all").map((stage) => stage.key),
  decisionNew: decisionStages(steps, "new").map((stage) => stage.key), decisionOld: decisionStages(steps, "contacting").map((stage) => stage.key),
  rowBare: row({}), rowAction: row({ nextAction: "Позвонить" }),
  tabsPinned: render(SectionTabs, { label: "Разделы", tabs, value: "all", pinnedKey: "last" }),
  stageMenu: stageMenu("no_answer", false), stageMenuCut: stageMenu("all", true),
  chatHealthy: render(InboxNextRow, { conversation, active: false, channelHealthy: true }),
  chatDefault: render(InboxNextRow, { conversation, active: false }),
  chatUnhealthy: render(InboxNextRow, { conversation, active: false, channelHealthy: false }),
  composerLive: render(InboxComposer, composer),
  composerOff: render(InboxComposer, { ...composer, disabled: true, children: "WhatsApp требует проверки — сообщение может не уйти." }),
}));
`;

let rendered = null;
/** Собирает настоящие компоненты и рисует их в отдельном процессе (без условия react-server: `react-dom/server` в нём недоступен). */
async function load() {
  if (rendered) return rendered;
  const dir = mkdtempSync(root(".sales-view-"));
  try {
    writeFileSync(join(dir, "entry.tsx"), ENTRY);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: root("tsconfig.json"), absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      external: ["react", "react-dom", "react-dom/server", "react/jsx-runtime", "next", "next/*", "@opentelemetry/api"],
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{
        name: "sales-view-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
          b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: root(""), loader: "js" }));
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
        },
      }],
    });
    const run = spawnSync(process.execPath, [outfile], { encoding: "utf8", cwd: root(""), maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NODE_OPTIONS: "" } });
    assert.equal(run.status, 0, run.stderr);
    rendered = JSON.parse(run.stdout);
    return rendered;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&#x27;/gu, "'").replace(/\s+/gu, " ").trim();
const NUMBER = "Номер +996 ••• 25 62 82";

test("номер с маской не рвётся посреди цифр: перенос возможен только перед «+»", () => {
  assert.deepEqual(splitPhones(NUMBER), [{ text: "Номер ", phone: false }, { text: "+996 ••• 25 62 82", phone: true }]);
  assert.deepEqual(splitPhones("Эльмира Формова"), [{ text: "Эльмира Формова", phone: false }]);
  assert.deepEqual(splitPhones("Звонок +996 ••• 12 46 64 родителей").map((part) => part.phone), [false, true, false]);
});

test("«Сегодня» → «Ждут вас»: название строки — человек, а не одинаковое «Новая заявка»; слово заявки остаётся в имени ссылки", async () => {
  const { todayRequest: html, todayOther } = await load();
  assert.match(html, /<p title="Номер \+996 ••• 25 62 82"[^>]*>Номер \+996 ••• 25 62 82<\/p>/u, "the person is the row title");
  assert.doesNotMatch(text(html.replace(/aria-label="[^"]*"/gu, "")), /Новая заявка/u, "the repeated word is not on screen");
  assert.match(html, /aria-label="Открыть: Новая заявка — Номер/u, "…but a screen reader still hears it");
  assert.equal(html.split("Номер +996").length - 1, 3, "title text, its tooltip and the link name — and no second copy in the meta line");
  assert.match(text(todayOther), /Позвонить клиенту/u, "other «Сегодня» rows keep their title");
});

test("воронка: карточка, как в amoCRM (25.12.2026), — имя и когда создан, ответственный, действие или «Без действия»; в строке списка этапа «Без действия» не пишется; номер не рвётся", async () => {
  const { cardBare, cardAction, cardNobody, rowBare, rowAction } = await load();
  assert.equal(text(cardBare), "Номер +996 ••• 25 62 82 Сегодня 09:07 Ответственный: Айжан П. Без действия");
  assert.equal(text(cardAction), "Номер +996 ••• 25 62 82 Сегодня 09:07 Ответственный: Айжан П. Позвонить");
  assert.equal(text(cardNobody), "Номер +996 ••• 25 62 82 Сегодня 09:07 Ответственный: Не назначен Без действия");
  assert.match(cardBare, /<span class="whitespace-nowrap">\+996 ••• 25 62 82<\/span>/u, "the number is one unbreakable piece");
  assert.doesNotMatch(text(rowBare), /Без действия|Следующее действие:/u);
  assert.match(rowBare, /<span class="whitespace-nowrap">\+996 ••• 25 62 82<\/span>/u);
  assert.match(text(rowAction), /Следующее действие: Позвонить/u);
});

test("воронка: день создания — по Бишкеку: сегодня и вчера со временем, раньше — дата", async () => {
  const { created } = await load();
  assert.deepEqual(created, ["Сегодня 09:07", "Вчера 15:41", "Вчера 00:30", "07.12.2026"]);
});

test("воронка: прежний этап «Связались» виден, только пока в нём есть лиды или выбран он сам; новым лидам его не предлагают", async () => {
  const { boardEmpty, boardFocus, boardOld, decisionNew, decisionOld } = await load();
  const funnel = ["new", "no_answer", "qualified", "region", "meeting_scheduled", "meeting_completed", "meeting_no_show", "potential", "partnership"];
  const withOld = ["new", "no_answer", "contacting", ...funnel.slice(2)];
  assert.deepEqual(boardEmpty, [...funnel, "handed_off"], "шаги amoCRM по порядку");
  assert.deepEqual(boardFocus, [...withOld, "handed_off"]);
  assert.deepEqual(boardOld, [...withOld, "handed_off"]);
  assert.deepEqual(decisionNew, funnel, "«Переданы» — не выбор: этап ставит передача");
  assert.deepEqual(decisionOld, withOld, "лида со старого этапа можно сохранить, не переводя");
});

test("воронка: этап выбирают в «Фильтрах», как «Активные статусы» в amoCRM (25.12.2026): у каждого этапа число и адрес, «Переданы» последними", async () => {
  const { stageMenu, stageMenuCut } = await load();
  assert.equal(stageMenu.options[0].key, "all", "первый пункт — значение по умолчанию: без него нет чипа");
  assert.deepEqual(stageMenu.options.map((option) => option.key), ["all", "new", "no_answer", "qualified", "region", "meeting_scheduled", "meeting_completed", "meeting_no_show", "potential", "partnership", "handed_off"], "шаги amoCRM по порядку; пустого «Связались» нет");
  assert.deepEqual(stageMenu.options.filter((option) => option.count > 0).map((option) => [option.key, option.count]), [["all", 3], ["new", 2], ["no_answer", 1], ["handed_off", 1]]);
  assert.deepEqual(stageMenu.options.filter((option) => option.selected).map((option) => [option.key, option.href]), [["no_answer", "/pipeline?stage=no_answer"]]);
  assert.equal(stageMenu.options.at(0).href, "/pipeline");
  assert.ok(stageMenuCut.options.every((option) => option.count === null), "чтение обрезано: частичное число не выдаётся за общее");
});

test("ряд вкладок-ссылок листается вбок, а вкладка `pinnedKey` прилипает к правому краю ряда (от 42rem ширины области)", async () => {
  const { tabsPinned } = await load();
  assert.match(tabsPinned, /sticky/u);
});

test("«WhatsApp»: срок ожидания «63 д» в списке только при исправном канале", async () => {
  const { chatHealthy, chatDefault, chatUnhealthy } = await load();
  assert.match(text(chatHealthy), /63 д ждёт ответа 63 дня/u);
  assert.match(chatHealthy, /title="Ждёт ответа с 08\.10 12:40"/u, "полная подпись — подсказкой");
  assert.match(text(chatDefault), /63 д ждёт ответа 63 дня/u, "healthy by default");
  assert.doesNotMatch(text(chatUnhealthy), /ждёт ответа/iu);
});

test("«WhatsApp»: когда канал требует проверки, поле ответа и «Отправить» выключены, черновик остаётся", async () => {
  const { composerLive: live, composerOff: off } = await load();
  const send = /<button[^>]*\sdisabled=""[^>]*data-testid="v3-inbox-send"|<button[^>]*data-testid="v3-inbox-send"[^>]*\sdisabled=""/u;
  assert.doesNotMatch(live, /<textarea[^>]*\sdisabled=""/u);
  assert.doesNotMatch(live, send);
  assert.match(off, /<textarea[^>]*\sdisabled=""/u);
  assert.match(off, send);
  assert.match(off, />Здравствуйте<\/textarea>/u, "the draft is kept");
  assert.match(text(off), /WhatsApp требует проверки/u, "the warning stays");
});
