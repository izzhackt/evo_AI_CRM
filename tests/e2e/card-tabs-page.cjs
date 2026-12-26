"use strict";

/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * НАСТОЯЩАЯ страница `/profile` (`src/app/(staff)/profile/page.tsx`) для вкладок «Нового вида»: администратор, сотрудник и
 * администратор в просмотре роли. Переключателя больше нет; имена режимов «cookie» / «no-cookie» прежние (их читают тесты) и дают один вид.
 * Границы сервера (вход, чтения источников) заменены данными сценария; всё остальное - настоящий код страницы,
 * `caseWorkParts`/`caseNextParts`, `Profile`, вкладки. Асинхронные вкладки (`Documents`, `UniversityProgramsTab`, `CaseAgreement*`) заменены тем же
 * синхронным видом, что в `card-tabs-next-static-render.cjs`: статический рендер React не ждёт async-компоненты.
 *
 *   node tests/e2e/card-tabs-next-static-render.cjs --page-json [--page-params '{"section":"docs"}']
 *     → stdout: JSON [{ name, html }] - имя `<сценарий>:<режим>`; `--page-params` добавляет параметры к адресу дела (так проверяются
 *       прежние адреса, например `?section=docs`: страница должна открыть ту же карточку).
 */

const Module = require("node:module");
const { createElement: h } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

// Имена режимов прежние: тест сравнивает пары между собой.
const MODES = [
  ["admin-cookie", "admin"],
  ["admin-no-cookie", "admin"],
  ["staff-cookie", "staff"],
  ["staff-no-cookie", "staff"],
  ["preview-cookie", "preview"],
  ["preview-no-cookie", "preview"],
];

async function pageHtml({ fx, leads, scenarios, prepare, extraParams = {} }) {
  const cases = fx;
  const state = { who: null, item: null, closed: null };
  const stub = (spec, exports, merge = false) => {
    const file = Module._resolveFilename(spec, module);
    const real = merge ? require(file) : {};
    require.cache[file] = { id: file, filename: file, loaded: true, exports: { ...real, ...exports }, children: [], paths: [] };
  };
  const nothing = () => null;
  stub("next/headers", { cookies: async () => ({ get: () => undefined }) });
  stub("@/lib/platform-guards", { requireV3PageActor: async () => state.who, requirePlatformStaffActor: async () => state.who });
  stub("@/lib/v3/profile-source", {
    readProfileTarget: async () => state.closed ? null : ({ profile: state.item.profile, details: state.item.draft, sales: state.item.sales,
      notes: { subject: state.item.draft.routeTarget, page: state.item.historyRead?.notes ?? { rows: [], nextCursor: null } },
      ...(state.item.historyRead?.activity ? { activity: state.item.historyRead.activity } : {}) }),
    readV3ProfileCaseDirectory: async () => null,
  }, true);
  stub("@/lib/v3/case-work-source", { readCaseWork: async () => state.item.work });
  stub("@/lib/platform-closure", { readCaseClosure: async () => null, readClosedLeads: async () => ({ rows: state.closed ? [state.closed] : [], nextCursor: null }) }, true);
  stub("@/lib/server/student-portal-curator-options", { listStudentPortalActiveCurators: async () => [] }, true);
  stub("@/lib/v3/pipeline-source", { readPipelineOwnerOptions: async () => null }, true);
  stub("@/lib/platform-lead-test", { readTestLeadIds: async () => null }, true);
  stub("@/lib/v3/telephony-lead-calls-source", { readLeadCalls: async () => null }, true);
  stub("@/lib/v3/telephony-dial-source", { readDialOptions: async () => ({ status: "off" }) }, true);
  stub("@/lib/server/platform-staff-task-repository", { readLeadTaskLinks: async () => ({ rows: [], truncated: false }) }, true);
  for (const [spec, name] of [["@/components/staff/profile/ParentPhoneLookalikes", "ParentPhoneLookalikes"], ["@/components/staff/profile/LeadChannelFact", "LeadChannelFact"],
    ["@/components/staff/profile/LeadInterestFact", "LeadInterestFact"], ["@/components/staff/profile/WebsiteLeadSubmissions", "WebsiteLeadSubmissions"]]) stub(spec, { [name]: nothing }, true);
  stub("@/components/staff/students/StudentsQueueScreen", { buildStudentsQueueScreen: async () => ({ content: null, count: null }) }, true);
  const page = require(Module._resolveFilename("@/app/(staff)/profile/page", module)).default;

  const actors = { admin: cases.ADMIN, staff: { ...cases.CURATOR, permissionKeys: [...cases.CURATOR.permissionKeys, "document.upload", "document.manage"] }, preview: { ...cases.ADMIN, presentationRole: "admissions", permissionKeys: [] } };
  const out = [];
  for (const scenario of scenarios) {
    const registered = cases.SCENARIOS[`tab-${scenario.name}`];
    if (!registered && !scenario.closed && !scenario.lead) continue; // карточки лидов страница собирает из чтений воронки - здесь дела, закрытый лид и `lead`
    for (const [mode, who] of scenario.lead ? MODES.slice(0, 1) : MODES) {
      prepare(scenario);
      state.who = actors[who];
      state.closed = scenario.closed ?? null;
      state.item = registered ? { ...registered, actor: actors[who] } : scenario.lead ?? null;
      const params = scenario.closed || scenario.lead ? { id: cases.LEAD_ID, ...extraParams } : { case: cases.CASE_ID, tab: scenario.def.tab, ...extraParams };
      const element = await page({ searchParams: Promise.resolve(params) });
      // Страница выдаёт случайные ключи запросов форм (`randomUUID`): в разметке они заменены, остальное сравнивается как есть.
      const html = renderToStaticMarkup(leads.withContexts(element, "/profile", new URLSearchParams(params).toString()));
      out.push({ name: `${scenario.name}:${mode}`, html: html.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/giu, "UUID") });
    }
  }
  return out;
}

module.exports = { pageHtml, MODES, renderToStaticMarkup, h };
