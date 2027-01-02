"use strict";

// CJS-скрипт с runtime require-hook'ом (Module._extensions): компиляция
// .ts/.tsx на лету возможна только через require, ESM-import здесь не
// применим по построению.
/* eslint-disable @typescript-eslint/no-require-imports */

/**
 * Статический рендер портальных экранов для a11y-гейта (PORT-6a).
 *
 * Запускается ОТДЕЛЬНЫМ node-процессом из tests/e2e/portal-accessibility.spec.ts
 * и печатает в stdout JSON [{ name, html }]. Отдельный процесс обязателен:
 * транспилер Playwright компилирует JSX в CT-дескрипторы ({__pw_type}), а не в
 * React-элементы, поэтому реальные компоненты внутри спеки не рендерятся.
 * Здесь используется тот же приём, что в tests/v3-trend-chart.test.mjs
 * (ts.transpileModule → настоящий React JSX runtime), но через require-hook,
 * чтобы пройти весь граф импортов компонентов.
 */

const { readFileSync, existsSync } = require("node:fs");
const Module = require("node:module");
const { join, resolve } = require("node:path");
const ts = require("typescript");

const ROOT = resolve(__dirname, "../..");

// --- require-hook: .ts/.tsx компилируются TypeScript'ом в CJS ---------------
const compile = (source) =>
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

for (const extension of [".ts", ".tsx"]) {
  Module._extensions[extension] = (module, filename) => {
    module._compile(compile(readFileSync(filename, "utf8")), filename);
  };
}

// Статические фото (WebP 720 × 405, как у Next StaticImageData): в стенд — встроенным data-URI, чтобы снимки были с фото.
Module._extensions[".webp"] = (module, filename) => {
  module.exports = { src: `data:image/webp;base64,${readFileSync(filename).toString("base64")}`, width: 720, height: 405 };
};

// Значок App Store (SVG, как у Next StaticImageData 120 × 40): тоже встроенным data-URI, чтобы прогон был со значком.
Module._extensions[".svg"] = (module, filename) => {
  module.exports = { src: `data:image/svg+xml;base64,${readFileSync(filename).toString("base64")}`, width: 120, height: 40 };
};

// --- alias "@/..." → src/... (tsconfig paths) --------------------------------
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function patchedResolve(request, ...rest) {
  // PORT-8c: раннер тестов тянет server actions → server-only-модули. Этот
  // процесс — SSR-рендер (как next build с condition react-server), поэтому
  // маркер разрешается в пустой react-server-вариант пакета.
  if (request === "server-only") {
    return originalResolve.call(this, join(ROOT, "node_modules/server-only/empty.js"), ...rest);
  }
  if (typeof request === "string" && request.startsWith("@/")) {
    const base = join(ROOT, "src", request.slice(2));
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
      if (existsSync(candidate)) return originalResolve.call(this, candidate, ...rest);
    }
    return originalResolve.call(this, base, ...rest);
  }
  return originalResolve.call(this, request, ...rest);
};

// --- реальные React и Next-контекст -----------------------------------------
const { createElement, Fragment } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { AppRouterContext } = require("next/dist/shared/lib/app-router-context.shared-runtime");

const { getPortalStrings } = require(join(ROOT, "src/lib/portal/i18n.ts"));
const { OverviewView } = require(join(ROOT, "src/components/portal/admission/OverviewView.tsx"));
const { DocumentsView } = require(join(ROOT, "src/components/portal/admission/DocumentsView.tsx"));
const { NotificationsView } = require(join(ROOT, "src/components/portal/admission/NotificationsView.tsx"));
const { ProfessionsBrowser } = require(join(ROOT, "src/components/portal/professions/ProfessionsBrowser.tsx"));
const { ProfessionMatches } = require(join(ROOT, "src/components/portal/professions/ProfessionMatches.tsx"));
const { ProfessionsEviHero } = require(join(ROOT, "src/components/portal/professions/ProfessionsEviHero.tsx"));
const { ProfessionsTabs } = require(join(ROOT, "src/components/portal/professions/ProfessionsTabs.tsx"));
const { EviChat } = require(join(ROOT, "src/components/portal/evi/EviChat.tsx"));
const { EviRobot } = require(join(ROOT, "src/components/portal/evi/EviRobot.tsx"));
const { LanguageSwitch } = require(join(ROOT, "src/components/portal/LanguageSwitch.tsx"));
const { ProfileHero } = require(join(ROOT, "src/components/portal/profile/ProfileHero.tsx"));
const { ProfileIcon } = require(join(ROOT, "src/components/portal/profile/ProfileIcon.tsx"));
// 07.12.2026: «Страна поступления» в «Профиле» — единственное место смены страны.
const { CountryChoiceSetting } = require(join(ROOT, "src/components/portal/profile/CountryChoiceSetting.tsx"));
const { AppStoreBadge } = require(join(ROOT, "src/components/AppStoreBadge.tsx"));
const { AccountDeletionPanel } = require(join(ROOT, "src/components/account-deletion/AccountDeletionPanel.tsx"));
const { ConsultationRequest } = require(join(ROOT, "src/components/portal/consultation/ConsultationRequest.tsx"));
const { TestsCatalog } = require(join(ROOT, "src/components/portal/tests/TestsCatalog.tsx"));
const { AssessmentRunner } = require(join(ROOT, "src/components/portal/tests/AssessmentRunner.tsx"));
const { AssessmentResults } = require(join(ROOT, "src/components/portal/tests/AssessmentResults.tsx"));
// Согласие на ИИ-помощников (25.10.2026): строка секции «Конфиденциальность» в «Профиле» (с 14.11.2026 карточек и
// объяснений на рабочих экранах нет).
const { AiConsentSettingsRow } = require(join(ROOT, "src/components/portal/consent/AiConsent.tsx"));
const { ConsentGateForm } = require(join(ROOT, "src/components/portal/consent/ConsentGateForm.tsx"));
// PORT-9c: «Главная» кабинета.
const { HomeView } = require(join(ROOT, "src/components/portal/home/HomeView.tsx"));
// 18.11.2026: «Мой список» в левой колонке, карточка CSCA и её даты в «Ближайших датах».
const { HomeList } = require(join(ROOT, "src/components/portal/home/HomeList.tsx"));
const { HomeFavorites } = require(join(ROOT, "src/components/portal/home/HomeFavorites.tsx"));
const { CscaHomeCard } = require(join(ROOT, "src/components/portal/home/CscaHomeCard.tsx"));
const { cscaHomeDates, selectCscaHomeCard } = require(join(ROOT, "src/lib/portal/csca-home-card.ts"));
const { parseCscaHome } = require(join(ROOT, "src/lib/portal/csca.ts"));
const { CscaLessonsView } = require(join(ROOT, "src/components/portal/csca/LessonsView.tsx"));
// S4: «Путь поступления», настоящий контент src/content/timelines. С 08.11.2026 весь путь на «Поступлении»,
// на «Главной» его карточка.
const { CountryTimeline } = require(join(ROOT, "src/components/portal/home/CountryTimeline.tsx"));
const { selectStudentJourney } = require(join(ROOT, "src/lib/portal/student-journey.ts"));
const { TIMELINE_UNDECIDED, selectCountryTimeline } = require(join(ROOT, "src/lib/portal/country-timeline.ts"));
const { STUDY_COUNTRY_UNDECIDED, studyCountryOptions } = require(join(ROOT, "src/lib/study-countries.ts"));

const PORTAL_CSS = readFileSync(join(ROOT, "src/app/(portal)/portal.css"), "utf8");
const CSCA_CSS = readFileSync(join(ROOT, "src/app/(portal)/portal/csca/csca.css"), "utf8");

/** Минимальный app-router для SSR клиентских компонентов с useRouter(). */
const routerStub = {
  back: () => {},
  forward: () => {},
  refresh: () => {},
  hmrRefresh: () => {},
  push: () => {},
  replace: () => {},
  prefetch: () => {},
};

function renderSurface(title, node, extraCss = "") {
  const markup = renderToStaticMarkup(
    createElement(AppRouterContext.Provider, { value: routerStub }, node),
  );
  return [
    "<!DOCTYPE html>",
    '<html lang="ru">',
    `<head><meta charset="utf-8" /><title>${title}</title><style>${PORTAL_CSS}${extraCss}</style></head>`,
    '<body><div class="pt-shell"><div class="pt-body"><div class="pt-content v3-world">',
    markup,
    "</div></div></div></body></html>",
  ].join("");
}

// Шапка страницы кабинета: заголовок, при необходимости ссылка «назад» над ним
// и строка-описание под ним (у разгруженных страниц их нет — null).
function pageShell(kicker, heading, lead, children) {
  return createElement(
    "main",
    { className: "pt-page" },
    createElement(
      "header",
      { className: "pt-page-header" },
      kicker === null ? null : createElement("p", { className: "pt-page-kicker" }, kicker),
      createElement("h1", { className: "pt-page-title" }, heading),
      lead === null ? null : createElement("p", { className: "pt-page-lead" }, lead),
    ),
    children,
  );
}

const admission = getPortalStrings("admission", "ru");

/** Фикстуры повторяют формы E2 DTO (StudentPortal* из portal-source). */
const overviewFixture = {
  operationalStage: "documents",
  studentAction: {
    kind: "payment",
    label: "Услуги EVO, транш 2",
    dueAt: "2026-10-01T09:00:00Z",
    amountMinor: 4_500_000,
    currency: "KGS",
  },
  studentActions: [
    {
      kind: "payment",
      label: "Услуги EVO, транш 2",
      dueAt: "2026-10-01T09:00:00Z",
      amountMinor: 4_500_000,
      currency: "KGS",
    },
    {
      kind: "upload_document",
      label: "Аттестат с приложением",
      dueAt: null,
      documentSlotId: "11111111-1111-4111-8111-111111111111",
    },
  ],
  evoAction: {
    taskId: "22222222-2222-4222-8222-222222222222",
    title: "Проверить пакет документов",
    status: "in_progress",
    dueAt: null,
    dueOn: "2026-10-03",
  },
  curatorDisplayName: "Айгүл Осмонова",
};

const documentsFixture = [
  {
    caseId: "33333333-3333-4333-8333-333333333333",
    documentSlotId: "11111111-1111-4111-8111-111111111111",
    requirementKey: "attestat",
    requirementLabel: "Аттестат с приложением",
    instructions: "Сканируйте разворот с оценками целиком.",
    status: "correction_required",
    deadline: "2026-10-05T09:00:00Z",
    nextAction: "Загрузите исправленный скан до 5 октября.",
    documentVersionId: "44444444-4444-4444-8444-444444444444",
    versionNo: "2",
    originalFilename: "attestat.pdf",
    declaredMimeType: "application/pdf",
    byteSize: 1_048_576,
    submittedAt: "2026-09-15T10:00:00Z",
    reviewDecision: "correction_required",
    reworkReason: "Не видна страница с оценками.",
    reviewedAt: "2026-09-16T10:00:00Z",
  },
  {
    caseId: "33333333-3333-4333-8333-333333333333",
    documentSlotId: "55555555-5555-4555-8555-555555555555",
    requirementKey: "passport",
    requirementLabel: "Паспорт",
    instructions: null,
    status: "approved",
    deadline: null,
    nextAction: null,
    documentVersionId: "66666666-6666-4666-8666-666666666666",
    versionNo: "1",
    originalFilename: "passport.jpg",
    declaredMimeType: "image/jpeg",
    byteSize: 524_288,
    submittedAt: "2026-09-10T10:00:00Z",
    reviewDecision: "approved",
    reworkReason: null,
    reviewedAt: "2026-09-11T10:00:00Z",
  },
  {
    caseId: "33333333-3333-4333-8333-333333333333",
    documentSlotId: "77777777-7777-4777-8777-777777777777",
    requirementKey: "motivation",
    requirementLabel: "Мотивационное письмо",
    instructions: "PDF на английском, до двух страниц.",
    status: "required",
    deadline: "2026-10-20T09:00:00Z",
    nextAction: null,
    documentVersionId: null,
    versionNo: null,
    originalFilename: null,
    declaredMimeType: null,
    byteSize: null,
    submittedAt: null,
    reviewDecision: null,
    reworkReason: null,
    reviewedAt: null,
  },
];

const notificationsFixture = [
  {
    notificationId: "88888888-8888-4888-8888-888888888888",
    category: "case_help",
    eventCode: "case_help_answer",
    subjectLabel: "Куратор ответил на ваш вопрос",
    detail: "Ответ по вопросу о сроках подачи.",
    dueAt: null,
    createdAt: "2026-09-18T08:00:00Z",
    readAt: null,
  },
  {
    notificationId: "99999999-9999-4999-8999-999999999999",
    category: "document_review",
    eventCode: "document_correction_required",
    subjectLabel: "Документ вернули на исправление",
    detail: null,
    dueAt: "2026-10-05T09:00:00Z",
    createdAt: "2026-09-16T10:30:00Z",
    readAt: "2026-09-17T07:00:00Z",
  },
];

const noopAction = async () => {};

// PORT-8c: фикстуры экранов тестов повторяют формы E2 DTO
// (AssessmentCatalog/AssessmentAttempt из student-assessment-contract).
const testsStrings = getPortalStrings("tests", "ru");

const assessmentMetadata = {
  title: "Английский",
  description: "36 заданий: грамматика, слова в контексте и чтение.",
  instructions: ["Выбирайте один ответ на задание.", "Можно прерваться и продолжить позже."],
  limitations: ["Это не сертификат уровня языка."],
  bands: [{ id: "b1", label: "Уверенная база на этом наборе заданий" }],
  recommendations: { grammar: "Повторите времена глагола на новых примерах." },
};

const assessmentCatalogFixture = {
  instruments: [
    {
      instrumentKey: "english36",
      versionId: "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      version: "1.0.0",
      locale: "ru",
      metadata: assessmentMetadata,
      questionCount: 36,
      draftAttemptId: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      latestCompletedAttemptId: null,
    },
    {
      instrumentKey: "orvis92",
      versionId: "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
      version: "1.0.0",
      locale: "ru",
      metadata: {
        ...assessmentMetadata,
        title: "Карта интересов",
        description: "92 утверждения о занятиях: что вам ближе.",
      },
      questionCount: 92,
      draftAttemptId: null,
      latestCompletedAttemptId: "ccccccc2-cccc-4ccc-8ccc-ccccccccccc2",
    },
  ],
  attempts: [
    {
      attemptId: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      instrumentKey: "english36",
      version: "1.0.0",
      status: "draft",
      revision: 4,
      answeredCount: 12,
      questionCount: 36,
      createdAt: "2026-09-17T10:00:00Z",
      updatedAt: "2026-09-18T10:00:00Z",
      completedAt: null,
    },
    {
      attemptId: "ccccccc2-cccc-4ccc-8ccc-ccccccccccc2",
      instrumentKey: "orvis92",
      version: "1.0.0",
      status: "completed",
      revision: 9,
      answeredCount: 92,
      questionCount: 92,
      createdAt: "2026-09-10T10:00:00Z",
      updatedAt: "2026-09-11T10:00:00Z",
      completedAt: "2026-09-11T10:00:00Z",
    },
  ],
};

const draftQuestions = [
  {
    id: "grammar-01",
    prompt: "Choose the correct verb form:\nThe results ___ ready.",
    options: [
      { id: "a", label: "is" },
      { id: "b", label: "are" },
      { id: "unknown", label: "Не знаю" },
    ],
    topic: "grammar",
  },
];

const draftAttemptFixture = {
  attemptId: "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
  instrumentKey: "english36",
  versionId: "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  version: "1.0.0",
  locale: "ru",
  status: "draft",
  revision: 4,
  metadata: assessmentMetadata,
  questions: draftQuestions,
  answers: {},
  result: null,
  createdAt: "2026-09-17T10:00:00Z",
  updatedAt: "2026-09-18T10:00:00Z",
  completedAt: null,
};

const englishResultAttemptFixture = {
  ...draftAttemptFixture,
  attemptId: "ddddddd3-dddd-4ddd-8ddd-ddddddddddd3",
  status: "completed",
  completedAt: "2026-09-18T11:00:00Z",
  answers: { "grammar-01": "a" },
  result: {
    instrumentKey: "english36",
    version: "1.0.0",
    metadata: {
      ...assessmentMetadata,
      blueprint: [{ questionId: "grammar-01", skill: "verb-forms" }],
      skillLabels: { "verb-forms": "Формы глагола" },
    },
    answeredCount: 1,
    questionCount: 1,
    completedAt: "2026-09-18T11:00:00Z",
    english: {
      correctCount: 1,
      totalCount: 1,
      band: "b1",
      topics: [{ topic: "grammar", correctCount: 1, totalCount: 1 }],
      feedback: [
        {
          questionId: "grammar-01",
          selectedOptionId: "a",
          correctOptionId: "b",
          correct: false,
          explanation: "Подлежащее во множественном числе требует are.",
          topic: "grammar",
        },
      ],
    },
  },
};

const ORVIS_SCALE_IDS = [
  "leadership",
  "organization",
  "altruism",
  "creativity",
  "analysis",
  "production",
  "adventure",
  "erudition",
];

const orvisResultAttemptFixture = {
  ...draftAttemptFixture,
  attemptId: "eeeeeee4-eeee-4eee-8eee-eeeeeeeeeee4",
  instrumentKey: "orvis92",
  status: "completed",
  completedAt: "2026-09-11T10:00:00Z",
  questions: [],
  answers: {},
  metadata: { ...assessmentMetadata, title: "Карта интересов" },
  result: {
    instrumentKey: "orvis92",
    version: "1.0.0",
    metadata: {
      ...assessmentMetadata,
      title: "Карта интересов",
      scales: ORVIS_SCALE_IDS.map((id) => ({
        id,
        label: testsStrings[`scale.${id}`],
        description: "Насколько близки занятия этой группы.",
      })),
      professions: [
        {
          id: "software-developer",
          title: "Разработчик программного обеспечения",
          scaleIds: ["analysis"],
          summary: "Проектирует и пишет программы.",
          tasks: ["Разбирает задачу", "Пишет и проверяет код"],
          skills: ["Алгоритмы", "Внимание к деталям"],
          studyDirections: ["Информатика"],
          tryActivity: "Соберите маленькую страницу-визитку.",
          careerPath: ["Стажёр", "Инженер"],
          editorialNote: "Редакционный пример EVO.",
          source: {
            url: "https://www.onetonline.org/link/summary/15-1252.00",
            occupationId: "15-1252.00",
            version: "28.2",
            retrievedOn: "2026-09-01",
            license: "CC BY 4.0",
            licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
          },
        },
        {
          id: "nurse",
          title: "Медицинская сестра / медбрат",
          scaleIds: ["altruism"],
          summary: "Помогает пациентам и врачам.",
          tasks: ["Наблюдает за состоянием пациентов"],
          skills: ["Внимательность"],
          studyDirections: ["Сестринское дело"],
          tryActivity: "Пройдите короткий курс первой помощи.",
          editorialNote: "Редакционный пример EVO.",
          source: {
            url: "https://www.onetonline.org/link/summary/29-1141.00",
            occupationId: "29-1141.00",
            version: "28.2",
            retrievedOn: "2026-09-01",
            license: "CC BY 4.0",
            licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
          },
        },
      ],
      professionAttribution: "Профили основаны на данных O*NET®.",
    },
    answeredCount: 92,
    questionCount: 92,
    completedAt: "2026-09-11T10:00:00Z",
    orvis: {
      scales: ORVIS_SCALE_IDS.map((id, index) => ({
        scale: id,
        rawSum: 40 - index,
        itemCount: 12,
        mean: 4.4 - index * 0.3,
      })),
      topScales: ["analysis", "creativity"],
    },
  },
};

const professionsStrings = getPortalStrings("professions", "ru");
const professionCards = [
  {
    cardId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    cardKey: "software-developer",
    version: "1.1.0",
    titleRu: "Разработчик программного обеспечения",
    titleKy: "Программалык камсыздоону иштеп чыгуучу",
    orvisScales: ["analysis", "creativity"],
    summaryRu: "Пишет программы и приложения и находит ошибки в коде.",
    summaryKy: "Программаларды жана тиркемелерди жазып, коддогу каталарды табат.",
  },
  {
    cardId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    cardKey: "nurse",
    version: "1.0.0",
    titleRu: "Медицинская сестра / медбрат",
    titleKy: "Медайым",
    orvisScales: ["altruism"],
    summaryRu: null,
    summaryKy: null,
  },
];
// Три карточки для итога Эви: две общие и аналитик данных (у медсестры нет строки «чем занимается» — она не рисуется).
const eviCards = [
  professionCards[0],
  professionCards[1],
  {
    cardId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    cardKey: "data-scientist",
    titleRu: "Аналитик данных",
    summaryRu: "Ищет закономерности в данных и помогает принимать решения.",
  },
];

function eviPage(child) {
  return createElement(
    "main",
    { className: "pt-page pt-prof-page pt-prof-page-evi" },
    createElement("header", { className: "pt-page-header" }, createElement("h1", { className: "pt-page-title" }, professionsStrings.title)),
    createElement(ProfessionsTabs, { view: "evi", strings: professionsStrings }),
    child,
  );
}
const profileStrings = getPortalStrings("profile", "ru");
const consultationStrings = getPortalStrings("consultation", "ru");

// PORT-9c: фикстуры «Главной» повторяют формы существующих read model
// (LearningModule движка 198, AssessmentCatalog E2, PublishedUniversity 148).
const homeStrings = getPortalStrings("home", "ru");
const HOME_NOW = new Date("2026-09-20T12:00:00Z");
const timelineStrings = getPortalStrings("timeline", "ru");
const timelineOptions = studyCountryOptions("ru", { undecided: true }).map((option) => ({
  code: option.code === STUDY_COUNTRY_UNDECIDED ? TIMELINE_UNDECIDED : option.code,
  label: option.label,
}));
/** Карточка «Выберите страну» (выбора нет) и путь Китая (страна из анкеты). */
const timelineChoose = createElement(CountryTimeline, {
  view: null, readFailed: false, options: timelineOptions, strings: timelineStrings,
});
/**
 * Фото столицы — фон шапки пути на «Главной» (18.11.2026). Адрес на стенде не грузится (нет хранилища): проверяется
 * разметка и контраст текста на подложке; снимки экрана подставляют настоящий файл бакета. Подписи автора и лицензии у
 * фото нет (решение владельца 07.12.2026), поэтому в модели фото их нет.
 */
const beijingPhotoFixture = {
  country: "CN",
  image: {
    src: "/geography/cities/cn-beijing-7288cd4b2583.jpg",
    srcSet: null,
    width: 2000,
    height: 1501,
  },
};
const timelineChina = createElement(CountryTimeline, {
  view: selectCountryTimeline("CN", { locale: "ru", today: "2026-10-16" }),
  readFailed: false, options: timelineOptions, strings: timelineStrings,
  photo: beijingPhotoFixture,
});
/** Путь Китая клиента на этапе «Документы» (строка текущего шага и полоса шагов) — весь путь под шапкой «Главной». */
const chinaJourney = selectStudentJourney({ country: "CN", stage: "documents", locale: "ru", now: new Date("2026-10-16T12:00:00Z") });
/** То же дело завершено: этапа `completed` нет среди этапов пути, отметок по шагам нет. */
const chinaFinished = selectStudentJourney({ country: "CN", stage: "completed", locale: "ru", now: new Date("2026-10-16T12:00:00Z") });
/** Студент без дела (approved): страна выбрана, прогресса по шагам нет, строки текущего шага под шапкой нет. */
const chinaNoCase = selectStudentJourney({ country: "CN", stage: undefined, locale: "ru", now: new Date("2026-10-16T12:00:00Z") });

const learningModulesDraftFixture = [
  {
    moduleId: "f1111111-1111-4111-8111-111111111111",
    moduleKey: "english-basics",
    version: "1.0.0",
    metadata: {
      title_ru: "Английский с нуля",
      title_ky: "Англис тили нөлдөн",
      level_note_ru: "Стартовый уровень",
      level_note_ky: "Баштапкы деңгээл",
    },
    lessonsTotal: 12,
    lessonsCompleted: 3,
    lessons: [
      {
        lessonId: "f2222222-2222-4222-8222-222222222222",
        lessonKey: "lesson-04",
        orderIndex: 4,
        metadata: {
          title_ru: "Вопросы о себе",
          title_ky: "Өзү жөнүндө суроолор",
          goal_ru: "Задавать простые вопросы о себе.",
          goal_ky: "Өзү жөнүндө жөнөкөй суроолорду берүү.",
        },
        exercisesTotal: 8,
        completed: false,
        draftAttemptId: "f3333333-3333-4333-8333-333333333333",
        lastResult: null,
      },
    ],
  },
];

const learningModulesDoneFixture = [
  {
    ...learningModulesDraftFixture[0],
    lessonsCompleted: 12,
    lessons: [
      {
        ...learningModulesDraftFixture[0].lessons[0],
        completed: true,
        draftAttemptId: null,
        lastResult: { correctCount: 7, exercisesTotal: 8 },
      },
    ],
  },
];

// Каталог тестов без черновика — карточка-вход вместо «Продолжить».
const assessmentCatalogNoDraftFixture = {
  instruments: assessmentCatalogFixture.instruments.map((instrument) => ({
    ...instrument,
    draftAttemptId: null,
  })),
  attempts: assessmentCatalogFixture.attempts.filter(
    (attempt) => attempt.status === "completed",
  ),
};

const favoriteUniversityFixture = {
  id: "f4444444-4444-4444-8444-444444444444",
  version: 1,
  publishedAt: "2026-09-01T10:00:00Z",
  content: {
    name: "Universiti Malaya",
    country: "MY",
    city: "Куала-Лумпур",
    overview: "Старейший университет Малайзии.",
    websiteUrl: "https://um.edu.my",
    sourceUrl: "https://um.edu.my",
    verifiedOn: "2026-09-01",
    notes: "",
    photoKey: null,
    programs: [
      {
        id: "f5555555-5555-4555-8555-555555555555",
        title: "Computer Science",
        level: "bachelor",
        duration: "4 года",
        language: "EN",
        summary: "Бакалавриат по информатике.",
        sourceUrl: "https://um.edu.my",
        intakes: [],
      },
    ],
  },
};

/**
 * «Главная» клиента (18.11.2026): первое дело — просроченный аттестат (красная пилюля «просрочено»), за ним паспорт
 * строкой, оплата и остальное под «Ещё N»; в «Моём списке» три вуза; Китай — карточка CSCA и её даты в «Ближайших датах».
 */
const homeOverviewFixture = {
  ...overviewFixture,
  // Порядок сервера — по сроку: просроченный аттестат первым, без срока — последним.
  studentAction: {
    kind: "upload_document",
    label: "Аттестат с приложением",
    dueAt: "2026-09-17T09:00:00Z",
    documentSlotId: "11111111-1111-4111-8111-111111111111",
  },
  studentActions: [
    {
      kind: "upload_document",
      label: "Аттестат с приложением",
      dueAt: "2026-09-17T09:00:00Z",
      documentSlotId: "11111111-1111-4111-8111-111111111111",
    },
    {
      kind: "upload_document",
      label: "Загранпаспорт",
      dueAt: "2026-09-25T09:00:00Z",
      documentSlotId: "a1111111-1111-4111-8111-111111111111",
    },
    overviewFixture.studentActions[0],
    {
      kind: "upload_document",
      label: "Фото 3×4",
      dueAt: null,
      documentSlotId: "a2222222-2222-4222-8222-222222222222",
    },
  ],
};
const homeFavoritesFixture = [
  favoriteUniversityFixture,
  {
    ...favoriteUniversityFixture,
    id: "f7777777-7777-4777-8777-777777777777",
    // Дедлайн через 25 дней: попадает в «Ближайшие даты» строкой «Wuhan University: последний день подачи».
    content: {
      ...favoriteUniversityFixture.content,
      name: "Wuhan University",
      country: "CN",
      city: "Ухань",
      programs: favoriteUniversityFixture.content.programs.map((program) => ({
        ...program,
      })),
    },
  },
  {
    ...favoriteUniversityFixture,
    id: "f8888888-8888-4888-8888-888888888888",
    content: { ...favoriteUniversityFixture.content, name: "Zhejiang University", country: "CN", city: "Ханчжоу", programs: [] },
  },
];
/**
 * «Мои программы» клиента (18.11.2026): программа в Wuhan University со сроком подачи 5 октября — её строка в «Ближайших
 * датах» заменяет общую строку вуза из избранного.
 */
const homePreparationsFixture = [
  {
    applicationId: "fa111111-1111-4111-8111-111111111111",
    studentCaseId: "33333333-3333-4333-8333-333333333333",
    institutionId: "f7777777-7777-4777-8777-777777777777",
    programId: "f5555555-5555-4555-8555-555555555555",
    intakeId: "fb111111-1111-4111-8111-111111111111",
    publicationId: "fc111111-1111-4111-8111-111111111111",
    publicationVersion: 1,
    catalogLevel: "bachelor",
    applicationDegree: "bachelor",
    selectedAt: "2026-09-10T08:00:00Z",
    deadlineStateAtSelection: "confirmed",
    applicationStatus: "preparation",
    applicationVersion: "1",
    content: {
      ...favoriteUniversityFixture.content,
      name: "Wuhan University",
      country: "CN",
      city: "Ухань",
      programs: favoriteUniversityFixture.content.programs.map((program) => ({
        ...program,
      })),
    },
  },
];
/** Своя анкета ученика до договора: отправлена 10 сентября, одобрена 12 сентября. */
const homeApplicationFixture = { status: "approved", submittedAt: "2026-09-10T08:00:00Z", decidedAt: "2026-09-12T10:00:00Z" };

/** Главная трека CSCA в той форме, что читает «Главная» (learning_track_home_v1): программа из фикстуры, одна будущая сессия. */
const cscaHomeFixture = {
  ...parseCscaHome(require(join(ROOT, "tests/fixtures/portal-csca/track-home.json"))),
  today: "2026-09-20",
  serverNow: "2026-09-20T12:00:00Z",
  sessions: [
    {
      sessionKey: "2026-10",
      examFrom: "2026-10-31",
      examTo: "2026-11-01",
      registrationOpensAt: "2026-08-15T00:00:00Z",
      registrationClosesAt: "2026-09-26T15:59:59Z",
      sourceUrl: "https://www.csca.cn",
      verifiedOn: "2026-09-01",
    },
  ],
  targetSessionKey: null,
};
const homeChinaChoice = { country: "CN" };
const homeCscaCard = selectCscaHomeCard({
  choice: homeChinaChoice,
  home: cscaHomeFixture,
  locale: "ru",
  cscaStrings: getPortalStrings("csca", "ru"),
  homeStrings,
});
const homeList = (favorites, programsCount = 0) => createElement(
  HomeList,
  { boxed: true, view: "universities", favoritesCount: favorites.length, programsCount, locale: "ru" },
  createElement(HomeFavorites, { favorites, total: favorites.length, locale: "ru", now: HOME_NOW }),
);

/** Ответы portal_ai_consent_get_v1 в форме сервера (миграция 320). */
const aiConsentAsked = {
  status: null,
  policyVersion: null,
  decidedAt: null,
  currentPolicyVersion: "2026-10-25",
};
const aiConsentGranted = {
  status: "granted",
  policyVersion: "2026-10-25",
  decidedAt: "2026-10-25T10:30:00+00:00",
  currentPolicyVersion: "2026-10-25",
};
const aiConsentDeclined = { ...aiConsentGranted, status: "declined" };
const aiConsentStrings = getPortalStrings("aiConsent", "ru");
const consentGateStrings = getPortalStrings("consentGate", "ru");

/** «Занятия» CSCA (31.12.2026): шапка и вкладки как на странице, ниже настоящий вид с фикстурой главной трека. */
const cscaStrings = getPortalStrings("csca", "ru");
const cscaLessonsSurface = (name, fixture) => ({
  name,
  html: renderSurface(
    "CSCA — занятия — a11y",
    createElement(
      "main",
      { className: "pt-page cs-page" },
      createElement("header", { className: "cs-head" }, createElement("h1", { className: "cs-head-title" }, "CSCA")),
      createElement(
        "nav",
        { className: "cs-tabs", "aria-label": cscaStrings.tabsLabel },
        createElement("a", { className: "cs-tab", href: "/portal/csca", "aria-current": "true" }, cscaStrings["tab.lessons"]),
        createElement("a", { className: "cs-tab", href: "/portal/csca?view=about" }, cscaStrings["tab.about"]),
      ),
      createElement(CscaLessonsView, { home: parseCscaHome(require(join(ROOT, fixture))), locale: "ru", strings: cscaStrings }),
    ),
    CSCA_CSS,
  ),
});

const surfaces = [
  {
    name: "admission-overview",
    html: renderSurface(
      "Моё поступление — a11y",
      pageShell(
        null,
        admission.overviewTitle,
        null,
        createElement(
          Fragment,
          null,
          createElement(OverviewView, { overview: overviewFixture, pending: false, locale: "ru" }),
          // 08.11.2026: весь «Путь поступления» стоит между плитками и вкладками.
          timelineChina,
        ),
      ),
    ),
  },
  // Выбор страны пути (страны ещё нет) — отдельной поверхностью: якорь #path на странице один.
  {
    name: "admission-path-choose",
    html: renderSurface(
      "Моё поступление — выбор страны пути — a11y",
      pageShell(null, admission.overviewTitle, null, timelineChoose),
    ),
  },
  {
    name: "admission-documents",
    html: renderSurface(
      "Документы — a11y",
      pageShell(
        null,
        admission.documentsTitle,
        null,
        createElement(DocumentsView, { documents: documentsFixture, locale: "ru" }),
      ),
    ),
  },
  {
    name: "admission-notifications",
    html: renderSurface(
      "Уведомления — a11y",
      pageShell(
        null,
        admission.notificationsTitle,
        null,
        createElement(NotificationsView, {
          notifications: notificationsFixture,
          markReadAction: noopAction,
          markAllReadAction: noopAction,
          locale: "ru",
        }),
      ),
    ),
  },
  {
    name: "tests-catalog",
    html: renderSurface(
      "Тесты — a11y",
      pageShell(
        null,
        testsStrings.title,
        null,
        createElement(TestsCatalog, { catalog: assessmentCatalogFixture, locale: "ru" }),
      ),
    ),
  },
  {
    name: "tests-runner",
    html: renderSurface(
      "Тест — раннер — a11y",
      pageShell(
        testsStrings.backToCatalog,
        assessmentMetadata.title,
        assessmentMetadata.description,
        createElement(AssessmentRunner, {
          instrument: assessmentCatalogFixture.instruments[0],
          initialAttempt: draftAttemptFixture,
          locale: "ru",
        }),
      ),
    ),
  },
  {
    name: "tests-results",
    html: renderSurface(
      "Тест — результаты — a11y",
      pageShell(
        testsStrings.backToCatalog,
        assessmentMetadata.title,
        assessmentMetadata.description,
        createElement(
          "div",
          null,
          createElement(AssessmentResults, { attempt: englishResultAttemptFixture, locale: "ru" }),
          createElement(AssessmentResults, { attempt: orvisResultAttemptFixture, locale: "ru" }),
        ),
      ),
    ),
  },
  {
    name: "professions-and-profile-forms",
    html: renderSurface(
      "Профессии и профиль — a11y",
      pageShell(
        null,
        professionsStrings.title,
        null,
        createElement(
          "div",
          null,
          // Верх «Профессий» — вход в подбор с Эви вместо карточки теста (решение владельца 17.11.2026).
          createElement(ProfessionsEviHero, { strings: professionsStrings }),
          createElement(ProfessionMatches, {
            matches: [{ card: professionCards[0], percent: 87, reasons: ["analysis"] }],
            locale: "ru",
            strings: professionsStrings,
          }),
          createElement(ProfessionsBrowser, {
            cards: professionCards,
            activeScale: null,
            locale: "ru",
            strings: professionsStrings,
          }),
          createElement(
            "section",
            { "aria-label": profileStrings.languageHeading, className: "pt-card" },
            createElement(LanguageSwitch, { locale: "ru" }),
            createElement(ConsultationRequest, {
              initialOpenRequest: null,
              strings: consultationStrings,
            }),
            createElement(AccountDeletionPanel, {
              initialRequest: null,
              strings: getPortalStrings("accountDeletion", "ru"),
              look: "portal",
            }),
          ),
        ),
      ),
    ),
  },
  // PORT-9c: «Главная» — оба tier'а: approved (черновики урока/теста,
  // избранное с интейком, анкета-статус) и assisted (действия дела первым
  // блоком, «модуль пройден», вход в тесты, пустое избранное).
  {
    name: "home-approved",
    html: renderSurface(
      "Главная — approved — a11y",
      pageShell(
        null,
        homeStrings.title,
        null,
        createElement(HomeView, {
          tier: "approved",
          displayName: "Айгерим Асанова",
          studyCountry: "Китай",
          overview: null,
          overviewFailed: false,
          favorites: [favoriteUniversityFixture],
          favoritesTotal: 1,
          list: homeList([favoriteUniversityFixture]),
          // Анкета с датами; избранный вуз со сроком позже 60 дней — строка «Дальше» вместо «Дат пока нет».
          application: homeApplicationFixture,
          // Страны нет: выбор страны первым блоком под шапкой, карточки пути нет.
          journey: null,
          countryChoice: timelineChoose,
          // Китай до договора: карточка CSCA с красной кнопкой на следующий шаг.
          csca: createElement(CscaHomeCard, { view: homeCscaCard, primary: true }),
          locale: "ru",
          now: HOME_NOW,
        }),
      ),
    ),
  },
  {
    name: "home-assisted",
    html: renderSurface(
      "Главная — assisted — a11y",
      pageShell(
        null,
        homeStrings.title,
        null,
        createElement(HomeView, {
          tier: "assisted",
          displayName: "Айгерим Асанова",
          studyCountry: "Китай",
          // 18.11.2026: в шапке набор пути и отсчёт до ближайшей даты.
          intake: chinaJourney.view.intake.label,
          overview: homeOverviewFixture,
          overviewFailed: false,
          news: notificationsFixture,
          favorites: homeFavoritesFixture,
          favoritesTotal: homeFavoritesFixture.length,
          list: homeList(homeFavoritesFixture, homePreparationsFixture.length),
          preparations: homePreparationsFixture,
          dates: cscaHomeDates({ choice: homeChinaChoice, home: cscaHomeFixture, homeStrings }),
          csca: createElement(CscaHomeCard, { view: homeCscaCard }),
          // Со страной шапка «Главной» и весь путь — один блок на фото Пекина, под ним строка текущего шага.
          path: {
            view: chinaJourney.view, progress: chinaJourney.progress, documentsHref: "/portal/documents",
            readFailed: false, options: timelineOptions, strings: timelineStrings,
            photo: beijingPhotoFixture,
            // 19.11.2026: строка под шапкой — «Шаг N из M · дальше — …», как у iPhone.
            stripStrings: { step: homeStrings.stripStep, next: homeStrings.stripNext, done: homeStrings.stripDone },
            stage: "documents",
          },
          locale: "ru",
          now: HOME_NOW,
        }),
      ),
    ),
  },
  // 19.11.2026: дело завершено — строка под шапкой «Поступление завершено», без полосы и отметок (прогресса по шагам нет).
  {
    name: "home-path-finished",
    html: renderSurface(
      "Главная — дело завершено — a11y",
      pageShell(
        null,
        homeStrings.title,
        null,
        createElement(HomeView, {
          tier: "assisted",
          displayName: "Айгерим Асанова",
          studyCountry: "Китай",
          intake: chinaJourney.view.intake.label,
          overview: null,
          overviewFailed: false,
          news: [],
          favorites: [],
          favoritesTotal: 0,
          list: null,
          preparations: [],
          dates: [],
          csca: null,
          path: {
            view: chinaFinished.view, progress: chinaFinished.progress, documentsHref: "/portal/documents",
            readFailed: false, options: timelineOptions, strings: timelineStrings,
            photo: beijingPhotoFixture,
            stripStrings: { step: homeStrings.stripStep, next: homeStrings.stripNext, done: homeStrings.stripDone },
            stage: "completed",
          },
          locale: "ru",
          now: HOME_NOW,
        }),
      ),
    ),
  },
  // 07.12.2026: страна выбрана, дела нет — в шапке «Главной» только «Все шаги» (кнопки «Сменить страну» нет: страну меняют
  // в «Профиле»), строки текущего шага под шапкой нет.
  {
    name: "home-approved-path",
    html: renderSurface(
      "Главная — approved, страна выбрана — a11y",
      pageShell(
        null,
        homeStrings.title,
        null,
        createElement(HomeView, {
          tier: "approved",
          displayName: "Айгерим Асанова",
          studyCountry: "Китай",
          intake: chinaNoCase.view.intake.label,
          overview: null,
          overviewFailed: false,
          favorites: [favoriteUniversityFixture],
          favoritesTotal: 1,
          list: homeList([favoriteUniversityFixture]),
          application: homeApplicationFixture,
          path: {
            view: chinaNoCase.view, progress: chinaNoCase.progress, documentsHref: null,
            readFailed: false, options: timelineOptions, strings: timelineStrings,
            photo: beijingPhotoFixture,
            stripStrings: { step: homeStrings.stripStep, next: homeStrings.stripNext, done: homeStrings.stripDone },
            stage: undefined,
          },
          locale: "ru",
          now: HOME_NOW,
        }),
      ),
    ),
  },
  // 356: экран «Конфиденциальность» при первом входе (две обязательные галочки), без оболочки кабинета.
  {
    name: "consent-gate",
    html: renderSurface(
      "Конфиденциальность — a11y",
      createElement(
        "main",
        { className: "pt-gate" },
        createElement(
          "section",
          { "aria-labelledby": "consent-gate-title", className: "pt-gate-card" },
          createElement("h1", { id: "consent-gate-title", className: "pt-gate-title" }, consentGateStrings.title),
          createElement("p", { className: "pt-gate-lead" }, consentGateStrings.lead),
          createElement(ConsentGateForm, {
            strings: consentGateStrings,
            requestId: "0b9b3a4e-5c1d-4f6e-8a2b-7d3c9e1f2a4b",
            next: "/portal",
          }),
        ),
      ),
    ),
  },
  // «Профиль → Страна поступления» (владелец, 07.12.2026): единственное место смены страны. Четыре состояния подряд:
  // страна из анкеты и «Пока не решил», сохранённые (выбор закрыт, тихая кнопка «Сменить страну»), выбора нет (выбор
  // открыт сразу) и выбор не прочитался (тот же выбор и сообщение).
  {
    name: "profile-country",
    html: renderSurface(
      "Профиль — Страна поступления — a11y",
      pageShell(
        null,
        profileStrings.title,
        null,
        createElement(
          "div",
          { className: "pt-profile-sections" },
          ...[
            { choice: "MY", source: "application", readFailed: false },
            { choice: TIMELINE_UNDECIDED, source: "saved", readFailed: false },
            { choice: null, source: "none", readFailed: false },
            { choice: null, source: null, readFailed: true },
          ].map((state, index) =>
            createElement(
              "section",
              { key: index, "aria-labelledby": `portal-profile-country-${index}`, className: "pt-profile-card" },
              createElement(
                "h2",
                { id: `portal-profile-country-${index}`, className: "pt-section-title" },
                createElement(ProfileIcon, { name: "country" }),
                timelineStrings.choiceGroup,
              ),
              createElement(CountryChoiceSetting, { ...state, options: timelineOptions, strings: timelineStrings }),
            )),
        ),
      ),
    ),
  },
  // Секция «Конфиденциальность» в «Профиле» (14.11.2026): две ссылки, строка согласия на ИИ-помощников во всех
  // состояниях подряд (разрешено, не разрешено, не выбрано) и удаление аккаунта, без объяснений о данных.
  {
    name: "profile-ai-consent",
    html: renderSurface(
      "Профиль — Конфиденциальность — a11y",
      pageShell(
        null,
        profileStrings.title,
        null,
        createElement(
          Fragment,
          null,
          // Карточка студента (03.11.2026; без круга с инициалами с 07.12.2026): имя, почта, «Выйти», ссылка.
          createElement(ProfileHero, {
            displayName: "Айбек Токтогулов",
            chips: ["Малайзия", `${admission.stageTerm}: ${admission["stage.applications"]}`],
            action: createElement(
              "form",
              null,
              createElement("button", { type: "button", className: "pt-btn-ghost" }, profileStrings.logout),
            ),
            footer: createElement(
              "a",
              { href: "/portal/tests", className: "pt-profile-row-link" },
              createElement(ProfileIcon, { name: "tests" }),
              createElement("span", null, profileStrings.testsLink),
              createElement("span", { "aria-hidden": "true" }, "→"),
            ),
          }),
          createElement(
            "div",
            { className: "pt-profile-sections" },
            ...[aiConsentGranted, aiConsentDeclined, aiConsentAsked].map((consent, index) =>
              createElement(
                "section",
                {
                  key: index,
                  "aria-labelledby": `portal-profile-privacy-${index}`,
                  className: "pt-profile-card",
                },
                createElement(
                  "h2",
                  { id: `portal-profile-privacy-${index}`, className: "pt-section-title" },
                  createElement(ProfileIcon, { name: "privacy" }),
                  profileStrings.privacyHeading,
                ),
                createElement(
                  "ul",
                  { className: "pt-privacy-list", role: "list" },
                  createElement(
                    "li",
                    { className: "pt-privacy-item" },
                    createElement(
                      "a",
                      { className: "pt-privacy-link", href: "https://evoadmissions.com/ru/privacy/", target: "_blank", rel: "noopener noreferrer" },
                      createElement("span", null, profileStrings.privacyPolicy),
                      createElement("span", { "aria-hidden": "true" }, "↗"),
                    ),
                  ),
                  createElement(
                    "li",
                    { className: "pt-privacy-item" },
                    createElement(
                      "a",
                      { className: "pt-privacy-link", href: "https://evoadmissions.com/ru/support/", target: "_blank", rel: "noopener noreferrer" },
                      createElement("span", null, profileStrings.supportLink),
                      createElement("span", { "aria-hidden": "true" }, "↗"),
                    ),
                  ),
                  createElement(
                    "li",
                    { className: "pt-privacy-item pt-privacy-item-block" },
                    createElement(AiConsentSettingsRow, { initialConsent: consent, strings: aiConsentStrings }),
                  ),
                  createElement(
                    "li",
                    { className: "pt-privacy-item pt-privacy-item-block" },
                    createElement(AccountDeletionPanel, {
                      initialRequest: null,
                      strings: getPortalStrings("accountDeletion", "ru"),
                      look: "portal",
                    }),
                  ),
                ),
              )),
          ),
        ),
      ),
    ),
  },
  // «Профиль → Приложение EVO для iPhone» (29.11.2026): карточка с официальным значком App Store и строкой Apple об авторских
  // правах, на русском и на кыргызском. Значок один, чёрный с серой рамкой, в обеих темах: спека гоняет обе.
  {
    name: "profile-app-store",
    html: renderSurface(
      "Профиль — Приложение для iPhone — a11y",
      pageShell(
        null,
        profileStrings.title,
        null,
        createElement(
          "div",
          { className: "pt-profile-sections" },
          ...["ru", "ky"].map((locale) => {
            const strings = getPortalStrings("appStore", locale);
            return createElement(
              "section",
              { key: locale, lang: locale, "aria-labelledby": `portal-profile-app-${locale}`, className: "pt-profile-card" },
              createElement(
                "h2",
                { id: `portal-profile-app-${locale}`, className: "pt-section-title" },
                createElement(ProfileIcon, { name: "app" }),
                strings.heading,
              ),
              createElement(
                "div",
                { className: "pt-app-row" },
                createElement("p", { className: "pt-profile-hint" }, strings.hint),
                createElement(AppStoreBadge, { locale }),
              ),
              createElement("p", { className: "pt-app-credit" }, strings.credit),
            );
          }),
        ),
      ),
    ),
  },
  // Вкладка «Подбор с Эви» (решение владельца 16.11.2026; сцена и живой робот — 17.11): начало разговора, разговор
  // в середине (несколько вариантов ответа), итог из трёх профессий каталога, сбой с «Повторить», Эви без модели и
  // лист выражений робота для просмотра владельцем. Экрана «разрешите ИИ-помощников» нет: согласие дают при регистрации.
  {
    name: "professions-evi-intro",
    html: renderSurface("Профессии — Эви, начало — a11y", eviPage(createElement(EviChat, { strings: professionsStrings }))),
  },
  {
    name: "professions-evi-chat",
    html: renderSurface(
      "Профессии — Эви, разговор — a11y",
      eviPage(createElement(EviChat, {
        strings: professionsStrings,
        initialMessages: [
          { role: "assistant", text: professionsStrings["evi.greeting"], mood: "happy" },
          { role: "user", text: professionsStrings["evi.starterUnsure"] },
          { role: "assistant", text: "Это нормально, мало кто знает заранее. Когда в последний раз время пролетело незаметно?", mood: "talk" },
          { role: "user", text: "вчера монтировал ролик про нашу футбольную команду" },
          {
            role: "assistant",
            text: "Монтаж про свою команду: значит, и история, и картинка. Что приятнее, снимать самому или собирать из чужого?",
            mood: "happy",
            links: [{ kind: "university", id: "11111111-1111-4111-8111-111111111111", label: "Demo Design Institute" }, { kind: "country", code: "CN", label: "Китай" }, { kind: "curator" }],
          },
        ],
        initialOptions: { options: ["Снимать самому", "Собирать и монтировать", "Придумывать идею"], multi: true },
      })),
    ),
  },
  {
    name: "professions-evi-results",
    html: renderSurface(
      "Профессии — Эви, итог — a11y",
      eviPage(createElement(EviChat, {
        strings: professionsStrings,
        initialMessages: [
          { role: "user", text: "Собираю сайты и делаю игры с друзьями" },
          {
            role: "assistant",
            text: "Вот что вижу: тебе нравится придумывать и сразу пробовать. Три идеи:",
            mood: "eureka",
            results: eviCards.map((card, index) => ({
              cardId: card.cardId,
              cardKey: card.cardKey,
              title: card.titleRu,
              summary: card.summaryRu,
              why: ["Ты любишь информатику и уже делаешь сайты и игры.", "Тебе нравится помогать людям и разбираться, как всё устроено.", "Любишь считать и искать закономерности."][index],
            })),
            links: [{ kind: "consultation" }],
          },
        ],
        initialOptions: { options: ["Расскажи подробнее про первую", "Как выбрать вуз?"], multi: false },
      })),
    ),
  },
  {
    name: "professions-evi-failure",
    html: renderSurface(
      "Профессии — Эви, сбой — a11y",
      eviPage(createElement(EviChat, {
        strings: professionsStrings,
        initialMessages: [
          { role: "assistant", text: professionsStrings["evi.greeting"], mood: "happy" },
          { role: "user", text: professionsStrings["evi.starterIdea"] },
        ],
        initialFailure: "error",
      })),
    ),
  },
  {
    name: "professions-evi-offline",
    html: renderSurface("Профессии — Эви, модель не подключена — a11y", eviPage(createElement(EviChat, { strings: professionsStrings, offline: true }))),
  },
  {
    name: "professions-evi-moods",
    html: renderSurface(
      "Эви — выражения — a11y",
      createElement(
        "main",
        { className: "pt-page" },
        createElement("header", { className: "pt-page-header" }, createElement("h1", { className: "pt-page-title" }, "Выражения Эви")),
        createElement(
          "div",
          { className: "pt-evi pt-evi-gate", style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: "16px" } },
          ...[["idle", false, "Ждёт"], ["talk", false, "Говорит"], ["idle", true, "Слушает"], ["happy", false, "Радуется"], ["wow", false, "Удивлён"], ["thinking", false, "Думает"], ["eureka", false, "Придумал!"]]
            .map(([face, listening, caption]) => createElement(
              "figure",
              { key: caption, style: { display: "grid", justifyItems: "center", gap: "8px", margin: 0 } },
              createElement(EviRobot, { face, listening }),
              createElement("figcaption", null, caption),
            )),
        ),
      ),
    ),
  },
  cscaLessonsSurface("csca-lessons", "tests/fixtures/portal-csca/track-home.json"),
  cscaLessonsSurface("csca-lessons-new", "mobile/src/test-fixtures/csca/csca_home_fresh.json"),
];

process.stdout.write(JSON.stringify(surfaces));
