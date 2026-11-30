// Возврат с корня раздела (новый вид, 30.11.2026): куда он ведёт и как подписан. Куда - решает `shell/sections.ts` (`sectionBackTab`),
// то же место, что у «Назад» Android: «Ещё» или «Учёба» для раздела, открытого из оглавления, «Главная» - если с «Главной». Подпись -
// название этого места (слова вкладок панели). Берут строка «‹ Ещё» на корне раздела (`features/hub/SectionBackRow.tsx`) и стрелка
// пути каталога вузов; `null` - экран не вход в раздел (глубже в стеке), возврат решает навигатор.
import { router } from "expo-router";

import { useLang } from "@/i18n/LangProvider";
import { BACK_HREF, sectionBackTab } from "@/shell/sections";
import { useSectionEntry } from "@/shell/useSectionEntry";

export type SectionBack = Readonly<{ tab: "home" | "study" | "more"; label: string; accessibilityLabel: string; onPress: () => void }>;

export function useSectionBack(section: string): SectionBack | null {
  const { shell, m } = useLang();
  const { entry, from } = useSectionEntry();
  const tab = entry ? sectionBackTab(section, { from }) : null;
  if (tab === null) return null;
  const label = tab === "home" ? shell["nav.home"] : tab === "study" ? m("shell.tabStudy") : m("shell.tabMore");
  return { tab, label, accessibilityLabel: `${m("learn.back")}: ${label}`, onPress: () => router.navigate(BACK_HREF[tab]) };
}
