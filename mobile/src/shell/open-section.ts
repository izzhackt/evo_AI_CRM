// Раздел из оглавления «Учёбы» и «Ещё» (и Эви из «Чатов») открывается с начала (новый вид, 30.11.2026). Стек раздела живёт, пока
// студент на других вкладках: ушёл из урока английского на «Главную» - в стеке «Английского» остались список и урок. `router.navigate`
// expo-router 58 к корню такого стека не возвращается, а кладёт второй список поверх урока (`build/react-navigation/routers/StackRouter.js`),
// и «назад» из него вело в забытый урок. Поэтому перед переходом стек раздела сводится к его корню теми же действиями, что «Чаты»
// по нажатию на вкладку (`shell/inbox-stack.ts`: `POP_TO_TOP`, при чужом основании - `REPLACE` на `index`). У разделов без стека
// («Профиль», «Оплата») и у ещё не открытых сводить нечего. Раздел с неотправленными ответами (`held-sections.ts`) не сводят.
import { router, useNavigation, type Href } from "expo-router";

import { showHeldSection } from "@/shell/held-sections";
import { inboxStackOf, inboxToListActions, type InboxStackAction } from "@/shell/inbox-stack";

type TabsState = Readonly<{ type?: string; routes: readonly Readonly<{ name: string; state?: unknown }>[] }>;
type NavigationLike = {
  getState?: () => unknown;
  getParent?: () => NavigationLike | undefined;
  dispatch: (action: never) => void;
  navigate?: (name: never) => void;
};

/** Навигатор вкладок над экраном: у экрана вкладки он сам, у экрана в стеке раздела - на уровень выше. */
function tabsOf(navigation: NavigationLike | undefined): NavigationLike | null {
  for (let nav = navigation; nav; nav = nav.getParent?.()) {
    const state = nav.getState?.() as TabsState | undefined;
    if (state?.type === "tab" && Array.isArray(state.routes)) return nav;
  }
  return null;
}

/** Переключиться на вкладку раздела, не трогая его стек (удерживаемый раздел). */
export function switchToSection(navigation: unknown, section: string): void {
  tabsOf(navigation as NavigationLike)?.navigate?.(section as never);
}

/** Состояние этого навигатора. */
export function tabsStateOf(navigation: NavigationLike | undefined): TabsState | null {
  return (tabsOf(navigation)?.getState?.() as TabsState | undefined) ?? null;
}

/** Действия, после которых в стеке раздела `section` остаётся один его корень (пусто, если стека нет или он уже такой). */
export function sectionResetActions(tabs: TabsState | null, section: string): readonly InboxStackAction[] {
  return inboxToListActions(inboxStackOf(tabs?.routes.find((route) => route.name === section)));
}

/**
 * Войти в раздел своим переходом `open` (следующий шаг CSCA с карточки «Учёбы»): сначала свести стек раздела к корню. Раздел с
 * неотправленными ответами не трогаем: только переключаемся на его вкладку, там студент и остановился.
 */
export function useEnterSection(): (section: string, open: () => void) => void {
  const navigation = useNavigation() as unknown as NavigationLike;
  return (section, open) => {
    if (showHeldSection(section)) return;
    for (const action of sectionResetActions(tabsStateOf(navigation), section)) navigation.dispatch(action as never);
    open();
  };
}

/** Перейти в раздел с начала: сначала свести его стек к корню, затем `router.navigate(href)`. */
export function useOpenSection(): (section: string, href: Href, options?: { withAnchor?: boolean }) => void {
  const enter = useEnterSection();
  return (section, href, options) =>
    enter(section, () => {
      if (options) router.navigate(href, options);
      else router.navigate(href);
    });
}
