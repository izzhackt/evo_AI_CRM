import { AI_AGENTS_MCP_FILE_PATH_PATTERN, AI_AGENTS_MCP_PATH } from "./ai-agents/contract.ts";
import { staffHomeRoute } from "./platform-access.ts";
import type { ActivePlatformActor } from "./platform-auth.ts";
import { STUDENT_PORTAL_UPDATES_PATH } from "./portal-poll-section.ts";

const PLATFORM_STAFF_PAGE_ALLOWLIST = new Set([
  "/",
  "/login",
  "/auth/staff",
  "/access-denied",
  "/platform-pending",
  "/main",
  "/pipeline",
  "/admissions-pipeline",
  "/inbox",
  // «Быстрые ответы» (26.12.2026): тексты и PDF для ответов в WhatsApp.
  "/quick-replies",
  "/profile",
  // «Договор» клиента из карточки лида (26.12.2026): только из своей ссылки `?id=`.
  "/profile/contract",
  "/requests",
  // Retired route (unified workflow S1, replaced by /requests, which only the
  // real admin opens since 28.12.2026): kept connected so old bookmarks/links
  // still resolve. The page itself is an unconditional redirect.
  "/admissions-requests",
  "/settings",
  "/knowledge",
  "/marketing",
  // «Партнёры» (B2B): карточка — `?partner=`.
  "/partners",
  "/finance",
  // Набор виджетов «Нового вида» (27.10.2026): страница владельца, права — как у «Финансов».
  "/ui-kit",
  // «ИИ-агент» (план ИИ-агента §12.2): подразделы — `?section=`.
  "/ai-agent",
  // «ИИ-агенты» (решение владельца 22.10.2026): хаб; страница агента — ниже по ключу каталога.
  "/ai-agents",
  "/documents",
  "/calendar",
  "/tasks",
  "/team-chat",
  "/messages",
  "/universities",
  "/universities/manage",
  // Университеты v2 (план 7.5): справочник городов с карточкой и курсы валют.
  "/universities/cities",
  "/universities/rates",
]);

const STUDENT_PORTAL_PAGE_ALLOWLIST = new Set([
  "/portal",
  // PORT-9c: «Главная» кабинета (урок hotfix'а release-3: экран без
  // allowlist невидим за прокси).
  "/portal/home",
  "/portal/documents",
  // Retired screen (unified workflow S5): kept connected only so old
  // bookmarks/notification links still resolve. The page itself is an
  // unconditional redirect to /portal, same pattern as /admissions-requests.
  "/portal/applications",
  "/portal/universities",
  "/portal/payments",
  "/portal/notifications",
  "/portal/package-recovery",
  "/portal/tests",
  "/portal/tests/english",
  "/portal/tests/career",
  "/portal/favorites",
  "/portal/profile",
  // 356: экран «Конфиденциальность» при первом входе (две обязательные галочки), без оболочки кабинета.
  "/portal/privacy",
  // PORT-4c: обучение и профессии (движок 198, сид 199).
  "/portal/english",
  "/portal/english/review",
  // S5.1: CSCA (миграции 285, 286); страницы предмета и урок с тестом ниже.
  "/portal/csca",
  "/portal/csca/licenses",
  // 417: бесплатные онлайн-уроки китайского; видимость решает страница (то же правило, что у пункта меню).
  "/portal/chinese",
  "/portal/professions",
  // PORT-5c: сообщения по делу (assisted; граница — RPC миграции 200).
  "/portal/messages",
]);

const STUDENT_AUTH_PAGE_ALLOWLIST = new Set([
  "/auth/callback",
  "/auth/signup-confirmation",
  "/auth/set-password",
  "/auth/account-pending",
  // Student password recovery: public request form and the new-password page
  // that reads only its own path-scoped recovery session (src/proxy.ts).
  "/auth/forgot-password",
  "/auth/reset-password",
  // 342: первый вход с временным паролем от администратора — сначала свой пароль.
  "/auth/new-password",
  "/apply/status",
]);

const STAFF_UNIVERSITY_DETAIL_PATH = /^\/universities\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// «ИИ-агенты»: страница агента — только восемь ключей каталога (contract.ts); вкладки — `?tab=`.
const STAFF_AI_AGENT_PAGE_PATH = /^\/ai-agents\/(?:director|sales|b2b|curator-cn|curator-my|curator-eu|curator-ae|curator-tr)$/;
// «Университеты» по странам (08.11.2026): /universities/country, страна (две заглавные латинские буквы, как в
// parseGeoCountryCode) и город. Город: ключ справочника, «~» (вузы без города) или «~подпись» для города без
// карточки; подпись приходит закодированной (pathname хранит %XX), поэтому разрешены только символы pchar и %XX.
// Существует ли такая страна или город, решает страница (404).
const STAFF_UNIVERSITY_GEO_PATH =
  /^\/universities\/country(?:\/[A-Z]{2}(?:\/(?:[a-z0-9]+(?:-[a-z0-9]+)*|~(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2}){0,1080}))?)?$/;
const STAFF_UNIVERSITY_FORMS_PATH = /^\/universities\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/forms$/i;
const STUDENT_UNIVERSITY_DETAIL_PATH = /^\/portal\/universities\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Университеты v2 (S3): страна и город каталога. Код страны — две строчные
// латинские буквы, город — slug карточки города (2..64); существует ли такая
// страна или город, решает страница (иначе 404).
const STUDENT_UNIVERSITY_PLACE_PATH = /^\/portal\/universities\/country\/[a-z]{2}(?:\/[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9]))?$/;
const STUDENT_PREPARATION_DETAIL_PATH = /^\/portal\/preparations\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_NOTIFICATION_DETAIL_PATH = /^\/portal\/notifications\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_DOCUMENT_NOTIFICATION_DETAIL_PATH = /^\/portal\/document-notifications\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_PACKAGE_NOTIFICATION_DETAIL_PATH = /^\/portal\/package-notifications\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_LESSON_DETAIL_PATH = /^\/portal\/english\/lesson\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// CSCA: сегмент предмета из закрытого списка; открыт ли предмет, решает страница и база (иначе 404).
const STUDENT_CSCA_SUBJECT_PATH = /^\/portal\/csca\/(?:math|physics|chemistry)\/(?:review|progress)$/;
const STUDENT_CSCA_LESSON_PATH = /^\/portal\/csca\/(?:math|physics|chemistry)\/lesson\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_CSCA_TEST_PATH = /^\/portal\/csca\/(?:math|physics|chemistry)\/test\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STUDENT_PROFESSION_DETAIL_PATH = /^\/portal\/professions\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STUDENT_DOCUMENT_VERSION_UPLOAD_PATH =
  /^\/api\/portal\/document-slots\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/versions$/i;
const STUDENT_DOCUMENT_DOWNLOAD_PATH =
  /^\/api\/portal\/document-versions\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;
// Свои договор и чеки студента (миграция 352): только GET, вид файла из закрытого списка.
const STUDENT_CASE_FILE_DOWNLOAD_PATH =
  /^\/api\/portal\/case-files\/(?:contract|receipt|pending_receipt|student_receipt|payment_details_qr)\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;
// PORT-9a (ADR 0030 «Решение» п. 3): the two narrow intake routes of the
// iPhone анкета path. Acceptance rides the PORT-8a bearer pass-through;
// registration is a public intake whose handler owns its whole boundary.
const STUDENT_INVITE_ACCEPTANCE_API_PATH = "/api/portal/invite-acceptance";
const STUDENT_REGISTRATION_API_PATH = "/api/portal/registration";
// Проверка личной ссылки регистрации (341) для приложения: анонимный POST `{invite}`, ответ - только статус ссылки и имя
// для предзаполнения; обработчик сам держит ограничение частоты.
const STUDENT_REGISTRATION_LINK_CHECK_API_PATH = "/api/portal/registration/link-check";
// Native password recovery (#1287): anonymous, same core as /auth/forgot-password.
const STUDENT_PASSWORD_RECOVERY_API_PATH = "/api/portal/password-recovery";
// Мобильное приложение (Expo): вход на сервере (аноним) и смена пароля (Bearer).
const STUDENT_MOBILE_SESSION_API_PATH = "/api/portal/mobile/session";
const STUDENT_MOBILE_PASSWORD_API_PATH = "/api/portal/mobile/password";
// «Подбор с Эви» в приложении: Bearer. POST - тот же ход разговора, что у веб-действия; GET - только «есть ли у сервера
// ключ Эви» (`{ available }`), без тела и без записи.
const STUDENT_MOBILE_EVI_API_PATH = "/api/portal/mobile/evi";

const PRIVATE_DOCUMENT_VERSION_UPLOAD_PATH =
  /^\/api\/v2\/document-slots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/versions$/i;
const PRIVATE_DOCUMENT_DOWNLOAD_PATH =
  /^\/api\/v2\/document-versions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/download$/i;
// «Скачать ZIP» в документах дела: выбранные версии одним архивом (`?versions=`), только этот точный путь.
const PRIVATE_DOCUMENT_ZIP_PATH = "/api/v2/document-versions/zip";
const PRIVATE_COMPANY_FILE_VERSION_UPLOAD_PATH =
  /^\/api\/v3\/company-files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/versions$/i;
const PRIVATE_COMPANY_FILE_DOWNLOAD_PATH =
  /^\/api\/v3\/company-file-versions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/download$/i;
const DOCUMENT_RECOGNITION_JOBS_PATH =
  /^\/api\/v3\/student-cases\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/document-recognition-jobs$/i;
const DOCUMENT_EXPORT_PATH =
  /^\/api\/v3\/student-cases\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/document-exports(?:\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(?:download|reconcile))?$/i;
const UNIVERSITY_TEMPLATE_SOURCE_PATH =
  /^\/api\/v3\/university-forms\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/versions\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/source(?:\/(?:status|preview|page|cancel|reconcile))?$/i;
const PLATFORM_AUDIT_EXPORT_PATH = "/api/platform-audit/export";
// Окно ИИ в чате продаж (план ИИ-агента §4.3): сохранённый ответ и поток SSE
// через CRM, «Вставить в ответ». Агент из браузера недоступен.
const AI_AGENT_ANSWER_PATH =
  /^\/api\/v3\/ai-agent\/conversations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/answer$/i;
const AI_AGENT_INSERT_PATH =
  /^\/api\/v3\/ai-agent\/answers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/insert$/i;
// «Что ИИ знает о клиенте» (P3, §9): GET — память диалога и карточка лида,
// DELETE — «Забыть сводку». Строгий UUID: строчные, версия 1–8, вариант 8–b
// (как `gen_random_uuid()` у диалогов); остальное — 403 прокси.
const AI_AGENT_MEMORY_PATH =
  /^\/api\/v3\/ai-agent\/conversations\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/memory$/;
// «Автоответчик в этом чате» (P4, §11–12.1): GET — состояние автоответчика
// для чата, PUT — исключить чат или вернуть. Тот же строгий UUID, что у памяти.
const AI_AGENT_AUTOSEND_CHAT_PATH =
  /^\/api\/v3\/ai-agent\/conversations\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/autosend$/;
// «ИИ-агент» P2 (план ИИ-агента §4.5, §7, §8): загрузка файла в «Информацию
// для агента», картинка страницы и вырезка «Листа сверки» (обе — через сессию
// и ai_agent_document_v1), «Лаборатория» (состояние, вопрос, «Что не так?»,
// «Применить»). Обработчики повторяют сессию, раздел и право; решает база.
const AI_AGENT_DOCUMENTS_PATH = "/api/v3/ai-agent/documents";
const AI_AGENT_PAGE_IMAGE_PATH =
  /^\/api\/v3\/ai-agent\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/pages\/[1-9][0-9]{0,2}\/image$/i;
const AI_AGENT_CROP_PATH =
  /^\/api\/v3\/ai-agent\/documents\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/crops\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AI_AGENT_LAB_PATH = /^\/api\/v3\/ai-agent\/lab(?:\/(?:ask|critique|apply))?$/;
// Внутренний брокер Storage агента (HMAC своего секрета + аренда документа в
// базе; edge Caddy отвечает 404 на /api/internal/*). Только эти объекты, только
// строчные UUID — тот же шаблон, что разбирает обработчик (ai-agent-storage-broker.ts).
const AI_AGENT_STORAGE_BROKER_PATH =
  /^\/api\/internal\/ai-agent\/storage\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:original|pages\/[1-9][0-9]{0,2}\.png|crops\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png)$/;
// Отправка ночного автоответа (P4, §11 правило 9): HMAC своего секрета,
// выключатель EVO_AI_AGENT_AUTOSEND, тело — только id решения базы. Точный путь.
const AI_AGENT_AUTOSEND_SEND_PATH = "/api/internal/ai-agent/send";
// Телефония Beeline KG (план телефонии §5.1): ВАТС без подписи, ключ `crm_token`
// в теле; обработчик сам проверяет метод, размер, ключ и выключатель.
const TELEPHONY_BEELINE_INBOUND_PATH = "/api/v2/telephony/beeline/inbound";
// WhatsApp через Wazzup (план Wazzup §5.1): вебхук без подписи, секрет - токен в query; обработчик сам проверяет метод,
// хост, токен, размер и аварийный стоп env. Путь НЕ в `@private` edge (Wazzup приходит из интернета), но только на `crm.`.
const WAZZUP_WHATSAPP_INBOUND_PATH = "/api/v2/whatsapp/wazzup/inbound";
// «Настройки → Телефония» (план телефонии §12, срез T4b): две команды сотрудника
// с правом telephony.manage — настройки и сопоставление пользователей ВАТС. Два
// точных пути, только POST (метод проверяет обработчик); остальное под
// /api/v3/telephony закрыто, пока свои срезы не добавят свои (записи T6, набор T7 — ниже).
const TELEPHONY_ADMIN_API_PATHS: ReadonlySet<string> = new Set([
  "/api/v3/telephony/settings",
  "/api/v3/telephony/extensions",
]);
// «Настройки → Интеграции → Подключение WhatsApp» (решение владельца 20.10.2026):
// один точный путь, только POST (метод проверяет обработчик). Обработчик сам требует
// сессию администратора вне просмотра роли; остальное под /api/v3/settings закрыто.
const WHATSAPP_CONNECT_API_PATH = "/api/v3/settings/whatsapp-connect";
const STUDENT_PAYMENT_RECEIPT_UPLOAD_API_PATH = "/api/portal/payment-receipts";
// «Чек студента к уже принятой оплате» (миграция 360): файл к принятой оплате, только доказательство (один multipart POST).
const STUDENT_PAYMENT_PROOF_UPLOAD_API_PATH = "/api/portal/payment-proofs";
// «Реквизиты для оплаты» (миграция 358): сохранение (POST) и QR для предпросмотра администратору (GET); оба сами проверяют сессию администратора.
const PAYMENT_DETAILS_API_PATH = "/api/v3/settings/payment-details";
const PAYMENT_DETAILS_QR_API_PATH = "/api/v3/settings/payment-details/qr";
// «Видео в шагах пути» (миграция 390): загрузка mp4 к ключу пути (POST multipart); обработчик сам требует администратора вне просмотра роли.
const TIMELINE_VIDEOS_API_PATH = "/api/v3/settings/timeline-videos";
// Чек студента для сотрудника (GET, перенаправление на короткую подписанную ссылку); право читать проверяет база.
const STUDENT_RECEIPT_DOWNLOAD_PATH = /^\/api\/v2\/student-payment-receipts\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;
const PLATFORM_PRIVATE_API_ALLOWLIST = new Set([
  "/api/v2/whatsapp/inbound",
  WAZZUP_WHATSAPP_INBOUND_PATH,
  TELEPHONY_BEELINE_INBOUND_PATH,
  "/api/internal/platform-messaging/waha/work",
  "/api/internal/platform-operations/portal-overdue",
  AI_AGENT_AUTOSEND_SEND_PATH,
  // MCP-сервер агентов Claude (ADR 0035): сам проверяет токен агента, IP и
  // включённость агента; сессионных cookie сотрудника у него нет.
  AI_AGENTS_MCP_PATH,
]);
const RETIRED_PLATFORM_ROUTE_ROOTS = [
  "/dashboard",
  "/sales",
  "/clients",
  "/applications",
  "/visa",
  "/portal/legacy",
  "/preview/student",
  "/calls",
  "/chat",
  "/whatsapp",
  "/notifications",
  "/reports",
  "/api/database/status",
  "/api/webhooks/telephony",
] as const;

// Old v2 roots whose name a staff page now uses (`/documents`, `/finance`, `/tasks`, `/settings`, #1328):
// the exact path is the live page, everything below it stays a hidden 404.
const REUSED_PLATFORM_ROUTE_ROOTS = ["/documents", "/finance", "/tasks", "/settings"] as const;

export function platformHomeRoute(
  actor: ActivePlatformActor,
): ReturnType<typeof staffHomeRoute> {
  return staffHomeRoute(actor);
}

/**
 * Retired routes return a hidden 404 before auth or the generic deferred-module
 * redirect. They do not route to a handler and cannot reactivate old runtime.
 */
export function isRetiredPlatformRoute(path: string): boolean {
  return (
    RETIRED_PLATFORM_ROUTE_ROOTS.some((root) => path === root || path.startsWith(`${root}/`)) ||
    REUSED_PLATFORM_ROUTE_ROOTS.some((root) => path.startsWith(`${root}/`))
  );
}

/**
 * Only the authenticated V3 product and its small system surfaces pass proxy.
 * Unknown descendants stay fail-closed with every retired or not-yet-connected
 * route.
 */
export function isConnectedPlatformPage(path: string): boolean {
  return (
    PLATFORM_STAFF_PAGE_ALLOWLIST.has(path) ||
    STAFF_UNIVERSITY_DETAIL_PATH.test(path) ||
    STAFF_UNIVERSITY_FORMS_PATH.test(path) ||
    STAFF_UNIVERSITY_GEO_PATH.test(path) ||
    STAFF_AI_AGENT_PAGE_PATH.test(path) ||
    isConnectedStudentPortalPage(path) ||
    isConnectedStudentAuthPage(path)
  );
}

/** Only implemented Student pages and bounded uuid detail routes. */
export function isConnectedStudentPortalPage(path: string): boolean {
  return STUDENT_PORTAL_PAGE_ALLOWLIST.has(path) || STUDENT_UNIVERSITY_DETAIL_PATH.test(path)
    || STUDENT_UNIVERSITY_PLACE_PATH.test(path)
    || STUDENT_PREPARATION_DETAIL_PATH.test(path)
    || STUDENT_NOTIFICATION_DETAIL_PATH.test(path)
    || STUDENT_DOCUMENT_NOTIFICATION_DETAIL_PATH.test(path)
    || STUDENT_PACKAGE_NOTIFICATION_DETAIL_PATH.test(path)
    || STUDENT_LESSON_DETAIL_PATH.test(path)
    || STUDENT_PROFESSION_DETAIL_PATH.test(path)
    || STUDENT_CSCA_SUBJECT_PATH.test(path)
    || STUDENT_CSCA_LESSON_PATH.test(path)
    || STUDENT_CSCA_TEST_PATH.test(path);
}

/** Auth-only invite surfaces; none grants Student or staff product authority. */
export function isConnectedStudentAuthPage(path: string): boolean {
  return STUDENT_AUTH_PAGE_ALLOWLIST.has(path);
}

const STAFF_NOTIFICATIONS_STATE_PATH = "/api/v3/notifications/state";

/**
 * Лёгкий опрос (A4, docs/PLAN_CHANGES.md 19.10.2026): кабинет студента и
 * колокольчик CRM. Только GET и точный путь. Proxy обновляет сессию, но
 * RPC доступа не делает (бюджет опроса — один RPC): роль и права проверяет
 * сам RPC обработчика, а не-студент или не-сотрудник получает 403.
 */
export function isLightPollApi(path: string, method: string): boolean {
  return method === "GET" && (path === STUDENT_PORTAL_UPDATES_PATH || path === STAFF_NOTIFICATIONS_STATE_PATH);
}

/** Student-only document APIs are connected only for their one exact method. */
export function isConnectedStudentPortalApi(
  path: string,
  method: string,
): boolean {
  return (
    (method === "POST" && STUDENT_DOCUMENT_VERSION_UPLOAD_PATH.test(path))
    || (method === "GET" && STUDENT_DOCUMENT_DOWNLOAD_PATH.test(path))
    || (method === "GET" && STUDENT_CASE_FILE_DOWNLOAD_PATH.test(path))
    || (method === "POST" && path === "/api/portal/application-document-uploads")
    || (method === "GET" && path === "/api/portal/application-document-downloads")
    // «Чеки от студента» (миграция 358): один multipart POST; обработчик сам проверяет сессию или Bearer, студента и платёж.
    || (method === "POST" && path === STUDENT_PAYMENT_RECEIPT_UPLOAD_API_PATH)
    // «Чек студента к уже принятой оплате» (миграция 360): тот же разбор сессии или Bearer, студент и оплата проверяются базой.
    || (method === "POST" && path === STUDENT_PAYMENT_PROOF_UPLOAD_API_PATH)
    // PORT-9a: bearer-only invite acceptance; the handler answers 401 for a
    // missing/rejected credential and never consults cookies.
    || (method === "POST" && path === STUDENT_INVITE_ACCEPTANCE_API_PATH)
    // Мобильная смена пароля: только Bearer, обработчик сам отвечает 401 без токена.
    || (method === "POST" && path === STUDENT_MOBILE_PASSWORD_API_PATH)
    // «Подбор с Эви» в приложении: только Bearer; обработчик отвечает 401 без токена, 403 не-студенту. POST - ход
    // разговора, GET - флаг «Эви отвечает» (читает только окружение сервера).
    || ((method === "POST" || method === "GET") && path === STUDENT_MOBILE_EVI_API_PATH)
  );
}

/**
 * PORT-9a: the anonymous анкета registration intake (account creation at the
 * final wizard step). The handler owns its complete boundary — exact-JSON
 * contract plus the database signup rate limit (migration 177:8-48); the
 * proxy passes the exact path/method through without a session gate, the
 * same class as /api/public/website-leads.
 */
export function isPublicStudentRegistrationApi(
  path: string,
  method: string,
): boolean {
  return method === "POST" && (
    path === STUDENT_REGISTRATION_API_PATH
    || path === "/api/portal/registration/resend"
    // Приложение проверяет личную ссылку до анкеты: обработчик сам ограничивает частоту и отвечает только статусом.
    || path === STUDENT_REGISTRATION_LINK_CHECK_API_PATH
    || path === STUDENT_PASSWORD_RECOVERY_API_PATH
    // Мобильный вход: аноним, обработчик сам владеет ограничением частоты и проверкой пароля.
    || path === STUDENT_MOBILE_SESSION_API_PATH
  );
}

/**
 * These exact service-to-service routes own their HMAC, trusted-edge key or disabled-state
 * checks. They must bypass the staff-cookie refresh flow while still staying
 * in the connected Platform boundary.
 */
export function isConnectedPlatformPrivateApi(path: string): boolean {
  return PLATFORM_PRIVATE_API_ALLOWLIST.has(path) || path === "/api/public/website-leads"
    || AI_AGENT_STORAGE_BROKER_PATH.test(path)
    || AI_AGENTS_MCP_FILE_PATH_PATTERN.test(path);
}

/**
 * Browser-facing Platform APIs that use the proxy's optimistic staff-cookie
 * refresh. Their handlers repeat live authority and record-scope checks. The
 * staff assistant deliberately uses the separate direct-route predicate above
 * because its handler owns the full disabled/configuration/Auth boundary.
 */
const PAYMENT_RECEIPT_UPLOAD_PATH = /^\/api\/v2\/payment-receipts\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAYMENT_RECEIPT_DOWNLOAD_PATH = /^\/api\/v2\/payment-receipt-files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;
// «Телефония Beeline KG» T5 (docs/archive/plans/2026-10-16-telephony-plan.md §9.4, §12): the
// one-tap call result (POST). The handler repeats the staff session, sameOrigin and
// telephony.call.dial; the database decides the lead, the call, the flags and the
// windows. Strict lower-case UUID (version 1-8, variant 8-b, like the AI memory route).
const TELEPHONY_CALL_RESULT_PATH =
  /^\/api\/v3\/telephony\/calls\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/result$/;
// «Телефония Beeline KG» T6 (docs/archive/plans/2026-10-16-telephony-plan.md §7, §12): the recording
// stream proxy (GET, Range). The handler repeats the staff session, the listen right and
// the preview refusal; the database decides the flag, the scope, the state and the limits.
// Strict lower-case UUID (version 1-8, variant 8-b), nothing after it.
const TELEPHONY_RECORDING_PATH =
  /^\/api\/v3\/telephony\/recordings\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// «Телефония Beeline KG» T7 (docs/archive/plans/2026-10-16-telephony-plan.md §6.5, §12): the Call
// button (POST, exact path, no id in the path: the body carries the lead id and the request
// id, never the number). The handler repeats sameOrigin, the staff session, the preview
// refusal and telephony.call.dial; the database decides flags, lead, number, prefixes,
// mapping, limits and idempotency.
const TELEPHONY_DIAL_PATH = "/api/v3/telephony/dial";
// Телефон сотрудника (29.12.2026): the live state of the employee's own calls and the last own calls (GET), attaching an
// own call to the lead created from it (POST). The handlers repeat the staff session, telephony.call.dial and the
// preview / «Смотреть как» refusal; the database decides whose calls and names are visible.
const TELEPHONY_PHONE_PATHS: readonly string[] = ["/api/v3/telephony/phone", "/api/v3/telephony/calls"];
const TELEPHONY_CALL_LINK_PATH =
  /^\/api\/v3\/telephony\/calls\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/link$/;
// «Продажи → WhatsApp» chat (#1157): the read-only auto-refresh pulse and the
// «Показать ранее» older page. Both handlers repeat staff Auth, messaging.read
// and /inbox access; the database readers decide conversation scope.
const INBOX_PULSE_PATH = "/api/v3/inbox/pulse";
// «Смотрит / печатает» в диалоге (POST): the route only forwards to the database ping, which decides access and fan-out (434).
const INBOX_PRESENCE_PATH = "/api/v3/inbox/presence";
// Колонка «Проваленные» «Воронки продаж» (GET, 28.12.2026): страница закрытых лидов. Маршрут требует доступ к /pipeline, строки решает база.
const PIPELINE_CLOSED_LEADS_PATH = "/api/v3/pipeline/closed-leads";
const INBOX_OLDER_MESSAGES_PATH = /^\/api\/v3\/inbox\/conversations\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/messages$/i;
// Фото профиля чата (GET, migration 482): the handler requires staff messaging.read and /inbox access, then the chat
// must be among the member's visible chats with a stored copy. The proxy keeps the handler's own cache header.
const INBOX_AVATAR_PATH = /^\/api\/v3\/inbox\/conversations\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/avatar$/i;
// Chat media (GET): handler requires staff messaging.read; the authenticated
// grant RPC checks communication.read.full and the media's conversation.
const COMMUNICATION_MEDIA_PATH = /^\/api\/v3\/communication-media\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// «Командный чат» attachments (migration 437): POST upload (size/MIME/signature/ClamAV, the database reserves and
// confirms) and GET download (the database checks channel access; a 60 s signed link). Both repeat the staff session.
const TEAM_CHAT_ATTACHMENT_UPLOAD_PATH = "/api/v3/team-chat-attachments";
const TEAM_CHAT_ATTACHMENT_DOWNLOAD_PATH = /^\/api\/v3\/team-chat-attachments\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// «Быстрые ответы» (миграции 461 и 506): загрузка файлов пакета и презентации, просмотр. Право проверяют маршрут и база.
const QUICK_REPLY_UPLOAD_PATH = "/api/v3/quick-replies/uploads";
const QUICK_REPLY_FILE_UPLOAD_PATH = "/api/v3/quick-replies/files";
const QUICK_REPLY_FILE_VIEW_PATH = /^\/api\/v3\/quick-replies\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// «Договор» из данных лида (миграция 464): POST заполняет Word-шаблон. Право проверяют маршрут и база.
const CONTRACT_PATH = "/api/v3/contract";
// «Договор и оплата» contract files: POST upload (case write authority from
// staff_case_agreement_v1, size/MIME/signature/ClamAV) and GET download (case
// read authority).
const CASE_CONTRACT_FILE_UPLOAD_PATH = /^\/api\/v2\/case-contract-files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CASE_CONTRACT_FILE_DOWNLOAD_PATH = /^\/api\/v2\/case-contract-files\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;

// Чеки «Отчёта продаж» (миграция 499): POST загружает файл (менеджер отдела продаж, размер/тип/подпись/ClamAV), GET открывает его
// (кто видит строку отчёта). Право проверяют маршрут и база.
const SALES_RECEIPT_UPLOAD_PATH = /^\/api\/v3\/sales-register-receipts\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SALES_RECEIPT_DOWNLOAD_PATH = /^\/api\/v3\/sales-register-receipts\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/download$/i;

/** The one staff API image the browser may keep (the route sets `private, max-age` for a current version). */
export function isChatAvatarApi(path: string): boolean {
  return INBOX_AVATAR_PATH.test(path);
}

/** Возврат из Google после входа в ящик «Партнёров»: маршрут сам проверяет администратора. */
const B2B_GMAIL_CALLBACK_PATH = "/api/v3/b2b-gmail/callback";

export function isConnectedPlatformApi(path: string): boolean {
  return (
    path === "/api/v3/knowledge/search-canonical" ||
    path === "/api/v3/knowledge/home" ||
    /^\/api\/v3\/knowledge\/(?:list|command|item|blob|download|exports|clients|secrets|source|assistant)(?:\/[0-9a-z-]+){0,2}$/.test(path) ||
    path === PLATFORM_AUDIT_EXPORT_PATH ||
    PAYMENT_RECEIPT_UPLOAD_PATH.test(path) ||
    PAYMENT_RECEIPT_DOWNLOAD_PATH.test(path) ||
    PRIVATE_DOCUMENT_VERSION_UPLOAD_PATH.test(path) ||
    PRIVATE_DOCUMENT_DOWNLOAD_PATH.test(path) ||
    path === PRIVATE_DOCUMENT_ZIP_PATH ||
    path === "/api/v3/application-document-uploads" ||
    path === "/api/v3/application-document-downloads" ||
    PRIVATE_COMPANY_FILE_VERSION_UPLOAD_PATH.test(path) ||
    PRIVATE_COMPANY_FILE_DOWNLOAD_PATH.test(path) ||
    DOCUMENT_RECOGNITION_JOBS_PATH.test(path) ||
    DOCUMENT_EXPORT_PATH.test(path) ||
    UNIVERSITY_TEMPLATE_SOURCE_PATH.test(path) ||
    path === INBOX_PULSE_PATH ||
    path === INBOX_PRESENCE_PATH ||
    INBOX_OLDER_MESSAGES_PATH.test(path) ||
    path === PIPELINE_CLOSED_LEADS_PATH ||
    isChatAvatarApi(path) ||
    TELEPHONY_CALL_RESULT_PATH.test(path) ||
    TELEPHONY_RECORDING_PATH.test(path) ||
    path === TELEPHONY_DIAL_PATH ||
    TELEPHONY_PHONE_PATHS.includes(path) ||
    TELEPHONY_CALL_LINK_PATH.test(path) ||
    COMMUNICATION_MEDIA_PATH.test(path) ||
    path === TEAM_CHAT_ATTACHMENT_UPLOAD_PATH ||
    TEAM_CHAT_ATTACHMENT_DOWNLOAD_PATH.test(path) ||
    path === QUICK_REPLY_UPLOAD_PATH ||
    path === QUICK_REPLY_FILE_UPLOAD_PATH ||
    QUICK_REPLY_FILE_VIEW_PATH.test(path) ||
    path === CONTRACT_PATH ||
    SALES_RECEIPT_UPLOAD_PATH.test(path) ||
    SALES_RECEIPT_DOWNLOAD_PATH.test(path) ||
    CASE_CONTRACT_FILE_UPLOAD_PATH.test(path) ||
    CASE_CONTRACT_FILE_DOWNLOAD_PATH.test(path) ||
    AI_AGENT_ANSWER_PATH.test(path) ||
    AI_AGENT_INSERT_PATH.test(path) ||
    AI_AGENT_MEMORY_PATH.test(path) ||
    AI_AGENT_AUTOSEND_CHAT_PATH.test(path) ||
    path === AI_AGENT_DOCUMENTS_PATH ||
    AI_AGENT_PAGE_IMAGE_PATH.test(path) ||
    AI_AGENT_CROP_PATH.test(path) ||
    AI_AGENT_LAB_PATH.test(path) ||
    TELEPHONY_ADMIN_API_PATHS.has(path) ||
    path === WHATSAPP_CONNECT_API_PATH ||
    path === PAYMENT_DETAILS_API_PATH ||
    path === PAYMENT_DETAILS_QR_API_PATH ||
    path === B2B_GMAIL_CALLBACK_PATH ||
    path === TIMELINE_VIDEOS_API_PATH ||
    STUDENT_RECEIPT_DOWNLOAD_PATH.test(path) ||
    isConnectedPlatformPrivateApi(path)
  );
}

/** Public Student intake only; the status route still verifies its own identity. */
export function isPublicStudentApplicationPage(path: string): boolean {
  return path === "/apply";
}

/** Universal link / App Link association files (docs/mobile/APP_LINKS.md): public, no session, no redirect. */
export function isAppLinksAssociationFile(path: string): boolean {
  return path === "/.well-known/apple-app-site-association" || path === "/.well-known/assetlinks.json";
}

const DOCUMENT_SAMPLE_FILE_PATH = /^\/portal\/document-samples\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:svg|png|jpg|webp|pdf)$/;

/**
 * Образцы справки «что это за документ» (public/portal/document-samples): статичные картинки и пустой бланк
 * медсправки (pdf) без личных данных.
 * Без этого исключения `<img>` в кабинете получал перенаправление на страницу, а не картинку (#1478).
 * Только GET/HEAD, только файл одного уровня по точному шаблону; сессия не читается.
 */
export function isDocumentSampleFile(path: string): boolean {
  return DOCUMENT_SAMPLE_FILE_PATH.test(path);
}

/** Ключ ролика - тот же шаблон, что `TIMELINE_VIDEO_KEY_PATTERN` и CHECK таблицы 390; один уровень, без хвоста. */
const PUBLIC_TIMELINE_VIDEO_PAGE_PATH = /^\/videos\/[a-z][a-z0-9-]{0,31}$/;

/**
 * Страница обучающего ролика пути (миграция 390, Р1 03.12.2026): публичная, без личных данных, открывается из приложения
 * в Safari без входа. Только GET/HEAD (проверяет прокси), только точный шаблон; сессия не читается.
 */
export function isPublicTimelineVideoPage(path: string): boolean {
  return PUBLIC_TIMELINE_VIDEO_PAGE_PATH.test(path);
}

const PUBLIC_QUICK_REPLY_FILE_PATH = /^\/f\/[0-9a-f]{32}$/;

/**
 * Ссылка клиента на большой файл из быстрых ответов (миграция 506, владелец 29.12.2026): без входа, только GET/HEAD и
 * только код из 32 знаков; файл, частоту и срок ссылки проверяет сам маршрут.
 */
export function isPublicQuickReplyFileLink(path: string): boolean {
  return PUBLIC_QUICK_REPLY_FILE_PATH.test(path);
}
