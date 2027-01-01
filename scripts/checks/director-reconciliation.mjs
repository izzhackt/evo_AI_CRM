#!/usr/bin/env node
// Сверка «Аналитика» с экранами CRM (director_reconciliation, план исправлений агентов, 5.2 п. 7).
//
// На одной выдуманной базе зовёт инструменты агента «Директор» тем же обработчиком, что приложение (executeAiAgentTool),
// и функции экранов с расчётами самих экранов и сравнивает числа. Расхождение — выход 1 и список. Всё идёт одной
// транзакцией с ROLLBACK: база после проверки не меняется.
//
//   node --experimental-strip-types scripts/checks/director-reconciliation.mjs --container <name> --database <db> [--dump]
//
// Что сверять, лежит в director-reconciliation/rows.mjs: новый инструмент — одна строка там; данные — seed.sql рядом. Только встроенные модули
// node: идёт в задании «Migration boundary» без `npm ci`.

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";

// Загрузка кода приложения без сборки: `server-only` — пометка Next (здесь пустой модуль, пакета в задании нет),
// `@/…` — псевдоним src из tsconfig.
register(`data:text/javascript,${encodeURIComponent(`
  import { existsSync, statSync } from "node:fs";
  let src;
  export const initialize = (data) => { src = data.src; };
  export const resolve = (specifier, context, next) => {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    if (!specifier.startsWith("@/")) return next(specifier, context);
    const base = new URL(specifier.slice(2), src).href;
    const found = ["", ".ts", ".tsx", "/index.ts"].map((end) => new URL(base + end))
      .find((url) => existsSync(url) && statSync(url).isFile());
    return next(found?.href ?? base, context);
  };
`)}`, { data: { src: new URL("../../src/", import.meta.url).href } });

const MARK = "RECON ";

const sqlText = (value) => `'${String(value).replaceAll("'", "''")}'`;

/** Аргументы функции базы в SQL: тип приводится явно, чтобы выбрать ту же перегрузку, что и PostgREST. */
export function sqlCall(rpc, args) {
  const parts = Object.entries(args).map(([name, value]) => {
    if (value === null) return `${name} => NULL`;
    if (typeof value === "object") return `${name} => ${sqlText(JSON.stringify(value))}::jsonb`;
    return `${name} => ${sqlText(value)}`;
  });
  return `platform.${rpc}(${parts.join(", ")})`;
}

/** Обработчик инструмента приложения с базой, которую заменяет `answer(rpc, args)`. */
async function runTool(app, org, tool, args, answer) {
  const def = app.tools.find((item) => item.name === tool);
  if (!def) throw new Error(`Инструмента ${tool} нет в реестре`);
  const client = {
    schema: () => ({
      rpc: async (name, rpcArgs) => (name === app.scopeCheck
        ? { data: { scoped: false, allowed: true, reason: null }, error: null }
        : { data: answer(name, rpcArgs), error: null }),
    }),
  };
  const runtime = {
    client, sendWhatsAppDraft: async () => { throw new Error("сверка ничего не отправляет"); },
    mcpOrigin: () => "http://reconciliation.invalid", rpcDeadlineMs: 60_000, maxOutputChars: 10_000_000,
    now: () => Date.now(), log: () => {},
  };
  return app.execute(runtime, { organizationId: org, agentKey: "director" }, def, args);
}

/** Тот же запрос, что сделает приложение: имя функции и её аргументы после проверки схемы инструмента. */
async function plannedCall(app, org, tool, args) {
  let call = null;
  const outcome = await runTool(app, org, tool, args, (rpc, rpcArgs) => { call = { rpc, args: rpcArgs }; return {}; })
    .catch(() => null);
  if (!call) throw new Error(`${tool}: приложение не дошло до базы (${outcome?.errorCode ?? "ошибка"})`);
  return call;
}

const claimsSql = (claims) => `SELECT set_config('request.jwt.claims', ${claims}, true) \\g /dev/null`;
/** Вызов службы (инструмент агента): как у приложения, ключ service_role. */
const asService = `${claimsSql(sqlText('{"role":"service_role"}'))}\nSET LOCAL ROLE service_role;`;
/** Вызов сотрудника (функция экрана): claims считает тот же хук входа, что и в проде. */
const asStaff = (userId) => `${claimsSql(`(platform_private.custom_access_token_hook(jsonb_build_object('user_id', ${sqlText(userId)}, 'claims', jsonb_build_object('sub', ${sqlText(userId)}, 'role', 'authenticated'))) -> 'claims')::text`)}\nSET LOCAL ROLE authenticated;`;

/** Сравнимая запись числа: суммы и счётчики из базы приходят числом или строкой, пустое — null. */
export function comparable(value) {
  if (value === undefined) return "нет поля";
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/u.test(value)) return JSON.stringify(Number(value));
  if (Array.isArray(value)) return `[${value.map(comparable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${comparable(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function reconcile({ query, app, table }) {
  const cases = [];
  for (const row of table.rows) {
    for (const period of table.periods.filter((item) => (row.periods ?? table.periods.map((p) => p.key)).includes(item.key))) {
      const id = `${row.id} · ${period.key}`;
      const args = row.args(period);
      const tool = await plannedCall(app, table.organizationId, row.tool, args);
      cases.push({ id, row, period, args, tool, screen: row.screen(period) });
    }
  }

  const script = ["BEGIN;", table.seed, "\\pset format unaligned", "\\pset tuples_only on"];
  const emit = (key, expression) => `SELECT ${sqlText(MARK)} || jsonb_build_object('key', ${sqlText(key)}, 'data', to_jsonb(${expression}))::text;`;
  for (const item of cases) {
    script.push(asService, emit(`${item.id} · tool`, sqlCall(item.tool.rpc, item.tool.args)), "RESET ROLE;");
    for (const [name, call] of Object.entries(item.screen)) {
      const userId = table.staff[call.as];
      if (!userId) throw new Error(`${item.id}: нет сотрудника «${call.as}»`);
      script.push(asStaff(userId), emit(`${item.id} · ${name}`, call.sql), "RESET ROLE;");
    }
  }
  script.push("ROLLBACK;");

  const results = new Map();
  for (const line of query(script.join("\n")).split("\n").filter((item) => item.startsWith(MARK))) {
    const { key, data } = JSON.parse(line.slice(MARK.length));
    if (results.has(key)) throw new Error(`${key}: функция экрана вернула несколько строк, заверните их в jsonb_agg`);
    results.set(key, data);
  }
  const read = (key) => {
    if (!results.has(key)) throw new Error(`База не ответила на ${key}`);
    return results.get(key);
  };

  const report = [];
  for (const item of cases) {
    const outcome = await runTool(app, table.organizationId, item.row.tool, item.args, () => read(`${item.id} · tool`));
    if (outcome.status !== "ok") throw new Error(`${item.id}: инструмент ответил ${outcome.errorCode}`);
    const body = JSON.parse(outcome.result.content[0].text);
    const screen = Object.fromEntries(Object.keys(item.screen).map((name) => [name, read(`${item.id} · ${name}`)]));
    const numbers = item.row.numbers(body, screen, item.period);
    if (numbers.length === 0) throw new Error(`${item.id}: строка ничего не сравнивает`);
    report.push({ id: item.id, row: item.row, period: item.period, numbers, tool: body, screen });
  }
  return report;
}

const EMPTY = new Set(["0", '""', "null", "[]", "{}"]);

/**
 * Итог сверки. Падает на любом расхождении, кроме записанного в строке таблицы
 * (`known: { подпись: { why: "почему", periods: { ключ периода: [у «Аналитика», на экране] } } }`), и только если числа
 * именно такие; на записанном расхождении, которое исчезло или изменилось; на периоде, которого в сверке нет; и на числе,
 * которое пусто во всех периодах (нули совпали бы и при поломке).
 */
export function verdict(report) {
  const seen = new Map();
  const failures = [];
  const known = [];
  const lines = [];
  for (const item of report) {
    let differs = false;
    for (const [label, director, screen] of item.numbers) {
      const key = `${item.row.id} · ${label}`;
      const number = seen.get(key) ?? { known: item.row.known?.[label], periods: new Set(), filled: false };
      seen.set(key, number);
      number.periods.add(item.period.key);
      number.filled ||= !EMPTY.has(comparable(director)) || !EMPTY.has(comparable(screen));
      const expected = number.known?.periods[item.period.key];
      const same = comparable(director) === comparable(screen);
      if (same && !expected) continue;
      const text = `${item.id}: ${label}: у «Аналитика» ${comparable(director)}, на экране ${comparable(screen)}`;
      differs ||= !same;
      if (!expected) failures.push(text);
      else if (same) failures.push(`${text} — записанного расхождения больше нет: уберите пометку known`);
      else if (comparable(director) !== comparable(expected[0]) || comparable(screen) !== comparable(expected[1])) {
        failures.push(`${text} — а записано другое расхождение: ${comparable(expected[0])} и ${comparable(expected[1])}`);
      } else known.push(`${text} (известно: ${number.known.why})`);
    }
    lines.push(`${differs ? "различается" : "сходится   "}  ${item.id}  (чисел: ${item.numbers.length})`);
  }
  for (const row of new Set(report.map((item) => item.row))) {
    for (const [label, entry] of Object.entries(row.known ?? {})) {
      const number = seen.get(`${row.id} · ${label}`);
      for (const period of Object.keys(entry.periods)) {
        if (!number?.periods.has(period)) failures.push(`${row.id} · ${label}: в known есть период «${period}», которого сверка не считала`);
      }
    }
  }
  for (const [key, number] of seen) {
    if (!number.filled) failures.push(`${key}: пусто во всех периодах — сверка ничего не доказывает, добавьте данных`);
  }
  const total = report.reduce((sum, item) => sum + item.numbers.length, 0);
  const text = [
    ...lines,
    ...(known.length ? ["Известные расхождения:", ...known.map((line) => `  ${line}`)] : []),
    ...(failures.length ? ["Расхождения:", ...failures.map((line) => `  ${line}`)] : []),
    `director_reconciliation: сверок ${report.length}, чисел ${total}, расхождений ${failures.length}, известных ${known.length}`,
  ].join("\n");
  return { ok: failures.length === 0, failures, known, text };
}

async function main() {
  const option = (name, fallback) => {
    const index = process.argv.indexOf(`--${name}`);
    return index > 0 ? process.argv[index + 1] : fallback;
  };
  const container = option("container");
  const database = option("database", "evo_platform_authorization");
  if (!container) throw new Error("Нужен --container <имя контейнера с базой>");

  const [{ executeAiAgentTool }, { AI_AGENT_TOOLS, AI_AGENT_MCP_RPC }, { TABLE }] = await Promise.all([
    import("../../src/lib/server/ai-agents/mcp-tools.ts"),
    import("../../src/lib/ai-agents/contract.ts"),
    import("./director-reconciliation/rows.mjs"),
  ]);
  const query = (script) => execFileSync("docker", [
    "exec", "-i", container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-U", "postgres", "-d", database, "-f", "-",
  ], { input: script, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

  const report = await reconcile({
    query,
    app: { execute: executeAiAgentTool, tools: AI_AGENT_TOOLS, scopeCheck: AI_AGENT_MCP_RPC.scopeCheck },
    table: { ...TABLE, seed: readFileSync(new URL("./director-reconciliation/seed.sql", import.meta.url), "utf8") },
  });
  // `--dump`: что именно сравнивалось (ответ инструмента и функций экранов) — чтобы разобрать расхождение.
  if (process.argv.includes("--dump")) {
    for (const item of report) console.log(`DUMP ${item.id} ${JSON.stringify({ numbers: item.numbers, tool: item.tool, screen: item.screen })}`);
  }
  const result = verdict(report);
  console.log(result.text);
  if (!result.ok) process.exit(1);
}

// `import.meta.url` — настоящий путь, а `argv[1]` может идти через символическую ссылку: без realpath запуск через неё
// выходил бы с кодом 0, ничего не сравнив.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.stderr?.toString() || error.stack || error.message);
    process.exit(1);
  });
}
