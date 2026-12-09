// Разделы кабинета и доступ по уровню: порт SECTIONS из
// src/components/portal/Shell.tsx (веб #1412). Чистые данные, без React.
import type { AccessTier } from "@/session/access";

export type SectionId =
  | "home"
  | "documents"
  | "payments"
  | "messages"
  | "universities"
  | "professions"
  | "english"
  | "csca"
  | "chinese"
  | "tests"
  | "profile";

export type NavKey =
  | "nav.home"
  | "nav.documents"
  | "nav.payments"
  | "nav.messages"
  | "nav.universities"
  | "nav.professions"
  | "nav.english"
  | "nav.csca"
  | "nav.chinese"
  | "nav.tests"
  | "nav.profile";

export type Section = Readonly<{
  id: SectionId;
  navKey: NavKey;
  tiers: readonly AccessTier[];
  /** Срез плана, в котором раздел получит содержимое (docs/mobile/PLAN.md). */
  milestone: "M1" | "M2" | "M3" | "M4" | "M5" | "M6";
}>;

const BOTH = ["approved", "assisted"] as const;
const ASSISTED = ["assisted"] as const;

export const SECTIONS: readonly Section[] = [
  { id: "home", navKey: "nav.home", tiers: BOTH, milestone: "M1" },
  { id: "documents", navKey: "nav.documents", tiers: ASSISTED, milestone: "M2" },
  { id: "payments", navKey: "nav.payments", tiers: ASSISTED, milestone: "M2" },
  { id: "messages", navKey: "nav.messages", tiers: ASSISTED, milestone: "M3" },
  { id: "universities", navKey: "nav.universities", tiers: BOTH, milestone: "M4" },
  { id: "professions", navKey: "nav.professions", tiers: BOTH, milestone: "M4" },
  { id: "english", navKey: "nav.english", tiers: BOTH, milestone: "M5" },
  { id: "csca", navKey: "nav.csca", tiers: BOTH, milestone: "M5" },
  // 09.12.2026: бесплатные онлайн-уроки китайского; не клиенту всегда, клиенту только с выбором «Китай» (охранник маршрута).
  { id: "chinese", navKey: "nav.chinese", tiers: BOTH, milestone: "M5" },
  { id: "tests", navKey: "nav.tests", tiers: BOTH, milestone: "M5" },
  { id: "profile", navKey: "nav.profile", tiers: BOTH, milestone: "M6" },
];

/**
 * Вкладки нижней панели-капсулы (новый вид приложения, 30.11.2026): «Главная», «Документы», «Чаты», «Учёба», «Ещё» вместо трёх
 * вкладок и меню ☰. «Учёба» и «Ещё» — свои экраны-оглавления (`app/(app)/study.tsx`, `more.tsx`): разделы, что раньше лежали в ☰,
 * открываются из них. У approved нет «Документов» и «Чатов» (разделы только у сопровождаемого), панель из трёх вкладок.
 */
export type TabId = "home" | "documents" | "messages" | "study" | "more";

export const TAB_ORDER: readonly TabId[] = ["home", "documents", "messages", "study", "more"];

const ASSISTED_ONLY_TABS: readonly TabId[] = ["documents", "messages"];

export const tabIdsFor = (tier: AccessTier): readonly TabId[] =>
  TAB_ORDER.filter((id) => tier === "assisted" || !ASSISTED_ONLY_TABS.includes(id));

// Разделы, которые открываются из «Учёбы» и «Ещё»: на них горит своя вкладка, а не «Главная». «Университеты» - в «Учёбе», а не в «Ещё»
// (замечание шефа 02.12.2026, `docs/design/v3/product.md`).
const STUDY_ROUTES: readonly string[] = ["study", "english", "csca", "chinese", "tests", "universities"];
// Анкета (`/application`) и требования программы (`/preparations`) открываются с «Главной» («Открыть анкету», «Мой список»), в «Ещё»
// таких строк нет: на них горит «Главная».
const MORE_ROUTES: readonly string[] = ["more", "payments", "professions", "profile"];

/** Какая вкладка открыта на этом пути (первый сегмент): разделы «Учёбы» и «Ещё» подсвечивают свою вкладку. */
export function tabOfPath(pathname: string): TabId {
  const first = pathname.split("/").filter(Boolean)[0] ?? "home";
  if (first === "documents") return "documents";
  if (first === "messages") return "messages";
  if (STUDY_ROUTES.includes(first)) return "study";
  if (MORE_ROUTES.includes(first)) return "more";
  return "home";
}

/** Оглавление, в которое ведёт «Назад» с корня раздела «Учёбы» или «Ещё» (`null` - вкладка или раздел без оглавления). */
export function hubOfRoute(name: string): "study" | "more" | null {
  if (name === "study" || name === "more") return null;
  if (STUDY_ROUTES.includes(name)) return "study";
  if (MORE_ROUTES.includes(name)) return "more";
  return null;
}

// ---- Откуда открыт раздел и куда ведёт «Назад» ------------------------------------------------------------------------------
// ОДИН источник правды для всего, что связано с возвратом из раздела: «Назад» Android (`TabBar`), строка «‹ Ещё» на корне раздела
// (`useSectionBack`), стрелка пути каталога вузов и подсветка вкладки. Раздел открывают двумя путями: из оглавления («Ещё», «Учёба»)
// и с «Главной» («Открыть оплату», вуз из избранного, «К подготовке»). Со второго входа маршрут получает `?from=home` (его ставит `go()`,
// `features/portal/navigation.ts`): на таком заходе вкладка «Главная» остаётся горящей, а «Назад» ведёт на неё. Без `from` раздел
// открыт из своего оглавления, и «Назад» с его корня ведёт туда (так было и до этого правила).

/** Параметр маршрута: откуда начался заход в раздел. */
export const FROM_PARAM = "from";
/** Значение параметра: заход начат на «Главной». */
export const FROM_HOME = "home";

/** Заход в раздел начат на «Главной» (по параметрам маршрута экрана). */
export function fromHome(params: unknown): boolean {
  return (params as { from?: unknown } | null | undefined)?.from === FROM_HOME;
}

// Разделы, у которых есть возврат: оглавления «Учёбы» и «Ещё» и анкета (`/application`, у неё оглавления нет - она открывается только
// с «Главной»). Требования программы (`/preparations`) своей стрелкой возвращают к списку программ, им правило не нужно.
const BACK_SECTIONS: readonly string[] = [...STUDY_ROUTES, ...MORE_ROUTES, "application"].filter((name) => name !== "study" && name !== "more");

/** Откроется ли этот путь разделом с возвратом (первый сегмент пути): только такому переходу с «Главной» нужна метка `from=home`. */
export function isBackSection(path: string): boolean {
  const first = path.split(/[?#]/u)[0]?.split("/").filter(Boolean)[0] ?? "";
  return BACK_SECTIONS.includes(first);
}

/**
 * Откроется ли этот путь экраном «Чатов» (беседа, «Что нового», решения: первый сегмент `messages`). Такой переход с «Главной»
 * (колокольчик, «Написать EVO», «Все» у новостей) тоже получает метку `from=home`, но вкладка у него не меняется - горят «Чаты»: метка
 * нужна, чтобы при уходе с вкладки стек «Чатов», в который вошли с «Главной», вернулся к списку (`shell/useRestoreInboxRoot.ts`).
 */
export function isInboxPath(path: string): boolean {
  return (path.split(/[?#]/u)[0]?.split("/").filter(Boolean)[0] ?? "") === "messages";
}

/** Путь с меткой `from=home` (после существующих параметров; повторная метка не ставится). */
export function withFromHome(path: string): string {
  const [base = path, hash] = path.split("#", 2);
  if (new RegExp(`[?&]${FROM_PARAM}=`, "u").test(base)) return path;
  const joined = `${base}${base.includes("?") ? "&" : "?"}${FROM_PARAM}=${FROM_HOME}`;
  return hash === undefined ? joined : `${joined}#${hash}`;
}

/** Куда ведёт «Назад» с входа в раздел `section`: на «Главную» (заход начат с неё), иначе в оглавление раздела; у анкеты оглавления нет. */
function backTab(section: string, home: boolean): "home" | "study" | "more" {
  return home ? "home" : (hubOfRoute(section) ?? "home");
}

/**
 * Куда ведёт «Назад» с входа в раздел по параметрам его экрана: на «Главную», если раздел открыт с неё, иначе в оглавление раздела
 * («Ещё», «Учёба»); у анкеты оглавления нет, её «Назад» - «Главная». `null` - у экрана возврата нет (вкладка, экран требований
 * программы): решает навигатор.
 */
export function sectionBackTab(section: string, params: unknown): "home" | "study" | "more" | null {
  return BACK_SECTIONS.includes(section) ? backTab(section, fromHome(params)) : null;
}

/** Адрес вкладки, на которую ведёт «Назад» из раздела. */
export const BACK_HREF = { home: "/home", study: "/study", more: "/more" } as const;

type RouteState = Readonly<{ index?: unknown; routes?: unknown }>;
type StackRoute = Readonly<{ name?: unknown; params?: unknown }>;
type TabsRoute = Readonly<{ key: string; name: string; params?: unknown; state?: unknown }>;

/** Стек раздела из маршрута вкладки: его экраны и номер открытого; `null`, пока стека нет (вкладку не открывали, раздел без стека). */
function sectionStack(route: TabsRoute): Readonly<{ routes: readonly StackRoute[]; index: number }> | null {
  const state = route.state as RouteState | undefined;
  if (!state || !Array.isArray(state.routes) || typeof state.index !== "number") return null;
  return { routes: state.routes as readonly StackRoute[], index: state.index };
}

/** Метка `from=home` у маршрута раздела до того, как его стек разложен: навигатор отдаёт первый экран в `params.params` вкладки. */
function pendingParams(route: TabsRoute): unknown {
  return (route.params as { params?: unknown } | null | undefined)?.params;
}

/** Заход в раздел начат на «Главной»: метка есть у экрана-входа в стеке раздела или у самой вкладки раздела без стека. */
function visitedFromHome(route: TabsRoute): boolean {
  if (!BACK_SECTIONS.includes(route.name)) return false;
  const stack = sectionStack(route);
  if (stack) return stack.routes.some((entry) => fromHome(entry.params));
  return fromHome(route.params) || fromHome(pendingParams(route));
}

/** Вкладка, которая горит на открытом маршруте панели: у захода с «Главной» - «Главная», у остальных - вкладка по имени раздела. */
export function activeTabOf(routes: readonly TabsRoute[], index: number): TabId {
  const route = routes[index];
  if (!route) return "home";
  return visitedFromHome(route) ? "home" : tabOfPath(`/${route.name}`);
}

/**
 * «Назад» Android на экране-входе раздела (новый вид, 30.11.2026): ключ вкладки, куда вернуться. Вход - первый экран стека раздела
 * или экран, начавший заход с «Главной» (`from=home`); оттуда «Назад» уходит из раздела: на «Главную» или в оглавление, откуда раздел
 * открыли. `null` - решает навигатор: в стеке раздела есть куда вернуться, или это не раздел с возвратом.
 */
export function hubBackTarget(routes: readonly TabsRoute[], index: number): string | null {
  const route = routes[index];
  if (!route || !BACK_SECTIONS.includes(route.name)) return null;
  const stack = sectionStack(route);
  const home = stack ? fromHome(stack.routes[stack.index]?.params) : fromHome(route.params) || fromHome(pendingParams(route));
  if (stack && stack.index > 0 && !home) return null;
  const tab = backTab(route.name, home);
  return routes.find((candidate) => candidate.name === tab)?.key ?? null;
}

/** Панель есть у обоих уровней: у сопровождаемого пять вкладок, у approved три. */
export const hasTabBar = (tier: AccessTier): boolean => tabIdsFor(tier).length > 1;

export const isAllowed = (id: SectionId, tier: AccessTier): boolean =>
  SECTIONS.some((s) => s.id === id && s.tiers.includes(tier));
