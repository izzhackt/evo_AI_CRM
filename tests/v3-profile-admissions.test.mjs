import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

function source(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

// Unified workflow S1: the combined queue+decision StudentApplications/
// StudentApplicationsNav components are retired (the queue moved to
// /requests under Продажи, and the case directory dropped its now
// cross-role «Заявки» tab). StudentApplicationAnswers and the simplified,
// direction/curator-free ApplicationDecision are the two pieces that
// survive — reused by both /requests and the lead-card «Доступ к
// платформе» block — so this SSR probe now renders exactly those two.
test("the public Student анкета answers and the access-only decision form render without direction/curator fields", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const compiled = await build({
    stdin: { contents: `
      import { createElement } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { StudentApplicationAnswers, ApplicationDecision } from "./src/components/staff/admissions/StudentApplications";
      const application = {
        id: "11111111-1111-4111-8111-111111111111", revision: 3, status: "pending", email: "student@example.test",
        submittedAt: "2026-09-18T09:00:00Z", decidedAt: null, decisionReason: null, studentCaseId: null,
        admissionsDirection: null, canonicalLeadId: null,
        questionnaire: { firstName: "Тест", lastName: "Заявки", phone: "+996555000000", destinationCountries: ["CN", "MY"],
          intakeSeason: "autumn", intakeYear: 2027, educationLevel: "high_school", averageGrade: 4.5, gradeScale: "5",
          studyFields: ["Инженерия", "Дизайн"], studyLevels: ["bachelor", "foundation"], nationality: "KG",
          english: { mode: "self", level: "intermediate" }, tuitionBudget: "5000_10000", fundingSource: "family" }
      };
      process.stdout.write(JSON.stringify({
        answers: renderToStaticMarkup(createElement(StudentApplicationAnswers, { application })),
        decision: renderToStaticMarkup(createElement(ApplicationDecision, {
          application, requestId: "33333333-3333-4333-8333-333333333333",
        })),
      }));
    `, resolveDir: root, sourcefile: "student-applications-ssr.tsx", loader: "tsx" },
    bundle: true, write: false, platform: "node", format: "cjs", target: "node22",
    packages: "external", jsx: "automatic", logLevel: "silent",
    plugins: [{ name: "server-action-boundary", setup(builder) {
      builder.onResolve({ filter: /student-application-actions$/ }, () => ({ path: "decision-action", namespace: "test" }));
      builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: "navigation", namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ contents: path === "navigation"
        ? "export function useRouter() { return { refresh() { throw new Error('SSR must not navigate'); } }; }"
        : "export async function decideStudentApplicationAction() { throw new Error('SSR must not decide'); }" }));
    } }],
  });
  const childEnv = { ...process.env, NODE_OPTIONS: "" };
  delete childEnv.NODE_TEST_CONTEXT;
  const rendered = spawnSync(process.execPath, ["--input-type=commonjs"], { cwd: root, input: compiled.outputFiles[0].text, encoding: "utf8", env: childEnv, timeout: 30_000, maxBuffer: 1024 * 1024 });
  assert.ifError(rendered.error);
  assert.equal(rendered.status, 0, rendered.stderr);
  const output = JSON.parse(rendered.stdout);
  assert.match(output.answers, /Заполнено студентом/);
  assert.match(output.answers, /Сведения требуют проверки/);
  for (const answer of ["Китай, Малайзия", "Инженерия, Дизайн", "4.5 из 5", "самооценка", "student@example.test"]) assert.ok(output.answers.includes(answer), answer);
  assert.match(output.decision, /name="expected_revision" value="3"/);
  assert.match(output.decision, /name="request_id" value="33333333-3333-4333-8333-333333333333"/);
  assert.match(output.decision, /name="reason" value=""/);
  assert.match(output.decision, /Одобрить и открыть кабинет/);
  // The direction/curator pickers are gone entirely (plan §4: access alone,
  // never an Admissions assignment) — no leftover select, option or label.
  // (The approved-status "Открыть дело" link now lives on the caller —
  // LeadCabinet.tsx's «Кабинет студента» block and the /requests row — not on this
  // form, which no longer branches on application.status at all.)
  assert.doesNotMatch(output.decision, /Направление|Куратор|admissions_direction|curator_membership_id/);
  assert.doesNotMatch(output.decision, /<select/);
});

test("application catalogue selector renders actual React with deliberate choice and no extra submitted fields", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const compiled = await build({
    stdin: { contents: `
      import { createElement } from "react";
      import { renderToStaticMarkup } from "react-dom/server";
      import { ApplicationUniversitySelector } from "./src/components/staff/profile/ApplicationUniversitySelector";
      process.stdout.write(renderToStaticMarkup(createElement(ApplicationUniversitySelector)));
    `, resolveDir: root, sourcefile: "application-selector-ssr.tsx", loader: "tsx" },
    bundle: true, write: false, platform: "node", format: "cjs", target: "node22",
    packages: "external", jsx: "automatic", logLevel: "silent",
    plugins: [{ name: "read-action-boundary", setup(builder) {
      builder.onResolve({ filter: /platform-admissions-actions$/ }, () => ({ path: "search-action", namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents:
        "export async function searchApplicationUniversitiesAction() { throw new Error('SSR must not read'); }" }));
    } }],
  });
  const childEnv = { ...process.env, NODE_OPTIONS: "" };
  delete childEnv.NODE_TEST_CONTEXT;
  const rendered = spawnSync(process.execPath, ["--input-type=commonjs"], {
    cwd: root, input: compiled.outputFiles[0].text, encoding: "utf8", env: childEnv,
    timeout: 30_000, maxBuffer: 1024 * 1024,
  });
  assert.ifError(rendered.error);
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.match(rendered.stdout, /data-testid="v3-application-university-selector" aria-busy="false"/u);
  assert.match(rendered.stdout, /Поиск университета/u);
  assert.match(rendered.stdout, /<button type="button"[^>]*>Найти<\/button>/u);
  assert.match(rendered.stdout, /<select name="catalog_institution_id" required=""/u);
  assert.match(rendered.stdout, /<option value="" selected="">Выберите университет<\/option>/u);
  assert.deepEqual([...rendered.stdout.matchAll(/ name="([^"]+)"/gu)].map((match) => match[1]).sort(),
    ["catalog_institution_id", "institution_name"]);
});

test("application selector owns stale reads and search Enter without changing application retry or programme", () => {
  const selector = source("src/components/staff/profile/ApplicationUniversitySelector.tsx");
  assert.match(selector, /const request = \+\+epoch\.current/u);
  assert.match(selector, /if \(request !== epoch\.current\) return;/u);
  assert.match(selector, /useEffect\(\(\) => \(\) => \{ epoch\.current \+= 1;/u);
  assert.match(selector, /onChange=\{\(event\) => \{ invalidate\(\); setQuery/u);
  assert.match(selector, /event\.preventDefault\(\);/u);
  assert.match(selector, /!event\.nativeEvent\.isComposing && !loading/u);
  assert.match(selector, /search\(result\.nextOffset\)/u);
  assert.match(selector, /search\(offset\)/u);
  assert.doesNotMatch(selector, /setSelectedId\(.*items\[/u);
  assert.doesNotMatch(selector, /name="(?:query|offset|manual)"/u);
  assert.match(selector, /const countryLabel = country\(item\.country\);/u);
  assert.match(selector, /\{countryLabel \? ` · \$\{countryLabel\}` : ""\}/u);
  assert.doesNotMatch(selector, /country\(item\.country\)\s*\?\?\s*item\.country/u);
  // OTH-4: the selector's render location moved from ProfileAdmissionsWorkspace.tsx's
  // inline <details>«Новая заявка»</details> into the new small search dialog
  // (docs/archive/plans/2026-09-19-other-fable-plan.md §«Uni & knowledge base») --
  // deliberate pin move, not a drop. Program is optional here (plan: "программу
  // указать сразу либо позже"), so the old `required` pin is gone too.
  const createDialog = source("src/components/staff/profile/ApplicationCreateDialog.tsx");
  // Э8.2: the dialog is opened by «Вуза нет в каталоге? Добавить вручную» — manual entry is preselected.
  assert.match(createDialog, /<ApplicationUniversitySelector key=\{workspace\.studentCaseId\} defaultManual \/>/u);
  assert.match(selector, /const \[manual, setManual\] = useState\(defaultManual\);/u);
  assert.match(createDialog, /name="program_name" maxLength=\{300\}/u);
  assert.doesNotMatch(createDialog, /name="program_name" required/u);
  assert.match(createDialog, /name="request_id" value=\{state\.requestId\}/u);
  assert.match(createDialog, /name="expected_version" value="0"/u);
});

test("V3 profile keeps lead and Admissions case route identities separate", () => {
  const page = source("src/app/(staff)/profile/page.tsx");
  const types = source("src/components/staff/profile/types.ts");
  const adapter = source("src/lib/v3/profile-source.ts");
  const sections = source("src/lib/v3/case-access-contract.ts");
  const workspace = source("src/components/staff/profile/ProfileAdmissionsWorkspace.tsx");

  assert.match(page, /requireV3PageActor\("\/profile"\)/u);
  assert.match(page, /ProfileSearchParams/u);
  assert.match(page, /loadV3ProfileRoute\(routeMode/u);
  assert.match(
    page,
    /readTarget: \(target\) => readProfileTarget\(actor, target, noteCursor,/u,
  );
  assert.doesNotMatch(page, /readProfilePicks/u);
  assert.match(page, /actor=\{actor\}/u);
  assert.match(types, /query\.set\("id", target\.leadId\)/u);
  assert.match(types, /query\.set\("case", target\.studentCaseId\)/u);
  assert.match(types, /student && access.documents/u);
  // Э8.4 (#1098, 28.09): the inline `view?.details.access` spread/finance
  // override moved from page.tsx into `profileTabAccess` (types.ts), which
  // still reads the server access snapshot straight off `view.details.access`
  // before merging in two purely computed grants (finance-confirm, gate
  // forms) — the same access-gating invariant, one call site.
  assert.match(page, /const tabAccess = view \? profileTabAccess\(view\.details\.access, \{/u);
  assert.match(
    page,
    /resolveTab\(\s*singleSearchParam\(params\.tab\),\s*Boolean\(view\?\.profile\.student\),\s*tabAccess,/u,
  );
  assert.match(types, /return \{ \.\.\.access, finance: access\.finance \|\| extra\.financeConfirm, gateForms: extra\.gateForms \};/u);
  assert.doesNotMatch(types, /query\.set\("case_id"/u);
  assert.match(adapter, /rpc\("staff_case_access_snapshot"/u);
  // 281 (review #1194): a 42501 snapshot is the «Ждут куратора» reader (248/281 rule) and
  // opens the case without sections; every other snapshot failure still throws.
  assert.match(adapter, /const assignOnly = sectionResponse\.error\?\.code === "42501";/u);
  assert.match(adapter, /if \(sectionResponse\.error && !assignOnly\) throw/u);
  assert.match(adapter, /\? \{ documents: false, finance: false, studentProfile: false, contract: false \}/u);
  assert.match(adapter, /assignOnly \? null : getPlatformStudentCaseHandoffContext\(actor, studentCaseId\)/u);
  assert.match(adapter, /staffPresentationCan\(actor, "admissions.read"\) && studentCase/u);
  assert.match(adapter, /readCaseProfileSections\(access,/u);
  assert.match(adapter, /documents: \(\) => getPlatformCaseDocumentWorkspace\(actor, studentCaseId\)/u);
  assert.match(adapter, /finance: \(\) => getPlatformCaseFinanceControl\(actor, studentCaseId\)/u);
  assert.match(sections, /access\.documents \? readers\.documents\(\) : null/u);
  assert.match(sections, /access\.finance \? readers\.finance\(\) : null/u);
  assert.match(adapter, /links\.find\(\(item\) => item\.studentCaseId === canonicalCaseId\)/u);
  assert.match(adapter, /if \(leadProfile\) return leadProfile/u);
  assert.match(adapter, /leadId: link\?\.leadId \?\? null/u);
  assert.doesNotMatch(adapter, /if \(!link[^\n]*\) return null/u);
  // Э8.2: карточки «Заявки» нет — один список вузов дела с прежним якорем `#applications`.
  assert.match(workspace, /<section\s+id="applications"/u);
  assert.doesNotMatch(workspace, /title="Заявки"/u);
  // Unified workflow S4 (plan §11): the visa-case CRUD Card is retired —
  // no separate visa case, mandatory statuses or CRM-side visa workflow.
  // Visa rows/files stay in the database untouched; nothing renders them
  // as a Card here any more (see tests/platform-case-operations.test.mjs
  // for the still-live, unrelated READ path this does not touch).
  assert.doesNotMatch(workspace, /id="visa"/u);
  assert.doesNotMatch(workspace, /title="Виза"/u);
  assert.doesNotMatch(adapter, /actor\.authorityRole === "admin" && studentCase/u);
  assert.match(adapter, /listPlatformStudentCases/u);
  assert.match(adapter, /getPlatformStudentCaseView/u);
  assert.match(adapter, /listPlatformStudentCaseLeadLinks/u);
  assert.match(adapter, /view\.access !== "full"/u);
  assert.match(adapter, /sales: null/u);
});

test("V3 profile actions use canonical versioned server commands and honest outcomes", () => {
  const controls = source("src/components/staff/profile/ProfileAdmissionsWorkspace.tsx");

  const createDialog = source("src/components/staff/profile/ApplicationCreateDialog.tsx");
  for (const action of [
    "changePlatformUniversityApplicationAction",
    "updatePlatformUniversityApplicationDetailsAction",
    "createPlatformFinanceStopFactorAction",
    "resolvePlatformFinanceStopFactorAction",
  ]) {
    assert.match(controls, new RegExp(`${action}`));
  }
  assert.match(createDialog, /createPlatformUniversityApplicationAction/u);
  // OTH-4 (docs/archive/plans/2026-09-19-other-fable-plan.md §«Uni & knowledge base»:
  // «Добавленный вуз означает «рассматриваем». Фактическая подача отмечается
  // отдельно.»): un-deadens changePlatformUniversityApplicationAction /
  // ApplicationStatusForm, which the retired unified-workflow-S4 comment
  // this replaced used to pin ABSENT. visa-case CRUD
  // (upsertPlatformCaseVisaAction/VisaForm) stays retired -- out of scope
  // for this slice, still gone.
  assert.match(controls, /changePlatformUniversityApplicationAction/u);
  assert.doesNotMatch(controls, /upsertPlatformCaseVisaAction/u);
  assert.match(controls, /function ApplicationStatusForm/u);
  assert.doesNotMatch(controls, /function VisaForm/u);
  assert.match(controls, /Отметить статус/u);
  assert.match(controls, /Сохранить статус/u);
  assert.doesNotMatch(controls, /Создать визовое дело|Обновить визу/u);
  for (const field of [
    "student_case_id",
    "request_id",
    "expected_version",
    "application_id",
    "payment_obligation_id",
    "stop_factor_id",
    "is_primary",
    "university_deadline_on",
    "country",
    "degree",
  ]) {
    assert.match(controls, new RegExp(`name="${field}"`));
  }
  // visa_case_id stays gone with the form that submitted it (visa-case CRUD
  // is out of scope for this slice). OTH-4 un-deadens the status picker's own
  // name="status" <select> in ApplicationStatusForm -- the create form's
  // separate hidden, never-edited default (name="status" value="preparation")
  // is checked against createDialog below.
  assert.doesNotMatch(controls, /name="visa_case_id"/u);
  assert.match(controls, /<select\s+name="status"/u);
  for (const outcome of [
    "saved",
    "invalid",
    "forbidden",
    "stale",
    "request_conflict",
    "unavailable",
  ]) {
    assert.match(controls, new RegExp(`${outcome}:`));
  }

  assert.match(controls, /status === "saved" \|\| status === "stale"/u);
  assert.match(controls, /Основной вариант/u);
  assert.match(controls, /Срок подачи/u);
  assert.match(controls, /application\.universityDeadlineOn/u);
  assert.match(controls, /type="checkbox"[\s\S]*name="is_primary"/u);
  assert.doesNotMatch(controls, /<select[^>]*name="is_primary"/u);
  assert.match(controls, /data-primary=\{row\.primary \? "true" : "false"\}/u);
  assert.match(controls, /details-\$\{application\.universityApplicationId\}-\$\{application\.version\}/u);
  assert.match(controls, /router\.refresh\(\)/u);
  // Э8.2: статус строки — путь «вариант → заявка подана → решение» с одним
  // словом `StatusChip` текущего шага (слова — `applicationPathWord` в
  // wording.ts, строки — `universityRows`); сырой ключ не показывается.
  assert.match(controls, /<StatusChip label=\{row\.word\} tone=\{row\.tone\} \/>/u);
  assert.match(source("src/components/staff/profile/university-programs-view.ts"), /word: applicationPathWord\(status\)/u);
  assert.doesNotMatch(controls, /PLATFORM_APPLICATION_STATUSES/u);
  assert.doesNotMatch(controls, /PLATFORM_VISA_STATUSES/u);
  assert.doesNotMatch(controls, /createSupabase|supabase\.from|localStorage|sessionStorage/u);
  assert.equal(
    existsSync(new URL("../src/components/staff/profile/ProfileAdmissionsActions.ts", import.meta.url)),
    false,
  );

  // «Партнёр и решение» is editable since unified workflow S7 (plan §8/§11):
  // platform.update_application_partner_details_v1 (migration 184) needs no
  // admissions_playbook_version_id, unlike the retired 137 write path.
  assert.match(controls, /function ApplicationPartnerFacts/u);
  assert.match(controls, /Партнёр и решение/u);
  const partnerFacts = controls.slice(
    controls.indexOf("function ApplicationPartnerFacts"),
    controls.indexOf("function FinanceStopCreateForm"),
  );
  assert.match(partnerFacts, /<form action=\{action\}/u);
  assert.match(partnerFacts, /useActionState\(\s*updateApplicationPartnerDetailsAction/u);
  assert.match(partnerFacts, /name="partner_contact"/u);
  assert.match(partnerFacts, /name="external_link"/u);
  assert.match(partnerFacts, /name="decision_reference"/u);
  assert.match(partnerFacts, /name="decision_note"/u);
  assert.match(partnerFacts, /name="student_case_id" value=\{workspace\.studentCaseId\}/u);
  // Э8.2: форму открывает «⋯ → Партнёр и решение» (право `application.manage`);
  // сохранённые сведения — строкой вуза для всех, кто видит вкладку.
  assert.doesNotMatch(partnerFacts, /if \(!canWrite\)/u);
  assert.match(controls, /details\?\.partnerContact \? `Партнёр: \$\{details\.partnerContact\}` : null/u);
  assert.doesNotMatch(partnerFacts, /packageReference|offerConditions/u);
  assert.match(controls, /partnerDetails\?: readonly ApplicationPartnerDetails\[\]/u);
  assert.match(controls, /<ApplicationPartnerFacts/u);
  assert.match(controls, /canWrite=\{canWriteApplications\}/u);

  const detailsForm = controls.slice(
    controls.indexOf("function ApplicationDetailsForm"),
    controls.indexOf("function ApplicationPartnerFacts"),
  );
  assert.match(detailsForm, /name="application_id"/u);
  assert.doesNotMatch(detailsForm, /name="student_case_id"/u);
  assert.match(detailsForm, /<ApplicationCountryField defaultValue=\{application\.country \?\? ""\} \/>/u);
  assert.match(detailsForm, /<ApplicationDegreeField defaultValue=\{application\.degree \?\? ""\} \/>/u);

  // OTH-4: ApplicationCreateForm moved into ApplicationCreateDialog.tsx (the
  // small search dialog); the deadline/country/degree/evidence/note fields it
  // already had are now folded under <details>Дополнительно</details>
  // (plan's "минимум обязательных полей", the dialog leads with search +
  // program + основной-вариант only). ApplicationCountryField/
  // ApplicationDegreeField themselves are unchanged, reused from
  // ProfileAdmissionsWorkspace.tsx (not duplicated).
  assert.match(createDialog, /<ApplicationCountryField \/>/u);
  assert.match(createDialog, /<ApplicationDegreeField \/>/u);
  assert.match(createDialog, /name="status" value="preparation"/u);
  assert.match(createDialog, /<details>/u);
  assert.match(createDialog, /Дополнительно/u);
  assert.match(controls, /<select name="country"/u);
  assert.match(controls, /<select name="degree"/u);
  // Wording: the dialog says «Добавить вуз» (plan §«Uni & knowledge base»),
  // not the retired «Новая заявка»/«Добавить заявку». Э8.2: its launcher is
  // the quiet «Добавить вручную» next to «+ Вуз из каталога» on the tab.
  assert.match(source("src/components/staff/profile/UniversityProgramsTab.tsx"), /<ApplicationCreateDialog workspace=\{admissions\}\s*\/>/u);
  assert.doesNotMatch(controls, /Новая заявка|Добавить заявку/u);
  assert.match(createDialog, />\s*Добавить вуз\s*</u);
  assert.match(createDialog, /"Добавить"/u);
  assert.doesNotMatch(createDialog, /Новая заявка|Добавить заявку/u);
  // Status form offers only the forward statuses (never `preparation`, the
  // fixed create-time default), and only requires evidence when the RPC
  // itself does.
  assert.match(controls, /PLATFORM_APPLICATION_FORWARD_STATUSES\.filter\(\(status\) => status !== application\.status\)\.map/u);
  assert.match(controls, /PLATFORM_APPLICATION_EVIDENCE_STATUSES\.has/u);
  assert.match(controls, /needsNote = nextStatus === "rejected" \|\| nextStatus === "withdrawn"/u);
  // Author attribution (plan: «Показывать автора добавления, когда он
  // известен»): quiet metadata line, only rendered when known.
  assert.match(source("src/components/staff/profile/university-programs-view.ts"), /addedBy: application\?\.createdByDisplayName \?\? null/u);
  assert.match(controls, /row\.addedBy \? `Добавил: \$\{row\.addedBy\}` : null/u);
  assert.match(controls, /platformApplicationCountryEditOptions\(defaultValue \|\| null\)/u);
  assert.match(controls, /platformApplicationDegreeEditOptions\(defaultValue \|\| null\)/u);
  assert.match(controls, /applicationCountry\(countryCode\)/u);
  assert.match(controls, /applicationDegree\(degreeKey\)/u);
  assert.match(controls, /Сохранено ранее \(оставить без изменений\)/u);
  assert.doesNotMatch(controls, /Сохранено ранее[^<\n]*\$\{/u);
  assert.doesNotMatch(controls, />\s*(?:CN|MY|AE|TR|IT|CZ|foundation|language|bachelor|master|phd)\s*</u);

  const tabs = source("src/components/staff/profile/tabs.tsx");
  assert.match(tabs, /find\(\(candidate\) => candidate\.isPrimary\)/u);
  assert.doesNotMatch(tabs, /profile\.applications\[0\]/u);
  assert.match(tabs, /Основной вариант ещё не выбран/u);
});

test("V3 profile adapter carries application priority and all-day deadline without inference", () => {
  const adapter = source("src/lib/v3/profile-source.ts");
  const types = source("src/components/staff/profile/types.ts");

  assert.match(types, /isPrimary: boolean/u);
  assert.match(types, /universityDeadlineOn: string \| null/u);
  assert.match(types, /applicationDetails: Readonly<Record<string, string>>/u);
  assert.match(adapter, /isPrimary: application\.isPrimary/u);
  assert.match(adapter, /universityDeadlineOn: application\.universityDeadlineOn/u);
  assert.match(adapter, /applicationDetails: Object\.fromEntries/u);
  assert.doesNotMatch(adapter, /universityDeadlineOn:[^\n]*(?:intake|createdAt|updatedAt)/u);
});

test("finance stop controls submit canonical keys and never render them raw", () => {
  const controls = source("src/components/staff/profile/ProfileAdmissionsWorkspace.tsx");
  const wording = source("src/lib/v3/wording.ts");

  assert.match(controls, /<select[\s\S]*name="blocked_action"/u);
  assert.match(controls, /financeBlockedActionOptions\.map/u);
  assert.match(controls, /financeBlockedAction\(stop\.blockedAction\)/u);
  for (const key of [
    "application_submission",
    "document_processing",
    "visa_submission",
    "case_progression",
  ]) {
    assert.match(wording, new RegExp(`${key}:`));
    assert.doesNotMatch(controls, new RegExp(`>${key}<`));
  }
});
