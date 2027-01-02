import { router, type Href } from "expo-router";
import { Linking } from "react-native";

import { linkTarget } from "@/domain/presentation";
import { isOnHome } from "@/shell/current-path";
import { showHeldSection } from "@/shell/held-sections";
import { FROM_HOME, FROM_PARAM, isBackSection, isInboxPath, withFromHome } from "@/shell/sections";

/** Единственный вход к команде EVO (#1356): беседа во «Входящих» (веб WRITE_EVO_HREF = /portal/messages?view=chat). */
export const WRITE_EVO_ROUTE = "/messages/chat";

/** Анкета вошедшего студента, только чтение (веб /apply/status): экран статуса M7 внутри кабинета. */
export const APPLICATION_ROUTE = "/application";

/**
 * Перейти на вкладку приложения. Раздел «Ещё» или «Учёбы» (оплата, вуз, CSCA, анкета), открытый с «Главной», получает метку
 * `from=home` (`shell/sections.ts`): вкладка «Главная» остаётся горящей, а «Назад» и строка «‹ Главная» ведут на неё. Экран «Чатов»
 * (колокольчик, «Что нового», беседа), открытый с «Главной», получает ту же метку: при уходе с вкладки стек «Чатов» возвращается к
 * списку. Решает путь, на котором нажали: у остальных экранов переход прежний. Удерживаемый раздел (неотправленные ответы теста,
 * `shell/held-sections.ts`) открывается как есть: переход не должен лечь поверх теста.
 */
export function go(route: string, params?: Record<string, string>): void {
  if (showHeldSection(route.split(/[/?]/u)[1] ?? "")) return;
  const marked = isOnHome() && (isBackSection(route) || isInboxPath(route));
  if (params) router.navigate({ pathname: route, params: marked ? { ...params, [FROM_PARAM]: FROM_HOME } : params } as Href);
  else router.navigate((marked ? withFromHome(route) : route) as Href);
}

/**
 * Переход по строке «Ближайших дат» и отсчёту шапки. Маршрут «Главной» с параметрами (`/home?list=programs`) получает
 * метку `at`: открытая «Главная» видит повторную ссылку с теми же параметрами новой (как у `openLink`).
 */
export function goStamped(route: string): void {
  go(route.startsWith("/home?") ? `${route}&at=${Date.now()}` : route);
}

/** Ссылка контента: вкладка приложения или браузер. Неизвестная ссылка не открывается. */
export function openLink(href: string): void {
  const target = linkTarget(href);
  if (!target) return;
  // Метка `at` делает повторную ссылку новой для открытой «Главной» (раскрыть путь снова после сворачивания).
  if (target.kind === "route") go(target.route.includes("?") ? `${target.route}&at=${Date.now()}` : target.route);
  else void Linking.openURL(target.url).catch(() => undefined);
}
