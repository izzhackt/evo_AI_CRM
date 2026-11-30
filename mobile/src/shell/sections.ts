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
  | "nav.tests"
  | "nav.profile";

export type SectionGroup = "choice" | "prep" | null;

export type Section = Readonly<{
  id: SectionId;
  navKey: NavKey;
  /** Имя Lucide-иконки (см. icons.ts). */
  icon: string;
  tiers: readonly AccessTier[];
  group: SectionGroup;
  /** Срез плана, в котором раздел получит содержимое (docs/mobile/PLAN.md). */
  milestone: "M1" | "M2" | "M3" | "M4" | "M5" | "M6";
  /** Раздел только для студента с выбором «Китай» (веб Shell.tsx, `cscaOnly`, 21.11.2026). */
  cscaOnly?: true;
}>;

const BOTH = ["approved", "assisted"] as const;
const ASSISTED = ["assisted"] as const;

export const SECTIONS: readonly Section[] = [
  { id: "home", navKey: "nav.home", icon: "House", tiers: BOTH, group: null, milestone: "M1" },
  { id: "documents", navKey: "nav.documents", icon: "FileText", tiers: ASSISTED, group: null, milestone: "M2" },
  { id: "payments", navKey: "nav.payments", icon: "Wallet", tiers: ASSISTED, group: null, milestone: "M2" },
  { id: "messages", navKey: "nav.messages", icon: "MessagesSquare", tiers: ASSISTED, group: null, milestone: "M3" },
  { id: "universities", navKey: "nav.universities", icon: "Landmark", tiers: BOTH, group: "choice", milestone: "M4" },
  { id: "professions", navKey: "nav.professions", icon: "BriefcaseBusiness", tiers: BOTH, group: "choice", milestone: "M4" },
  { id: "english", navKey: "nav.english", icon: "Languages", tiers: BOTH, group: "prep", milestone: "M5" },
  { id: "csca", navKey: "nav.csca", icon: "NotebookPen", tiers: BOTH, group: "prep", milestone: "M5", cscaOnly: true },
  { id: "tests", navKey: "nav.tests", icon: "ListChecks", tiers: BOTH, group: "prep", milestone: "M5" },
  { id: "profile", navKey: "nav.profile", icon: "CircleUserRound", tiers: BOTH, group: null, milestone: "M6" },
];

export const allowedFor = (tier: AccessTier): readonly Section[] => SECTIONS.filter((s) => s.tiers.includes(tier));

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

// Разделы, которые открываются из «Учёбы» и «Ещё»: на них горит своя вкладка, а не «Главная».
const STUDY_ROUTES: readonly string[] = ["study", "english", "csca", "tests"];
const MORE_ROUTES: readonly string[] = ["more", "payments", "universities", "professions", "profile", "application", "preparations"];

/** Какая вкладка открыта на этом пути (первый сегмент): разделы «Учёбы» и «Ещё» подсвечивают свою вкладку. */
export function tabOfPath(pathname: string): TabId {
  const first = pathname.split("/").filter(Boolean)[0] ?? "home";
  if (first === "documents") return "documents";
  if (first === "messages") return "messages";
  if (STUDY_ROUTES.includes(first)) return "study";
  if (MORE_ROUTES.includes(first)) return "more";
  return "home";
}

/** Панель есть у обоих уровней: у сопровождаемого пять вкладок, у approved три. */
export const hasTabBar = (tier: AccessTier): boolean => tabIdsFor(tier).length > 1;

export const isAllowed = (id: SectionId, tier: AccessTier): boolean =>
  SECTIONS.some((s) => s.id === id && s.tiers.includes(tier));

export type MenuBlock = Readonly<{ group: SectionGroup; sections: readonly Section[] }>;

/**
 * Пункты меню ☰: все разделы уровня, с подписями групп «Выбор» и «Учёба»;
 * «Профиль» закрывает список (на телефоне карточки аккаунта нет). CSCA только
 * при `cscaAvailable` (выбор страны — Китай, `cscaAvailableFor`).
 */
export function menuFor(tier: AccessTier, cscaAvailable: boolean): readonly MenuBlock[] {
  const list = allowedFor(tier).filter((s) => cscaAvailable || !s.cscaOnly);
  const blocks: MenuBlock[] = [];
  const top = list.filter((s) => s.group === null && s.id !== "profile");
  if (top.length) blocks.push({ group: null, sections: top });
  for (const group of ["choice", "prep"] as const) {
    const sections = list.filter((s) => s.group === group);
    if (sections.length) blocks.push({ group, sections });
  }
  const profile = list.filter((s) => s.id === "profile");
  if (profile.length) blocks.push({ group: null, sections: profile });
  return blocks;
}
