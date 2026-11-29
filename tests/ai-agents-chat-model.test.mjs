// «ИИ-агенты → Чат» на весь экран (холст «Чат C v2», 28.11.2026): модель чата без React — переключатель агента только из
// агентов роли (правило владельца 27.11.2026: `readAiAgents` → `aiAgentKeysFor`), свои разговоры по дням (часы Бишкека) и
// черновики разговора в ленте. Сотрудники, агенты, разговоры и черновики здесь выдуманы.
//
//   node --conditions=react-server --experimental-strip-types --test tests/ai-agents-chat-model.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

import { AI_AGENT_CATALOG } from "../src/lib/ai-agents/contract.ts";
import { aiAgentKeysFor } from "../src/lib/server/ai-agents/agent-access.ts";
import { aiAgentsListOnly } from "../src/lib/v3/ai-agents-view.ts";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const read = (path) => readFileSync(root(path), "utf8");
const require = createRequire(import.meta.url);
const { makeFixtures } = require("./e2e/ai-agents-next-fixtures.cjs");
const F = makeFixtures(AI_AGENT_CATALOG);

let modelPromise;
/** Модель чата пишет импорты через `@/` (как весь интерфейс): собираем её esbuild с путями tsconfig, без React и сервера. */
function model() {
  modelPromise ??= (async () => {
    const dir = mkdtempSync(join(tmpdir(), "aia-chat-model-"));
    try {
      writeFileSync(join(dir, "entry.ts"), `export * from ${JSON.stringify(root("src/components/staff/ai-agents-next/chat-model.ts"))};`);
      const outfile = join(dir, "out.cjs");
      await build({
        entryPoints: [join(dir, "entry.ts")], outfile, bundle: true, platform: "node", format: "cjs", tsconfig: root("tsconfig.json"),
        absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      });
      return createRequire(root("package.json"))(outfile);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
  return modelPromise;
}

const NOW = "2026-10-22T10:00:00.000Z"; // 16:00 в Бишкеке (UTC+6)
const uuid = (n) => `de5e0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n, startedAt, over = {}) => ({
  id: uuid(n), status: "completed", startedAt, endedAt: startedAt, durationSeconds: 10, promptPreview: `Поручение ${n}`, summary: "Итог",
  errorCode: null, errorMessage: null, costCents: 5, actionsCount: 1, sendAuthority: false, ...over,
});
const draft = (n, runId, createdAt, over = {}) => ({
  id: `dr-${n}`, agentKey: "sales", runId, channel: "whatsapp", status: "pending", text: `Черновик ${n}`, editedText: null, targetLabel: `Клиент Синтетический ${n}`,
  conversationId: null, studentCaseId: null, leadId: null, reason: null, failureCode: null, sourceMessage: null, createdAt, expiresAt: "2026-10-25T00:00:00.000Z",
  decidedByName: null, decidedAt: null, sentAt: null, sentByAgent: false, ...over,
});

test("разговоры по дням: «Сегодня», «Вчера», «Ранее» — по часам Бишкека, порядок строк прежний, пустых групп нет", async () => {
  const { conversationDayGroups } = await model();
  const rows = [
    row(1, "2026-10-22T09:00:00.000Z"),
    row(2, "2026-10-21T19:30:00.000Z"), // 01:30 22 октября в Бишкеке — ещё «Сегодня», хотя по UTC вчера
    row(3, "2026-10-21T17:30:00.000Z"), // 23:30 21 октября в Бишкеке — «Вчера»
    row(4, "2026-10-19T08:00:00.000Z"),
    row(5, "не время"),
  ];
  const groups = conversationDayGroups(rows, NOW);
  assert.deepEqual(groups.map((group) => [group.label, group.rows.map((one) => one.id)]), [
    ["Сегодня", [uuid(1), uuid(2)]],
    ["Вчера", [uuid(3)]],
    ["Ранее", [uuid(4), uuid(5)]],
  ]);
  assert.deepEqual(conversationDayGroups([row(6, "2026-10-12T08:00:00.000Z")], NOW).map((group) => group.label), ["Ранее"], "пустых «Сегодня» и «Вчера» нет");
  assert.deepEqual(conversationDayGroups([], NOW), []);
  // Разговор, начатый во вкладке по часам браузера чуть «впереди» сервера, — тоже сегодня.
  assert.equal(conversationDayGroups([row(7, "2026-10-22T10:00:05.000Z")], NOW)[0].label, "Сегодня");
});

test("черновики в чате: только своих разговоров и открытого по ссылке, без повторов, старые выше", async () => {
  const { chatDraftsFor } = await model();
  const listed = [
    draft(1, uuid(1), "2026-10-22T09:10:00.000Z"),
    draft(2, uuid(9), "2026-10-22T09:05:00.000Z"), // чужой разговор (запуск по заявке или чужое поручение)
    draft(3, null, "2026-10-22T09:00:00.000Z"), // без запуска
    draft(4, uuid(2), "2026-10-22T08:00:00.000Z"),
  ];
  const opened = [draft(1, uuid(1), "2026-10-22T09:10:00.000Z"), draft(5, uuid(3), "2026-10-22T07:00:00.000Z")];
  const shown = chatDraftsFor(listed, opened, new Set([uuid(1), uuid(2), uuid(3)]));
  assert.deepEqual(shown.map((one) => one.id), ["dr-5", "dr-4", "dr-1"], "только разговоры сотрудника и открытый; по времени");
  assert.deepEqual(chatDraftsFor(listed, [], new Set()), [], "своих разговоров нет — черновиков в чате нет");
});

test("место черновика в ленте: после ответа того хода, в котором он появился; новее всех ответов — после последнего; ответа нет — в конце", async () => {
  const { draftSlots, DRAFTS_AT_END } = await model();
  const blocks = [
    { id: "u1", at: "2026-10-22T09:00:00.000Z", kind: "user", text: "Кому не ответили?" },
    { id: "a1", at: "2026-10-22T09:02:00.000Z", kind: "agent", text: "Двое." },
    { id: "u2", at: "2026-10-22T09:10:00.000Z", kind: "user", text: "А вчера?" },
    { id: "a2", at: "2026-10-22T09:12:00.000Z", kind: "agent", text: "Один." },
  ];
  const slots = draftSlots(blocks, [
    draft(1, uuid(1), "2026-10-22T09:01:00.000Z"),
    draft(2, uuid(1), "2026-10-22T09:11:00.000Z"),
    draft(3, uuid(1), "2026-10-22T09:30:00.000Z"),
  ]);
  assert.deepEqual([...slots.entries()].map(([slot, drafts]) => [slot, drafts.map((one) => one.id)]), [[1, ["dr-1"]], [3, ["dr-2", "dr-3"]]]);
  const waiting = draftSlots(blocks.slice(0, 1), [draft(4, uuid(1), "2026-10-22T09:01:00.000Z")]);
  assert.deepEqual([...waiting.keys()], [DRAFTS_AT_END], "агент ещё не ответил — черновик в конце ленты");
});

test("переключатель агента: только агенты роли с правилами, в порядке каталога, со словом состояния; ссылка — в чат агента", async () => {
  const { chatAgentOptions } = await model();
  const hasDefault = Object.fromEntries(AI_AGENT_CATALOG.map((entry) => [entry.key, false]));
  const options = (actor) => chatAgentOptions(aiAgentsListOnly(F.LIST, aiAgentKeysFor(actor)), { runtimeConfigured: true, preview: false, hasDefault });
  const ADMIN = { systemRole: "admin", presentationRole: null, permissionKeys: [], assignments: [] };
  const scope = (kind, key) => ({ id: uuid(50), roleId: uuid(51), label: "Роль синтетическая", bundleId: uuid(52), bundleVersion: 1, scope: { kind, key, resourceKind: null } });
  const SALES = { systemRole: "staff", presentationRole: null, permissionKeys: ["ai.agent.use", "lead.read", "lead.sales.workflow.manage"], assignments: [scope("own", null)] };
  const CURATOR_CN = { systemRole: "staff", presentationRole: null, permissionKeys: ["ai.agent.use", "case.read.full", "profile.read.full"], assignments: [scope("direction", "CN")] };
  const PREVIEW_SALES = { ...ADMIN, presentationRole: "sales" };

  const admin = options(ADMIN);
  const catalogOrder = AI_AGENT_CATALOG.map((entry) => entry.key).filter((key) => admin.some((option) => option.key === key));
  assert.deepEqual(admin.map((option) => option.key), catalogOrder, "порядок каталога");
  assert.ok(admin.some((option) => option.key === "director"), "администратор — все, в том числе «Директор / Аналитик»");
  assert.ok(!admin.some((option) => ["curator-eu", "curator-ae", "curator-tr"].includes(option.key)), "агентов без правил в переключателе нет");
  assert.deepEqual(admin.find((option) => option.key === "sales"), {
    key: "sales", title: "Продажи (Closer)", glyph: { kind: "chat" }, status: admin.find((option) => option.key === "sales").status, href: "/ai-agents/sales",
  });
  assert.equal(admin.find((option) => option.key === "curator-cn").status?.word, "Ошибка", "состояние — словом, как на хабе");
  assert.deepEqual(options(SALES).map((option) => option.key), ["sales"], "продажник — только «Продажи (Closer)»: переключать некого");
  assert.deepEqual(options(PREVIEW_SALES).map((option) => option.key), ["sales"], "просмотр роли «Продажи» — то же");
  assert.deepEqual(options(CURATOR_CN).map((option) => option.key), ["curator-cn"], "куратор Китая — только свой куратор");
});

test("исходники: чат берёт агентов из чтения роли, чужой агент уводит на хаб до чтений, нельзя дать задачу — «Обзор»", () => {
  const page = read("src/app/(staff)/ai-agents/[key]/page.tsx");
  assert.ok(page.indexOf("if (!aiAgentAllowedFor(actor, key)) redirect(AI_AGENTS_HUB_HREF);") < page.indexOf("await readAiAgent(actor, key)"), "правило роли — до любого чтения агента");
  assert.match(page, /chat \|\| tab === "drafts" \? readAiAgents\(actor\) : Promise\.resolve\(null\)/u, "переключатель (чат) и «Ещё N у других агентов» («На одобрение») — из `readAiAgents` (агенты роли)");
  assert.match(page, /chatAgentOptions\(agentsRead\.data,/u);
  assert.match(page, /route\.tab === "command" && query\.tab === undefined && !route\.runId[\s\S]{0,260}if \(!forRole\.canRun\) redirect\(aiAgentHref\(key, \{ tab: "overview" \}\)\);/u, "без `?tab=` — «Обзор», если задачу дать нельзя");
  assert.match(page, /agentGate\(\{ detail, canEdit, preview: false,/u, "просмотр роли считается как сама роль");
  const source = read("src/lib/v3/ai-agents-source.ts");
  assert.match(source, /aiAgentsListOnly\(list\.data, aiAgentKeysFor\(actor\)\)/u, "`readAiAgents` отдаёт только агентов роли");
  const switcher = read("src/components/staff/ai-agents-next/NextChatSwitcher.tsx");
  assert.match(switcher, /if \(!options\.some\(\(option\) => option\.key !== current\.key\)\)/u, "агент роли один — меню нет");
});

test("исходники (ревью 29.11): загрузка чата без меню, одна строка хода, черновики по ?run=, пилюли примеров, фокус после «Нового чата»", () => {
  // Смена агента в чате: заготовка загрузки по адресу «Чата» — та же метка полноэкранного чата, меню CRM на миг не появляется.
  const loading = read("src/components/staff/ai-agents-next/NextChatLoading.tsx");
  assert.match(loading, /if \(!isAiAgentChatRoute\(pathname, tab\)\) return page;/u, "другие вкладки — прежняя заготовка страницы");
  assert.match(loading, /<main data-testid="v3-ai-agent-loading" data-aia-full="" aria-busy="true"/u);
  assert.match(read("src/app/(staff)/ai-agents/[key]/loading.tsx"), /<NextChatLoading\s+page=\{\(\s*<PageShell title="ИИ-агенты" testId="v3-ai-agent-loading">/u);
  // Пока агент работает, ход идущего оборота — одна строка внизу, без второй «Ход работы · шаг N · …».
  assert.match(read("src/components/staff/ai-agents-next/NextChatThread.tsx"), /const live = working && index > lastUser;\s*if \(live && tail\) return null;/u);
  // Черновики открытого разговора сервер берёт из запуска по `?run=`: адрес уточняется до перечитывания страницы.
  assert.match(read("src/components/staff/ai-agents/CommandWorkspace.tsx"), /function draftsChanged\(\) \{\s*if \(activeId\) replaceUrl\(aiAgentHref\(agentKey, \{ tab: "command", run: activeId \}\)\);\s*onDraftsChanged\?\.\(\);/u);
  // Пилюлю рисует внутренний span: `rounded-full` на самой кнопке набора проигрывает её `rounded-ctl`.
  const starters = read("src/components/staff/ai-agents-next/NextChatStarters.tsx");
  assert.doesNotMatch(starters, /<Button[^>]*className="[^"]*rounded-full/u);
  assert.match(starters, /<span\s+className=\{cn\(\s*"inline-flex items-center rounded-full border border-border bg-surface/u);
  // «Новый чат» из меню: фокус остаётся в поле нового чата, а не возвращается на кнопку меню.
  assert.match(read("src/components/staff/ai-agents-next/NextChatHeader.tsx"), /onCloseAutoFocus=\{\(event\) => \{ if \(toField\.current\) \{ toField\.current = false; event\.preventDefault\(\); \} \}\}/u);
});
