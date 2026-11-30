// Где показывается нижняя панель-капсула (новый вид приложения, 30.11.2026). Кнопки «Написать EVO» рядом с панелью больше нет:
// чат - своя вкладка «Чаты». В беседе (с командой и с Эви) панели нет: поле ввода и клавиатура получают весь низ экрана.
import type { AccessTier } from "@/session/access";
import { hasTabBar } from "@/shell/sections";

/** Экран разговора с Эви (как беседа с командой). */
export const EVI_ROUTE = "/professions/evi";

/** Экраны-беседы: панели вкладок на них нет. */
export function isConversationPath(pathname: string): boolean {
  return pathname === "/messages/chat" || pathname === EVI_ROUTE;
}

/** Панель вкладок на экране: у уровня больше одной вкладки (`hasTabBar`) и это не беседа. */
export function tabBarShown(tier: AccessTier, pathname: string): boolean {
  return hasTabBar(tier) && !isConversationPath(pathname);
}

/** Высота капсулы: вкладка 48 + поля 8 + 8 + рамка 2 сверху и 4 снизу. */
export const TAB_BAR_HEIGHT = 70;

/** Отступ капсулы от низа экрана: над полоской «домой» (iPhone) или 12 pt, где её нет. */
export function tabBarBottom(safeBottom: number): number {
  return Math.max(safeBottom - 12, 12);
}
