import type { FixedRoleRoute } from "../fixed-role-policy.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { isStaffPreview, staffCanAccessRoute, staffCanSalesTab, staffPresentationCan, staffWorksSales } from "../platform-access.ts";

export type V3NavigationLinkId =
  | "home"
  | "requests"
  | "pipeline"
  | "sales-dynamics"
  | "admissions-pipeline"
  | "admissions-worklist"
  | "universities"
  | "calendar"
  | "tasks"
  | "inbox"
  | "quick-replies"
  | "messages"
  | "team-chat"
  | "documents"
  | "knowledge"
  | "marketing"
  | "partners"
  | "finance"
  | "ai-agents"
  | "settings";

export type V3NavigationLink = Readonly<{
  id: V3NavigationLinkId;
  href: string;
  label: string;
  route: FixedRoleRoute;
}>;

export type V3NavigationGroup = Readonly<{
  id: "sales" | "admissions";
  label: string;
  links: readonly V3NavigationLink[];
  active: boolean;
}>;

type NavigationQuery = Pick<URLSearchParams, "getAll" | "has" | "toString">;

// «Сегодня» (Э3, 26.09.2026): стартовая страница каждой роли — очередь того,
// что пора сделать; id и адрес прежние.
const HOME: V3NavigationLink = {
  id: "home", href: "/main", route: "/main", label: "Сегодня",
};
const SETTINGS: V3NavigationLink = {
  id: "settings", href: "/settings", route: "/settings", label: "Настройки",
};
// «Заявки» — первый пункт «Продаж» (решение владельца 28.09.2026; до него —
// «Общее», Э6): все входящие обращения одним списком. С 28.12.2026 раздел видит
// только настоящий администратор (решение владельца: «пока скрой это другим»):
// маршрут закрывает `staffCanAccessRoute`, поэтому у остальных пункта нет.
// Продажи берут новые обращения на воронке («Неразобранное») и в Inbox.
const REQUESTS: V3NavigationLink = {
  id: "requests", href: "/requests", route: "/requests", label: "Заявки",
};
// Inbox (WhatsApp и Instagram) — переписка отдела, после его доски (решение
// владельца 27.09.2026). У продаж он в «Продажах»; у куратора — в «Поступлении»,
// и там только чаты его студентов (решение владельца 28.12.2026, миграция 492).
// Дважды пункт не стоит ни у кого: группу выбирает `staffWorksSales`.
const INBOX: V3NavigationLink = {
  id: "inbox", href: "/inbox", route: "/inbox", label: "Inbox",
};
const GROUPS: readonly Omit<V3NavigationGroup, "active">[] = [
  {
    id: "sales",
    label: "Продажи",
    // Группа отдела продаж: её видит только тот, кто ведёт продажи (решение
    // владельца 28.12.2026). «Заявки» — первыми (28.09.2026), видны только
    // администратору. Each label equals its page h1 and browser-tab section
    // (UX quick win 2, 2026-09-24).
    links: [
      REQUESTS,
      { id: "pipeline", href: "/pipeline", route: "/pipeline", label: "Воронка продаж" },
      INBOX,
      // 26.12.2026: тексты и PDF для «/» в WhatsApp. Отдел продаж правит их здесь, не заходя в «Базу знаний»; видно с правом вести лиды.
      { id: "quick-replies", href: "/quick-replies", route: "/quick-replies", label: "Быстрые ответы" },
      // 06.11.2026: «Отчёт продаж» переехал во «Финансы»; у того, кто ведёт лиды без записей отчёта, «Динамика по дням» и «Звонки» остались под
      // «Сегодня» (`/main?view=sales`), этот пункт ведёт туда (виден только ему).
      { id: "sales-dynamics", href: "/main?view=sales", route: "/main", label: "Динамика продаж" },
    ],
  },
  {
    id: "admissions",
    label: "Поступление",
    links: [
      // OTH-1: curator kanban board «Воронка поступления» — FIRST item of
      // this group (owner plan). Its own route already requires
      // admissions.read (fixed-role-policy.ts), which Sales lacks entirely,
      // so — like admissions-worklist/universities below — no extra
      // gate is needed here; staffCanAccessRoute already hides
      // it from Sales. Named «Воронка поступления» so an Admin, who sees both
      // groups, never meets two identical «Воронка» items (UX quick win 2,
      // 2026-09-24); the sales board is «Воронка продаж».
      { id: "admissions-pipeline", href: "/admissions-pipeline", route: "/admissions-pipeline", label: "Воронка поступления" },
      // «Переписка» по делу через кабинет студента — с теми, кто уже студент
      // или клиент (решение владельца 27.09.2026), сразу после доски, как
      // «Сообщения» OTH-5. Маршрут — `admissions.read`: у продаж его нет.
      // Короткое имя — решение владельца 28.09.2026: «Переписка со
      // студентами» вставала в меню 260 px в две строки.
      { id: "messages", href: "/messages", route: "/messages", label: "Переписка" },
      INBOX,
      // Plan §3: «Рабочий список» renamed to «Студенты» (id kept for stability).
      { id: "admissions-worklist", href: "/profile", route: "/profile", label: "Студенты" },
      { id: "universities", href: "/universities", route: "/universities", label: "Университеты" },
      // «Сводка по направлениям» removed 2026-09-24: its counts are the facets
      // of «Студенты» now; `/profile?section=summary` resolves to that page.
    ],
  },
];
// «Общее» — разделы обоих отделов, одно место у всех ролей (Э6, 27.09.2026).
// «Заявок» здесь нет с 28.09.2026 — они первыми в «Продажах» (решение
// владельца). Переписки здесь тоже нет: Inbox стоит в своём отделе, «Переписка»
// — в «Поступлении» (решение владельца 27.09.2026 вместо одного пункта
// «Переписки» Э5).
const COMMON: readonly V3NavigationLink[] = [
  { id: "tasks", href: "/tasks", route: "/tasks", label: "Задачи" },
  { id: "team-chat", href: "/team-chat", route: "/team-chat", label: "Командный чат" },
  { id: "calendar", href: "/calendar", route: "/calendar", label: "Календарь" },
  { id: "documents", href: "/documents", route: "/documents", label: "Документы" },
  { id: "knowledge", href: "/knowledge", route: "/knowledge", label: "База знаний" },
  // «ИИ-агенты» (решение владельца 22.10.2026): отдел агентов Claude, хаб с
  // карточками по группам; Gemini-помощник «ИИ-агент» (план ИИ-агента §12.2)
  // стал его карточкой, а не отдельным пунктом. Все сотрудники (Q9), маршрут —
  // ai.agent.use.
  { id: "ai-agents", href: "/ai-agents", route: "/ai-agents", label: "ИИ-агенты" },
];
// Разделы верхнего уровня (решение владельца 26.10.2026): стоят после «Продаж»
// и «Поступления» на том же уровне, что их заголовки, но это одно место
// назначения без подпунктов — не отдел и не пункт «Общего». «Маркетинг» —
// только настоящий администратор, не просмотр роли (как «База знаний»).
// «Финансы» — «Админы + бухгалтер» (решение владельца 26.10.2026, отчёт Looker
// Studio): администратор или держатель «Полного просмотра финансов» на ВСЮ
// организацию. Меню синхронное и знает только снимок, а область права видит
// лишь база, поэтому пункт «Финансы» решает `options.financeSection` (layout
// читает его через `readFinanceSectionAccess`); без аргумента пункт, как раньше,
// только у настоящего администратора (закрыто по умолчанию).
const SECTIONS: readonly V3NavigationLink[] = [
  { id: "marketing", href: "/marketing", route: "/marketing", label: "Маркетинг" },
  // «Партнёры» (владелец 31.12.2026): B2B отдельно от лидов; администратор и руководитель отдела продаж (01.01.2027).
  { id: "partners", href: "/partners", route: "/partners", label: "Партнёры" },
  { id: "finance", href: "/finance", route: "/finance", label: "Отчёты" },
];

function isSingleValue(query: NavigationQuery, name: string, value: string) {
  const values = query.getAll(name);
  return values.length === 1 && values[0] === value;
}

/**
 * Карточка лида (`/profile?id=…` без дела): лид живёт на «Воронке
 * продаж», а не в «Студентах» (аудит 26.09). Дело (`?case=`) остаётся
 * в «Студентах».
 */
function isLeadProfile(query: NavigationQuery): boolean {
  const ids = query.getAll("id");
  return ids.length === 1 && ids[0] !== "" && !query.has("case");
}

const ALL_LINKS: readonly V3NavigationLink[] = [HOME, ...GROUPS.flatMap((group) => group.links), ...SECTIONS, ...COMMON, SETTINGS];

/**
 * Раздел для вкладки браузера у страниц, чей пункт меню зависит от адреса
 * (`/main`, `/profile`): подпись пункта, который `buildV3Navigation`
 * подсвечивает по тем же правилам. Права не читаются — вкладка только
 * называет раздел, доступ решает страница. Шаблон «<Раздел> — EVO CRM» задан
 * в `(staff)/layout.tsx`. Исключение — карточка лида: вкладка называет саму
 * запись, «Лид», а в меню подсвечена «Воронка продаж».
 */
export function v3SectionTitle(
  pathname: string,
  searchParams: Readonly<Record<string, string | readonly string[] | undefined>> = {},
): string | undefined {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams)) {
    for (const one of typeof value === "string" ? [value] : value ?? []) query.append(name, one);
  }
  if (pathname === "/profile" && isLeadProfile(query)) return "Лид";
  // Gemini-помощник — дочерняя страница хаба «ИИ-агенты»: пункт меню подсвечен
  // тот же, а вкладка называет саму страницу, как карточка лида.
  if (pathname === "/ai-agent") return "Помощник в чате ОП";
  // «Набор виджетов» «Нового вида» (27.10.2026) — страница владельца без пункта меню: вкладка называет её сама.
  if (pathname === "/ui-kit") return "Набор виджетов";
  const id: V3NavigationLinkId | undefined = pathname === "/main"
    ? isSingleValue(query, "view", "sales") ? "sales-dynamics" : "home"
    : pathname === "/profile"
      ? "admissions-worklist"
      : pathname.startsWith("/universities/")
        ? "universities"
        : pathname.startsWith("/ai-agents/")
          ? "ai-agents"
          : ALL_LINKS.find((link) => link.route === pathname)?.id;
  return ALL_LINKS.find((link) => link.id === id)?.label;
}

/**
 * Presentation-only navigation. Server route guards remain the authority.
 * `options.financeSection` — точная проверка пункта «Финансы» (право на всю организацию; план отчётов Looker §6.2):
 * без неё пункт только у настоящего администратора, просмотр роли его не видит ни при каком значении.
 * `options.partnersSection` — то же для «Партнёров»: роль Sales Manager знает только база (`readB2bAccess` в layout).
 */
export function buildV3Navigation(
  actor: ActivePlatformActor,
  pathname: string,
  query: NavigationQuery,
  options: Readonly<{ financeSection?: boolean; partnersSection?: boolean }> = {},
) {
  const financeSection = options.financeSection ?? (actor.systemRole === "admin" && !isStaffPreview(actor));
  const partnersSection = !isStaffPreview(actor) && (options.partnersSection ?? actor.systemRole === "admin");
  // «Динамика продаж» (Э3, 26.09.2026) — тому, кто ведёт лиды без записей
  // отчёта: у читателя записей она внутри «Отчётов». Просмотр роли — по sales.read.
  const allowed = (link: V3NavigationLink) =>
    (link.id === "partners" ? partnersSection : staffCanAccessRoute(actor, link.route))
    && (link.id !== "finance" || financeSection || staffCanSalesTab(actor))
    && (link.id !== "sales-dynamics" || (!staffCanSalesTab(actor) && staffPresentationCan(actor, "sales.read")));
  const home = allowed(HOME) ? HOME : null;
  const settings = allowed(SETTINGS) ? SETTINGS : null;
  // «Продажи» — целиком у того, кто ведёт продажи; у остальных группы нет
  // (решение владельца 28.12.2026, уточняет «D» от 26.09.2026 и «нет, все
  // могут» от 06.10.2026). Inbox у них стоит в «Поступлении»; какие чаты там
  // видны и в какие можно ответить, решает база (миграция 492), не меню.
  const sales = staffWorksSales(actor);
  const inGroup = (group: (typeof GROUPS)[number], link: V3NavigationLink) =>
    group.id === "sales" ? sales : link.id !== "inbox" || !sales;
  const visibleGroups = GROUPS.map((group) => ({
    ...group,
    links: group.links.filter((link) => allowed(link) && inGroup(group, link)),
  })).filter((group) => group.links.length > 0);
  const sections = SECTIONS.filter((link) => allowed(link));
  // «Документы» у того, кому открыта «База знаний», — внутри неё: пункт скрыт, а не задвоен.
  const common = COMMON.filter((link) => allowed(link)
    && (!staffCanAccessRoute(actor, "/knowledge") || link.id !== "documents"));
  const links = [
    ...(home ? [home] : []),
    ...visibleGroups.flatMap((group) => group.links),
    ...sections,
    ...common,
    ...(settings ? [settings] : []),
  ];

  let candidate: V3NavigationLinkId | undefined;
  if (pathname === "/main") {
    // `?view=sales` подсвечивает «Динамику продаж» только у роли, которой этот пункт виден; остальных страница переводит во «Финансы».
    candidate = isSingleValue(query, "view", "sales") && links.some((link) => link.id === "sales-dynamics") ? "sales-dynamics" : "home";
  } else if (pathname === "/profile/contract") {
    // «Договор» открывается из карточки лида: подсвечено то же, что и на ней.
    candidate = links.some(link => link.id === "pipeline") ? "pipeline" : "admissions-worklist";
  } else if (pathname === "/profile") {
    // The former summary address (`?section=summary`) is the same «Студенты»
    // page since 2026-09-24, and so is the retired `?section=docs`: `section`
    // never picks a menu item here.
    candidate = isLeadProfile(query) && links.some(link => link.id === "pipeline")
      ? "pipeline"
      : "admissions-worklist";
  } else if (pathname.startsWith("/universities/")) {
    candidate = "universities";
  } else if (pathname.startsWith("/ai-agents/") || pathname === "/ai-agent") {
    // Страница агента и Gemini-помощник — дочерние страницы хаба «ИИ-агенты».
    candidate = "ai-agents";
  } else {
    candidate = links.find((link) => link.route === pathname)?.id;
  }
  const activeId = links.find((link) => link.id === candidate)?.id ?? null;
  const groups: V3NavigationGroup[] = visibleGroups.map((group) => ({
    ...group,
    active: group.links.some((link) => link.id === activeId),
  }));

  return {
    home,
    groups,
    sections,
    common,
    settings,
    activeId,
    // Client transitions within one authorized destination preserve disclosures;
    // changing destinations or access context still opens the active section.
    destinationKey: JSON.stringify([
      actor.presentationRole ?? "actual",
      actor.platformAccessVersion,
      activeId ? ["destination", activeId] : ["path", pathname],
    ]),
  };
}

export type V3Navigation = ReturnType<typeof buildV3Navigation>;
