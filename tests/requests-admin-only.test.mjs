// «Заявки» видит только администратор (решение владельца 28.12.2026: «пока скрой это другим, чисто чтобы admin мог это видеть»).
// Роли — настоящие наборы прав миграции 173. Проверяется поведение: прямой адрес, меню, вкладки телефона, Ctrl+K и ссылки «Сегодня»;
// и что воронка и Inbox продаж остались на месте. Данные выдуманы, база не нужна.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import test from "node:test";
import ts from "typescript";

import { staffCanAccessRoute } from "../src/lib/platform-access.ts";
import { paletteDestinations } from "../src/lib/v3/command-palette.ts";
import { buildV3Navigation } from "../src/lib/v3/navigation.ts";
import { shellTabs, visibleNavigationLinks } from "../src/lib/v3/shell-tabs.ts";
import { buildTodayBoard } from "../src/lib/v3/today-team.ts";
import { readTodayQueue } from "../src/lib/v3/today-source.ts";
import { staffRoleKeys } from "./e2e/staff-role-templates.cjs";

const require = createRequire(import.meta.url);

const actor = (fields) => ({
  organizationId: "10000000-0000-4000-8000-000000000001", membershipId: "20000000-0000-4000-8000-000000000001",
  systemRole: "staff", presentationRole: null, platformAccessVersion: 1, assignments: [], permissionKeys: [], ...fields,
});
const ADMIN = actor({ systemRole: "admin" });
const SALES = actor({ permissionKeys: staffRoleKeys("sales") });
const SALES_MANAGER = actor({ permissionKeys: staffRoleKeys("sales-manager") });
/** Все, кто не администратор, и сам администратор, пока смотрит глазами роли. */
const OTHERS = {
  "Продажи": SALES,
  "Старший продаж": SALES_MANAGER,
  "Куратор": actor({ permissionKeys: staffRoleKeys("admissions") }),
  "Старший кураторов": actor({ permissionKeys: staffRoleKeys("admissions-manager") }),
  "Без прав": actor({}),
  "Просмотр роли «Продажи»": actor({ systemRole: "admin", presentationRole: "sales" }),
  "Просмотр роли «Приёмная»": actor({ systemRole: "admin", presentationRole: "admissions" }),
  "Просмотр роли «Администратор»": actor({ systemRole: "admin", presentationRole: "admin" }),
};

/** Мини-загрузчик TS/TSX: границы сервера подменяются по тексту импорта. */
function loader(overrides) {
  const cache = new Map();
  function load(path) {
    if (cache.has(path)) return cache.get(path).exports;
    const code = ts.transpileModule(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), { fileName: path, compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    const compiled = { exports: {} };
    cache.set(path, compiled);
    const resolveFile = (base) => [`${base}.ts`, `${base}.tsx`, base].find((file) => /\.tsx?$/u.test(file) && existsSync(new URL(`../${file}`, import.meta.url)));
    new Function("require", "module", "exports", code)((id) => {
      if (id in overrides) return overrides[id];
      if (id === "server-only") return {};
      if (id.endsWith(".json")) return JSON.parse(readFileSync(new URL(`../${id.startsWith("@/") ? join("src", id.slice(2)) : join(dirname(path), id)}`, import.meta.url), "utf8"));
      if (id.startsWith("@/")) return load(resolveFile(join("src", id.slice(2))) ?? assert.fail(id));
      if (id.startsWith(".")) return load(resolveFile(join(dirname(path), id)) ?? assert.fail(`${path}: ${id}`));
      return require(id);
    }, compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

/** Страница `/requests` этого человека: проверка доступа настоящая, подменены только вход, переход и чтения базы. */
async function openRequests(who) {
  const reads = [];
  const nothing = () => null;
  const load = loader({
    "./platform-auth": { resolvePlatformActor: async () => ({ status: "authenticated", actor: who }) },
    "next/navigation": { redirect: (to) => { throw Object.assign(new Error("NEXT_REDIRECT"), { to }); } },
    "@/lib/v3/requests-queue-source": {
      RequestsQueueSourceError: class extends Error {},
      loadScopedRequestsQueue: async () => { reads.push("queue"); return { rows: [], phoneCalls: false }; },
    },
    "@/lib/v3/requests-view": { requestEmptyWhat: () => null },
    "@/lib/v3/pipeline-source": { readPipelineOwnerOptions: async () => { reads.push("owners"); return { rows: [] }; } },
    "@/lib/v3/telephony-dial-source": { readDialOptions: async () => { reads.push("dial"); return { status: "off" }; } },
    "@/lib/v3/telephony-request-calls-source": { readRequestCallLines: async () => ({}) },
    "@/components/staff/ManualLeadForm": { ManualLeadDisclosure: nothing, ManualLeadForm: nothing, ManualLeadTrigger: nothing },
    "@/components/staff/requests-next/RequestsNextLazy": { RequestsNextInvalidLazy: nothing, RequestsNextLazy: nothing },
  });
  try {
    return { page: await load("src/app/(staff)/requests/page.tsx").default({ searchParams: Promise.resolve({}) }), to: null, reads };
  } catch (error) {
    if (error.message !== "NEXT_REDIRECT") throw error;
    return { page: null, to: error.to, reads };
  }
}

test("прямой адрес: администратор открывает «Заявки», остальных сервер уводит на «Нет доступа», не прочитав очередь", async () => {
  const admin = await openRequests(ADMIN);
  assert.equal(admin.to, null);
  assert.ok(admin.page, "страница нарисована");
  assert.ok(admin.reads.includes("queue"), "очередь прочитана");
  for (const [name, who] of Object.entries(OTHERS)) {
    const { page, to, reads } = await openRequests(who);
    assert.deepEqual({ page, to, reads }, { page: null, to: "/access-denied?from=%2Frequests", reads: [] }, name);
  }
});

test("база: страница читает очередь, закрытую для всех, кроме администратора; её отказ — «нет доступа», а не пустой список", async () => {
  const asked = [];
  const source = (answer) => loader({
    "../supabase/server": { createSupabaseServerClient: async () => ({ schema: () => ({ rpc: async (name, args) => { asked.push([name, args.p_source]); return answer; } }) }) },
    "./requests-source": { parsePortalConsultationRow: () => assert.fail("консультаций в ответе нет") },
    "./student-application-source": { decodeStudentApplication: () => assert.fail("анкет в ответе нет") },
  })("src/lib/v3/requests-queue-source.ts");
  const selection = { source: "instagram", status: "waiting", limit: 50, cursor: null };
  const id = "30000000-0000-4000-8000-000000000001";
  const answer = {
    version: 5, offset: 0, organizationId: ADMIN.organizationId, source: "instagram", status: "waiting", limit: 50, phoneCalls: false,
    states: { lead: "ready", application: "ready", consultation: "ready" }, latestAt: "2026-12-27T01:23:00.000000Z", nextCursor: null, previousCursor: null,
    counts: { website: 0, whatsapp: 0, instagram: 1, phone_call: null, chinese_lesson: 0, application: 0, consultation: 0 },
    rows: [{ kind: "lead", id, source: "instagram", occurredAt: "2026-12-27T01:23:00.000000Z", personName: "Лид 1", email: null, phone: null, leadId: id, owner: null, handedOff: false, take: null }],
  };
  assert.deepEqual((await source({ data: answer, error: null }).loadScopedRequestsQueue(ADMIN, selection)).rows.map((row) => row.leadId), [id]);
  assert.deepEqual(asked, [["staff_requests_queue_v5", "instagram"]]);
  await assert.rejects(source({ data: null, error: { code: "42501" } }).loadScopedRequestsQueue(SALES, selection), { code: "forbidden" });
});

test("в меню, во вкладках телефона и в поиске Ctrl+K «Заявки» есть только у администратора", () => {
  const places = (who) => {
    const navigation = buildV3Navigation(who, "/main", new URLSearchParams());
    return {
      menu: visibleNavigationLinks(navigation).filter((link) => link.href.startsWith("/requests")).length,
      phone: shellTabs(navigation).links.filter((link) => link.href.startsWith("/requests")).length,
      search: paletteDestinations(navigation).filter((entry) => entry.href.startsWith("/requests")).length,
    };
  };
  assert.deepEqual(places(ADMIN), { menu: 1, phone: 0, search: 1 });
  for (const [name, who] of Object.entries(OTHERS)) assert.deepEqual(places(who), { menu: 0, phone: 0, search: 0 }, name);
});

test("воронка и Inbox у продаж работают как прежде, а место «Заявок» на телефоне занимает Inbox", () => {
  for (const [name, who] of [["Продажи", SALES], ["Старший продаж", SALES_MANAGER]]) {
    const navigation = buildV3Navigation(who, "/pipeline", new URLSearchParams());
    const menu = visibleNavigationLinks(navigation).map((link) => link.href);
    for (const route of ["/pipeline", "/inbox"]) {
      assert.equal(staffCanAccessRoute(who, route), true, `${name}: ${route}`);
      assert.ok(menu.includes(route), `${name}: ${route} в меню`);
    }
    assert.equal(navigation.activeId, "pipeline", name);
    assert.deepEqual(shellTabs(navigation).links.map((link) => link.href), ["/main", "/pipeline", "/tasks", "/inbox"], name);
  }
});

/** Лиды без ответственного в порядке «Сегодня»: звонок с неизвестного номера, сайт, WhatsApp и Instagram. */
const LEADS = ["phone_call", "website", "whatsapp", "instagram"].map((source, index) => {
  const id = `30000000-0000-4000-8000-00000000000${index + 1}`;
  return {
    id, name: `Лид ${index + 1}`, stageKey: "new", source, phone: null, nextAction: null, nextActionAt: null, due: "none", stageAgeDays: 1,
    createdAt: "2026-12-26T10:00:00.000Z", latestNote: null, href: "",
    workflow: { leadId: id, currentOwnerMembershipId: null, currentOwnerDisplayName: null, stageKey: "new", nextActionText: null, nextActionDueDate: null, workflowVersion: "1" },
  };
});
/** «Сегодня» этого человека на одних и тех же лидах; чтение доски неполное, чтобы на странице была и ссылка «где смотреть всё». */
async function todayOf(who) {
  const now = new Date("2026-12-28T06:00:00.000Z");
  const read = await readTodayQueue(who, {
    now, callsTab: Promise.resolve(true),
    readers: {
      listStaffTaskPages: async () => ({ rows: [], complete: true }),
      listCaseTasks: async () => ({ rows: [], nextCursor: null }),
      readStudentCaseQueue: async () => ({ rows: [], nextCursor: null }),
      readLeads: async () => ({ leads: LEADS, truncated: true }),
      readChats: async () => ({ rows: [], truncated: false }),
      readTeammates: async () => [],
    },
  });
  const { queue, board } = buildTodayBoard(read, now);
  const rows = [board.own, ...board.departments.flatMap((department) => department.lists)].flatMap((list) => list.rows);
  return { opens: rows.map((row) => row.openHref), all: queue.notices.find((notice) => notice.source === "requests")?.link ?? null };
}

test("«Сегодня»: лид без ответственного открывает «Заявки» у администратора и карточку лида у продаж", async () => {
  assert.deepEqual(await todayOf(ADMIN), {
    opens: LEADS.map(({ id, source }) => `/requests?source=${source}&open=lead%3A${id}`),
    all: { label: "Все заявки", href: "/requests" },
  });
  for (const [name, who] of [["Продажи", SALES], ["Старший продаж", SALES_MANAGER]]) {
    assert.deepEqual(await todayOf(who), {
      opens: LEADS.map(({ id }) => `/profile?id=${id}`),
      all: { label: "Без ответственного", href: "/pipeline?assignment=unassigned" },
    }, name);
  }
});
