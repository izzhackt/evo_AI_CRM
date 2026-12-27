// «Рассылка» из «Воронки продаж»: выбор людей, что видит администратор и чего не видит никто другой. Проверяется поведение:
// чистые помощники напрямую, виджеты — настоящей разметкой из настоящих компонентов (сборка esbuild, отдельный node-процесс;
// серверные действия заменены пустышками). Все имена и числа выдуманы.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

import {
  boardExtra,
  columnPickState,
  EMPTY_SELECTION,
  pickedByStage,
  removeLead,
  requestFor,
  sendBlocker,
  sendingDays,
  shownBroadcast,
  skippedCounts,
  toggleColumn,
  toggleLead,
} from "../src/components/staff/pipeline-next/broadcast/broadcast-model.ts";
import { FUNNEL_BROADCAST_HOLD_REASONS, FUNNEL_BROADCAST_RECIPIENT_STATUSES } from "../src/lib/v3/funnel-broadcast-contract.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const person = (id, stageKey = "lead_assigned") => ({ id, name: `Клиент ${id}`, stageKey });
const STAGES = [{ key: "lead_assigned", title: "Лид распределён" }, { key: "no_answer", title: "Недозвон" }];

/* ---------------------------------------------------------------- выбор */

test("галочка колонки: выбирает всех, кому можно писать, и помнит тех, кому нельзя; повторное нажатие снимает колонку", () => {
  const leads = [person("a"), person("b"), person("c")];
  const eligible = new Set(["a", "b"]);
  assert.equal(columnPickState(leads, eligible, EMPTY_SELECTION), "none");
  assert.equal(columnPickState([person("c")], eligible, EMPTY_SELECTION), "empty");

  const all = toggleColumn(EMPTY_SELECTION, leads, eligible);
  assert.deepEqual([...all.picked.keys()], ["a", "b"]);
  assert.equal(columnPickState(leads, eligible, all), "all");
  assert.deepEqual(skippedCounts(all), { waiting: 0, silent: 1 });
  assert.deepEqual(skippedCounts(toggleColumn(EMPTY_SELECTION, leads, eligible, new Set(["c"]))), { waiting: 1, silent: 0 },
    "клиент, который ждёт ответа, в выбор не попадает");

  const one = toggleLead(all, person("a"));
  assert.equal(columnPickState(leads, eligible, one), "some");
  assert.deepEqual([...toggleColumn(one, leads, eligible).picked.keys()].sort(), ["a", "b"], "выбраны не все — выбрать всех");

  const none = toggleColumn(all, leads, eligible);
  assert.equal(none.picked.size, 0);
  assert.deepEqual(skippedCounts(none), { waiting: 0, silent: 0 });
  assert.equal(none.skipped.size, 0);
});

test("кому не уйдёт, считается только по колонкам, где кто-то выбран; «по колонкам» идёт в порядке доски", () => {
  let selection = toggleColumn(EMPTY_SELECTION, [person("a", "no_answer"), person("b", "no_answer")], new Set(["a"]));
  selection = toggleColumn(selection, [person("c"), person("d")], new Set(["c"]), new Set(["d"]));
  assert.deepEqual(skippedCounts(selection), { waiting: 1, silent: 1 });
  assert.deepEqual(pickedByStage(selection, STAGES), [{ title: "Лид распределён", count: 1 }, { title: "Недозвон", count: 1 }]);
  selection = removeLead(selection, "a");
  assert.deepEqual(skippedCounts(selection), { waiting: 1, silent: 0 }, "из «Недозвона» никого не осталось — его «не писали» не считаются");
  assert.deepEqual(pickedByStage(selection, STAGES), [{ title: "Лид распределён", count: 1 }]);
  assert.equal(removeLead(selection, "нет такого"), selection);
});

test("срок отправки: сегодняшний остаток лимита, потом по лимиту в день", () => {
  assert.equal(sendingDays(0, 50, 0), 0);
  assert.equal(sendingDays(10, 50, 0), 1);
  assert.equal(sendingDays(60, 50, 0), 2);
  assert.equal(sendingDays(100, 50, 40), 3);
  assert.equal(sendingDays(10, 50, 50), 1, "сегодня лимит кончился — уйдёт за один день, с завтра");
  assert.equal(sendingDays(3, 0, 0), 3, "нулевой лимит не делит на ноль");
});

test("один requestId на один черновик: тот же текст тем же людям повторяет id, любое изменение берёт новый", () => {
  let next = 0;
  const makeId = () => `id-${++next}`;
  const first = requestFor(null, ["a", "b"], "Привет", makeId);
  assert.equal(requestFor(first, ["b", "a"], "Привет", makeId).id, first.id, "порядок людей не важен");
  assert.notEqual(requestFor(first, ["a"], "Привет", makeId).id, first.id);
  assert.notEqual(requestFor(first, ["a", "b"], "Привет!", makeId).id, first.id);
});

test("запуск: нельзя без состояния, при выключенном выключателе, без отправщика и пока идёт или стоит на паузе другая", () => {
  const state = { enabled: true, senderOnline: true, broadcast: null };
  assert.equal(sendBlocker(null), "loading");
  assert.equal(sendBlocker({ ...state, enabled: false }), "disabled");
  assert.equal(sendBlocker({ ...state, senderOnline: false }), "sender_offline");
  assert.equal(sendBlocker({ ...state, broadcast: { status: "running" } }), "busy");
  assert.equal(sendBlocker({ ...state, broadcast: { status: "paused" } }), "busy");
  for (const status of ["stopped", "finished"]) assert.equal(sendBlocker({ ...state, broadcast: { status } }), null, status);
  assert.equal(sendBlocker(state), null);
});

test("закончившаяся рассылка после «Закрыть» не показывается, идущая — всегда; доска отдаёт высоту полосам", () => {
  const finished = { id: "one", status: "finished" };
  assert.equal(shownBroadcast(finished, "one"), null);
  assert.equal(shownBroadcast(finished, "two"), finished);
  const running = { id: "one", status: "running" };
  assert.equal(shownBroadcast(running, "one"), running);
  assert.equal(shownBroadcast(null, null), null);
  assert.equal(boardExtra({ strip: false, bar: false }), "0rem");
  assert.notEqual(boardExtra({ strip: true, bar: false }), "0rem");
  assert.notEqual(boardExtra({ strip: true, bar: true }), boardExtra({ strip: true, bar: false }));
});

/* ---------------------------------------------------------------- слова и разметка */

const ENTRY = `
import { renderToStaticMarkup } from "react-dom/server";
import { BroadcastBar } from "@/components/staff/pipeline-next/broadcast/BroadcastBar";
import { BroadcastButton } from "@/components/staff/pipeline-next/broadcast/BroadcastButton";
import { BroadcastCardMark, BroadcastPick } from "@/components/staff/pipeline-next/broadcast/BroadcastCardParts";
import { BroadcastColumnNote, BroadcastColumnPick, BroadcastStageRow } from "@/components/staff/pipeline-next/broadcast/BroadcastColumnParts";
import { BroadcastContext } from "@/components/staff/pipeline-next/broadcast/broadcast-context";
import { BroadcastPanel, BroadcastPanelBody, BroadcastPanelFooter } from "@/components/staff/pipeline-next/broadcast/BroadcastPanel";
import { BroadcastProvider } from "@/components/staff/pipeline-next/broadcast/BroadcastProvider";
import { BroadcastStrip } from "@/components/staff/pipeline-next/broadcast/BroadcastStrip";
import * as words from "@/components/staff/pipeline-next/broadcast/broadcast-words";

const lead = (id, name, stageKey = "lead_assigned") => ({ id, name, phone: "", stageKey, workflow: {} });
const noop = () => {};
const RECIPIENT = { sent: { status: "sent", replied: false }, replied: { status: "sent", replied: true }, failed: { status: "failed", replied: false } };
const STATE = { enabled: true, senderOnline: true, channelReady: true, dailyLimit: 50, sentToday: 0, windowStartHour: 9, windowEndHour: 20, broadcast: null };
const running = (over = {}) => ({ id: "b1", status: "running", holdReason: null, text: "Здравствуйте! Напоминаем о консультации по поступлению в этом году",
  createdAt: "2026-01-01T00:00:00Z", total: 10, replied: 1, counts: { queued: 7, sending: 0, sent: 3, failed: 0, unknown: 0, skipped: 0 }, recipients: [], ...over });

function value({ run = {}, picks = {} } = {}) {
  return {
    stages: [{ key: "lead_assigned", title: "Лид распределён" }, { key: "no_answer", title: "Недозвон" }],
    run: { state: STATE, failed: false, current: null, recipients: new Map(), error: null, busy: false, refresh: noop, control: noop, enable: noop, disable: noop, dismiss: noop, ...run },
    picks: { picking: false, eligibility: { status: "ready", ids: new Set(), waiting: new Set() }, selection: { picked: new Map(), skipped: new Map() }, text: "", panelOpen: false,
      setText: noop, retry: noop, start: noop, stop: noop, toggle: noop, toggleColumn: noop, remove: noop, clear: noop, openPanel: noop, closePanel: noop, requestId: () => "id", ...picks },
  };
}
const render = (over, node) => renderToStaticMarkup(over === null ? node : <BroadcastContext.Provider value={value(over)}>{node}</BroadcastContext.Provider>);

const anna = lead("a", "Анна");
const boris = lead("b", "Борис");
const picked = (...people) => new Map(people.map((p) => [p.id, { id: p.id, name: p.name, stageKey: p.stageKey }]));
const skippedMap = (...entries) => new Map(entries.map(([id, waiting]) => [id, { stageKey: "lead_assigned", waiting }]));
const picking = { picking: true, eligibility: { status: "ready", ids: new Set(["a"]), waiting: new Set(["w"]) },
  selection: { picked: picked(anna), skipped: skippedMap(["b", false], ["w", true]) } };
const many = picked(...["Анна", "Борис", "Вера", "Гульнара", "Дмитрий", "Елена"].map((name, i) => lead("m" + i, name, i < 4 ? "lead_assigned" : "no_answer")));
const scenarios = {
  outside: render(null, <><BroadcastButton /><BroadcastPick lead={anna}><a>Анна</a></BroadcastPick><BroadcastCardMark leadId="a" />
    <BroadcastColumnPick title="Лид распределён" leads={[anna]}><h2>Лид распределён</h2></BroadcastColumnPick>
    <BroadcastColumnNote leads={[anna]}><p>1 лид</p></BroadcastColumnNote><BroadcastStageRow title="Лид распределён" leads={[anna]} />
    <BroadcastBar /><BroadcastStrip /><BroadcastPanel /></>),
  providerOff: render(null, <BroadcastProvider enabled={false} stages={[]}><BroadcastButton /><p>доска</p></BroadcastProvider>),
  providerOn: render(null, <BroadcastProvider enabled stages={[]}><BroadcastButton /></BroadcastProvider>),
  idle: render({}, <><BroadcastButton /><BroadcastPick lead={anna}><a>Анна</a></BroadcastPick><BroadcastCardMark leadId="a" /><BroadcastBar /><BroadcastStrip /></>),
  pickA: render({ picks: picking }, <BroadcastPick lead={anna}><a>Анна</a></BroadcastPick>),
  pickB: render({ picks: picking }, <BroadcastPick lead={boris}><a>Борис</a></BroadcastPick>),
  markA: render({ picks: picking }, <BroadcastCardMark leadId="a" />),
  markB: render({ picks: picking }, <BroadcastCardMark leadId="b" />),
  markW: render({ picks: picking }, <BroadcastCardMark leadId="w" />),
  column: render({ picks: picking }, <><BroadcastColumnPick title="Лид распределён" leads={[anna, boris]}><h2>Лид распределён</h2></BroadcastColumnPick>
    <BroadcastColumnNote leads={[anna, boris]} /><BroadcastColumnNote leads={null} /></>),
  stageRow: render({ picks: picking }, <BroadcastStageRow title="Недозвон" leads={[anna]} />),
  bar: render({ picks: picking }, <BroadcastBar />),
  barEmpty: render({ picks: { picking: true } }, <BroadcastBar />),
  barFailed: render({ picks: { picking: true, eligibility: { status: "failed", ids: new Set(), waiting: new Set() } } }, <BroadcastBar />),
  chips: ["sent", "replied", "failed"].map((key) => render({ run: { recipients: new Map([["a", { leadId: "a", ...RECIPIENT[key] }]]) } }, <BroadcastCardMark leadId="a" />)),
  stripRunning: render({ run: { current: running({ holdReason: "outside_hours" }) } }, <BroadcastStrip />),
  stripPaused: render({ run: { current: running({ status: "paused", holdReason: "failures" }) } }, <BroadcastStrip />),
  stripSwitchedOff: render({ run: { state: { ...STATE, enabled: false }, current: running({ status: "paused", holdReason: "switch_off" }) } }, <BroadcastStrip />),
  stripFinished: render({ run: { current: running({ status: "finished", counts: { queued: 0, sending: 0, sent: 7, failed: 1, unknown: 1, skipped: 1 } }) } }, <BroadcastStrip />),
  panel: render({ picks: { selection: { picked: many, skipped: skippedMap(["x", false]) }, text: "Здравствуйте!\\nВторая строка" } },
    <><BroadcastPanelBody onMenuChange={noop} /><BroadcastPanelFooter /></>),
  panelOff: render({ run: { state: { ...STATE, enabled: false, senderOnline: false, channelReady: false } }, picks: { selection: { picked: picked(anna), skipped: new Map() } } },
    <><BroadcastPanelBody onMenuChange={noop} /><BroadcastPanelFooter /></>),
  panelLoading: render({ run: { state: null } }, <BroadcastPanelBody onMenuChange={noop} />),
};

const reasons = ${JSON.stringify(FUNNEL_BROADCAST_HOLD_REASONS)};
const statuses = ${JSON.stringify(FUNNEL_BROADCAST_RECIPIENT_STATUSES)};
process.stdout.write(JSON.stringify({
  scenarios,
  hold: Object.fromEntries(reasons.map((reason) => [reason, words.holdWords(reason, { ...STATE, enabled: reason !== "switch_off" })])),
  switchedOnAgain: words.holdWords("switch_off", STATE),
  chips: statuses.map((status) => words.recipientChip({ status, replied: false }).label),
  repliedChip: words.recipientChip({ status: "failed", replied: true }).label,
  titles: ["running", "paused", "stopped", "finished"].map((status) => words.stripTitle({ status, text: "Короткий\\nтекст" })),
  excerpt: words.excerpt("я".repeat(100)),
  paceEmpty: words.paceLine(null, 0),
  refused: ["   ", "📎 прайс.pdf", "я".repeat(3001)].map(words.textRefusal),
}));
`;

/** Серверные действия в проверке разметки не зовутся: пустышки вместо них и вместо всего серверного графа. */
const stubActions = {
  name: "stub-server-actions",
  setup(build) {
    build.onResolve({ filter: /(funnel-broadcast-actions|inbox-quick-replies-actions)$/ }, (args) => ({ path: args.path, namespace: "stub" }));
    build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: ["readFunnelBroadcastStateAction", "readFunnelBroadcastEligibilityAction", "createFunnelBroadcastAction",
        "controlFunnelBroadcastAction", "setFunnelBroadcastEnabledAction", "loadQuickRepliesAction"]
        .map((name) => `export const ${name} = async () => { throw new Error("stub"); };`).join("\n"),
    }));
  },
};

async function renderAll() {
  const dir = mkdtempSync(root(".broadcast-test-"));
  try {
    await esbuild.build({
      stdin: { contents: ENTRY, resolveDir: root("."), loader: "tsx" },
      outfile: `${dir}/render.cjs`, bundle: true, platform: "node", format: "cjs", jsx: "automatic", tsconfig: root("tsconfig.json"),
      external: ["react", "react-dom", "react-dom/server", "react/jsx-runtime", "next", "next/*", "@opentelemetry/api"],
      plugins: [stubActions], logLevel: "silent",
    });
    const run = spawnSync(process.execPath, [`${dir}/render.cjs`], { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "" } });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const out = await renderAll();
const html = out.scenarios;
const text = (markup) => markup.replace(/<!--[\s\S]*?-->/gu, "").replace(/<[^>]+>/gu, " ").replace(/&quot;/gu, '"').replace(/\s+/gu, " ").trim();
const tag = (markup, testId) => new RegExp(`<[a-z]+[^>]*data-testid="${testId}"[^>]*>`, "u").exec(markup)?.[0] ?? "";

test("без администратора и вне доски рассылки нет: остаётся прежняя разметка карточек и колонок", () => {
  assert.equal(html.outside, '<a>Анна</a><h2>Лид распределён</h2><p>1 лид</p>');
  assert.equal(html.providerOff, "<p>доска</p>");
  assert.equal(text(html.providerOn), "Рассылка", "у администратора — кнопка в шапке");
  assert.match(text(html.idle), /^Рассылка Анна$/u, "вне режима выбора — кнопка и сама карточка");
});

test("режим выбора: галочка только тем, кому уйдёт; остальным — почему нет («Клиент не писал», «Ждёт ответа»)", () => {
  const a = tag(html.pickA, "v3-broadcast-pick");
  assert.match(a, /aria-checked="true"/u);
  assert.match(a, /aria-label="Выбрать: Анна"/u);
  assert.doesNotMatch(a, / disabled=""/u);
  const b = tag(html.pickB, "v3-broadcast-pick");
  assert.match(b, /aria-checked="false"/u);
  assert.match(b, /disabled=""/u);
  assert.equal(html.markA, "");
  assert.equal(text(html.markB), "Клиент не писал");
  assert.equal(text(html.markW), "Ждёт ответа");
  const column = tag(html.column, "v3-broadcast-column-pick");
  assert.match(column, /aria-checked="true"/u, "все, кому можно, выбраны");
  assert.match(column, /aria-label="Выбрать всю колонку «Лид распределён»"/u);
  assert.match(text(html.column), /можно 1 из 2 .*сначала взять себе/u);
  assert.match(text(html.stageRow), /^Весь этап: можно 1 из 1$/u);
});

test("нижняя полоса: счёт, кому не отправить, «Написать» доступна только с выбранными", () => {
  assert.match(text(html.bar), /Выбрано: 1 .*Не уйдёт: ждут ответа 1, не писали 1 .*Снять выбор .*Написать/u);
  assert.doesNotMatch(tag(html.bar, "v3-broadcast-write"), / disabled=""/u);
  assert.match(tag(html.barEmpty, "v3-broadcast-write"), /disabled=""/u);
  assert.doesNotMatch(text(html.barEmpty), /Снять выбор/u);
  assert.match(text(html.barFailed), /Не получилось проверить, кому можно писать\. Повторить/u);
});

test("полоса хода: идёт — пауза и стоп, на паузе — продолжить, закончена — закрыть; причина простыми словами", () => {
  assert.match(text(html.stripRunning), /Идёт рассылка «Здравствуйте![^»]*…» отправлено 3 из 10 · ответы: 1 Отправляем с 9:00 до 20:00\./u);
  assert.match(text(html.stripRunning), /Пауза Остановить/u);
  assert.match(text(html.stripPaused), /Рассылка на паузе .*Несколько сообщений подряд не ушли\. .*Продолжить Остановить/u);
  assert.doesNotMatch(text(html.stripPaused), /Пауза(?! )/u);
  assert.match(text(html.stripSwitchedOff), /Рассылки выключены\. .*Включить рассылки Остановить/u);
  assert.doesNotMatch(text(html.stripSwitchedOff), /Продолжить/u);
  assert.match(text(html.stripFinished), /Рассылка закончена отправлено 7 из 10 · ответы: 1 не отправлено: 1 без подтверждения: 1 пропущено: 1 Закрыть/u);
  assert.doesNotMatch(text(html.stripFinished), /Остановить|Пауза|Продолжить/u);
});

test("карточки получателей: состояние словом, ответ клиента важнее", () => {
  assert.deepEqual(html.chips.map(text), ["отправлено", "есть ответ", "не отправлено"]);
  assert.deepEqual(out.chips, ["в очереди", "отправляется", "отправлено", "не отправлено", "без подтверждения", "пропущено"]);
  assert.equal(out.repliedChip, "есть ответ");
});

test("панель: кому, первые имена и «и ещё N», текст как увидит клиент, срок, «Отправить N людям»", () => {
  const panel = text(html.panel);
  assert.match(panel, /Кому: 6 человек Лид распределён: 4 · Недозвон: 2 Не уйдёт: не писали 1\./u);
  assert.match(panel, /Анна .*Борис .*Вера .*Гульнара .*и ещё 2/u);
  assert.doesNotMatch(panel, /Дмитрий|Елена/u);
  assert.match(panel, /Так увидит клиент Здравствуйте! Вторая строка/u);
  assert.match(panel, /По одному, с паузой 1–2 минуты, не больше 50 в день, с 9:00 до 20:00\. Уйдёт за 1 дн\./u);
  assert.doesNotMatch(html.panel, /(?:bg|text)-warn\b/u, "всё готово к отправке — предупреждений на панели нет");
  assert.match(panel, /Выключить рассылки/u, "включённые рассылки можно выключить");
  assert.match(panel, /Отмена Отправить 6 людям$/u);
  assert.match(html.panel, /aria-label="Убрать: Анна"/u);
  assert.doesNotMatch(tag(html.panel, "v3-broadcast-send"), / disabled=""/u);
});

test("панель: выключенные рассылки и молчащий отправщик названы, отправить нельзя", () => {
  const panel = text(html.panelOff);
  assert.match(panel, /Рассылки выключены\. Включить рассылки Отправщик на сервере не запущен\. Номер WhatsApp сейчас не готов\./u);
  assert.match(panel, /Отправить 1 человеку$/u);
  assert.doesNotMatch(panel, /Выключить рассылки/u, "выключенные второй раз не выключают");
  assert.match(tag(html.panelOff, "v3-broadcast-send"), /disabled=""/u);
  assert.match(text(html.panelLoading), /^Проверяем…/u);
});

test("слова: у каждой причины простоя свои, кроме паузы и стопа самого администратора", () => {
  assert.equal(out.hold.admin, null);
  assert.equal(out.switchedOnAgain, null, "пауза из-за выключателя: после включения о нём не говорим");
  assert.deepEqual(out.refused, [
    "Выберите быстрый ответ или напишите текст.",
    "Уберите «📎» в начале: рассылка отправляет только текст.",
    "Сообщение длиннее 3000 знаков.",
  ], "у каждой причины отказа — свои слова");
  for (const reason of FUNNEL_BROADCAST_HOLD_REASONS.filter((code) => code !== "admin")) {
    assert.ok(out.hold[reason]?.text, reason);
    assert.ok(!out.hold[reason].text.includes(reason), `${reason}: кода на экране нет`);
  }
  assert.deepEqual(out.titles, ["Идёт рассылка «Короткий текст»", "Рассылка на паузе", "Рассылка остановлена", "Рассылка закончена"]);
  assert.equal(out.excerpt.length, 40);
  assert.ok(out.excerpt.endsWith("…"));
  assert.doesNotMatch(out.paceEmpty, /Уйдёт/u, "никого не выбрано — срока нет");
});

test("красная кнопка на странице одна — «Добавить лида»: в рассылке сплошного красного нет", () => {
  const all = Object.values(html).flat().join("");
  assert.doesNotMatch(all, /\bbg-(?:primary|accent)(?![-\w])/u);
});
