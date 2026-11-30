// Кнопка «Написать EVO» (веб Shell.tsx `chat-fab`, 10.11.2026): чистые правила показа и места.
// Кнопка стоит в одном ряду с плавающей панелью вкладок, справа от неё (как круглая кнопка рядом с панелью вкладок в iOS 26), а не
// над панелью: так она не ложится на содержимое экрана («Открыть оплату» на «Главной», поле поиска в «Университетах»).
import type { AccessTier } from "@/session/access";
import { hasTabBar } from "@/shell/sections";

/** Обычная высота панели вкладок без внешнего отступа: вкладка 52 + поля 4 + 4 + рамка 1 + 1 (измеренная может быть больше). */
export const TAB_BAR_BODY = 62;
/** Отступ панели и кнопки от краёв экрана. */
export const DOCK_EDGE = 12;
/** Зазор между панелью и кнопкой. */
export const CHAT_FAB_GAP = 8;
/** Диаметр кнопки - высота панели, но не меньше 52 (цель нажатия) и не больше 64 (крупный шрифт растит панель, кнопка не раздувается). */
export const CHAT_FAB_MIN = 52;
export const CHAT_FAB_MAX = 64;

/** Экран разговора с Эви (как беседа с командой): поле ввода и клавиатура получают весь низ экрана. */
export const EVI_ROUTE = "/professions/evi";

/** Экраны-беседы: плавающая панель вкладок и кнопка «Написать EVO» на них убраны. */
export function isConversationPath(pathname: string): boolean {
  return pathname === "/messages/chat" || pathname === EVI_ROUTE;
}

/** Панель вкладок на экране: у уровня больше одной вкладки (`hasTabBar`) и это не беседа. */
export function tabBarShown(tier: AccessTier, pathname: string): boolean {
  return hasTabBar(tier) && !isConversationPath(pathname);
}

/**
 * Чат есть только у клиента с сопровождением. Список «Входящих», лента «Что нового» и сама беседа: кнопка «Написать EVO» на них
 * лишняя (веб Shell.tsx: скрыта на /portal/messages). Экраны решения (ответ куратора, решение по документу и по комплекту) в
 * вебе лежат вне /portal/messages (/portal/notifications/..., /portal/document-notifications/..., /portal/package-notifications/...),
 * и кнопка на них есть: прочитав ответ куратора, студент пишет команде оттуда. В приложении они живут в стеке «Входящих», поэтому
 * правило по пути. Где кнопки нет, панель вкладок плавно занимает её место справа (TabBar), а не прыгает.
 */
const INBOX_PATHS: readonly string[] = ["/messages", "/messages/updates", "/messages/chat"];

export function chatFabVisible(tier: AccessTier, pathname: string): boolean {
  if (tier !== "assisted") return false;
  return !INBOX_PATHS.includes(pathname) && pathname !== EVI_ROUTE;
}

/** Нижний ряд: отступы панели вкладок от краёв экрана и кнопка справа от неё (`null`, когда кнопки нет). */
export type TabBarDock = Readonly<{
  bar: Readonly<{ left: number; right: number; bottom: number }>;
  fab: Readonly<{ size: number; iconSize: number; right: number; bottom: number }> | null;
}>;

/**
 * Одно правило для панели (TabBar) и кнопки (ChatFab): место, которое панель оставляет справа, и сама кнопка всегда совпадают.
 * `tabBarHeight` - высота, которую панель измерила сама (`tab-bar-metrics.ts`); пока не измерена (0, первый кадр) - обычная.
 * Диаметр кнопки - высота панели в пределах 52-64, кнопка стоит по центру панели по вертикали.
 */
export function tabBarDock(tier: AccessTier, pathname: string, tabBarHeight: number, safe: Readonly<{ right: number; bottom: number }>): TabBarDock {
  const bottom = Math.max(safe.bottom, DOCK_EDGE);
  if (!chatFabVisible(tier, pathname)) return { bar: { left: DOCK_EDGE, right: DOCK_EDGE, bottom }, fab: null };
  const height = Number.isFinite(tabBarHeight) && tabBarHeight > 0 ? tabBarHeight : TAB_BAR_BODY;
  const size = Math.min(CHAT_FAB_MAX, Math.max(CHAT_FAB_MIN, Math.round(height)));
  const right = Math.max(safe.right, DOCK_EDGE);
  // значок растёт с кнопкой чуть-чуть: 24 у кнопки 52, 26 у кнопки 64
  const iconSize = Math.round(24 + ((size - CHAT_FAB_MIN) * 2) / (CHAT_FAB_MAX - CHAT_FAB_MIN));
  return {
    bar: { left: DOCK_EDGE, right: right + size + CHAT_FAB_GAP, bottom },
    fab: { size, iconSize, right, bottom: bottom + (height - size) / 2 },
  };
}
