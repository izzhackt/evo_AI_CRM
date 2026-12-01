import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "expo-router";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { useEffect, useRef } from "react";
import { BackHandler, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePortalUnread } from "@/api/PortalPoll";
import { usePortalApi } from "@/api/PortalApi";
import { useLang } from "@/i18n/LangProvider";
import { BADGE_MAX_FONT_SCALE, BADGE_MIN_SIZE } from "@/shell/badge";
import { inboxStackOf, inboxToListActions } from "@/shell/inbox-stack";
import { activeTabOf, hubBackTarget, tabIdsFor, type TabId } from "@/shell/sections";
import { TabIcon } from "@/shell/tab-icons";
import { TAB_BAR_HEIGHT, tabBarBottom, tabBarShown } from "@/shell/tab-bar-rules";
import { hasUnsentChat } from "@/shell/unsent-chat";
import { useTheme } from "@/theme/ThemeProvider";
import { Text } from "@/ui/Text";

export { TAB_BAR_CLEARANCE } from "@/shell/useTabBarClearance";

/** Подпись открытой вкладки растёт с крупным шрифтом системы не больше, чем подписи прежней панели (`variant="tab"`: 1.3): плашка узкая. */
const TAB_LABEL_MAX_FONT_SCALE = 1.3;

/**
 * Нижняя панель-капсула (новый вид приложения, 30.11.2026): плавающая белая капсула с рамкой и объёмным низом, у открытой вкладки
 * тёмная плашка «залитый значок + подпись», у остальных только значок (подпись - в `accessibilityLabel`). Разделы «Учёбы» и «Ещё»
 * подсвечивают свою вкладку, а раздел, открытый с «Главной», оставляет горящей «Главную» (`activeTabOf`). Значок с числом новых - у
 * «Чатов» (то же число, что было у «Входящих»).
 */
export function TabBar({ state, descriptors, navigateToTab }: BottomTabBarProps) {
  const { tokens, scheme } = useTheme();
  const { shell, m, format } = useLang();
  const insets = useSafeAreaInsets();
  const unread = usePortalUnread();
  const pathname = usePathname();
  const { tier } = usePortalApi();
  const cabinet = useQueryClient();
  // Узкий телефон (iPhone SE, 320 pt): пяти вкладкам и подписи не хватает места, подпись обрезалась бы до «До…». Там у открытой
  // вкладки только залитый значок на тёмной плашке; имя вкладки по-прежнему в `accessibilityLabel`.
  const compact = useWindowDimensions().width < 360;
  // «Назад» Android с экрана-входа раздела уходит из раздела: в оглавление вкладки («Учёба», «Ещё»), откуда раздел открыли, или на
  // «Главную», если открыли с неё (`hubBackTarget`). Android опрашивает подписчиков с последнего и берёт первого, кто ответил `true`, а
  // порядок нужен такой: контейнер навигации (его `goBack` уводит вкладки на «Главную»), затем панель, затем экраны (защита выхода из
  // теста, панель эмодзи, Эви из «Чатов»: они подписываются при фокусе, позже). Поэтому обработчик ставится ОДИН раз и после первой
  // отрисовки: контейнер подписывает свой `goBack` в эффекте, а эффекты детей идут раньше эффектов родителей, и прямая подписка в
  // эффекте панели встала бы РАНЬШЕ контейнера, то есть опрашивалась бы после него. Раньше панель подписывалась заново при каждой
  // перерисовке (`navigateToTab` в expo-router 58 каждый раз новая функция): порядок «контейнер, панель» получался случайно, а
  // обработчик панели обгонял экранные (проверка код-ревью #1633). Свежие `state` и `navigateToTab` обработчик берёт из `ref`.
  const latest = useRef({ state, navigateToTab });
  useEffect(() => {
    latest.current = { state, navigateToTab };
  });
  useEffect(() => {
    let subscription: { remove: () => void } | null = null;
    let cancelled = false;
    // Продолжение промиса идёт после всех эффектов первой отрисовки (и эффекта контейнера), но раньше любого нажатия.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        const live = latest.current;
        const target = hubBackTarget(live.state.routes, live.state.index);
        if (!target) return false;
        live.navigateToTab(target);
        return true;
      });
    });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);
  // В беседе (с командой и с Эви) панели нет: поле ввода и клавиатура получают весь низ экрана.
  if (!tabBarShown(tier, pathname)) return null;
  const active = activeTabOf(state.routes, state.index);
  const current = state.routes[state.index]?.name;
  const label: Record<TabId, string> = {
    home: shell["nav.home"],
    documents: shell["nav.documents"],
    messages: m("shell.tabChats"),
    study: m("shell.tabStudy"),
    more: m("shell.tabMore"),
  };
  return (
    <View pointerEvents="box-none" testID="tab-bar-anchor" style={{ position: "absolute", left: 16, right: 16, bottom: tabBarBottom(insets.bottom) }}>
      <View
        accessibilityRole="tablist"
        testID="tab-bar"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          minHeight: TAB_BAR_HEIGHT,
          paddingHorizontal: 6,
          paddingVertical: 6,
          borderRadius: TAB_BAR_HEIGHT / 2,
          backgroundColor: tokens.surface,
          borderWidth: 2,
          borderBottomWidth: 4,
          borderColor: tokens.line,
          boxShadow: scheme === "dark" ? undefined : tokens.shadowRaised,
        }}
      >
        {tabIdsFor(tier).map((id) => {
          const route = state.routes.find((r) => r.name === id);
          if (!route) return null;
          const focused = id === active;
          const badge = id === "messages" && unread ? (unread > 99 ? "99+" : String(unread)) : null;
          // Имя вкладки со словами, а не голой цифрой: «Чаты, новых уведомлений: 2».
          const a11yLabel = badge ? `${label[id]}, ${format(shell.notificationsUnread, { count: String(unread) })}` : label[id];
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={a11yLabel}
              onPress={() => {
                // Не на самой вкладке (другая вкладка или раздел внутри «Учёбы»/«Ещё») - на её экран.
                if (current !== id) {
                  navigateToTab(route.key);
                  return;
                }
                // Нажатие на открытые «Чаты» возвращает к списку (вкладки iOS: «на корень»), в том числе из ленты, открытой
                // колокольчиком (`shell/inbox-stack.ts`). Если в стеке беседа с неотправленным, нажатие ничего не делает: возврат
                // к списку закрыл бы беседу и унёс набранное (`shell/unsent-chat.ts`).
                if (id === "messages" && !hasUnsentChat(cabinet)) {
                  const dispatch = descriptors?.[route.key]?.navigation.dispatch;
                  for (const action of inboxToListActions(inboxStackOf(route))) dispatch?.(action as never);
                }
              }}
              testID={`tab-${id}`}
              style={{
                minHeight: 48,
                // 44 - цель нажатия; узкие значки оставляют место подписи открытой вкладки («Документы», KY длиннее)
                minWidth: 44,
                flexShrink: focused ? 1 : 0,
                borderRadius: 24,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: badge && focused ? 12 : 6,
                paddingLeft: focused && !compact ? 12 : 0,
                paddingRight: focused && !compact ? 14 : 0,
                backgroundColor: focused ? tokens.text : "transparent",
              }}
            >
              <View>
                <TabIcon id={id} filled={focused} color={focused ? tokens.surface : tokens.text2} cut={tokens.text} />
                {badge ? (
                  <View
                    testID={`tab-${id}-badge`}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                    style={{
                      position: "absolute",
                      top: -7,
                      left: 13,
                      minWidth: BADGE_MIN_SIZE,
                      minHeight: BADGE_MIN_SIZE,
                      paddingHorizontal: 4,
                      borderRadius: BADGE_MIN_SIZE / 2,
                      borderWidth: 2,
                      borderColor: focused ? tokens.text : tokens.surface,
                      backgroundColor: tokens.accent,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text variant="caption" tone="onAccent" bold maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE} style={{ fontSize: 10.5, lineHeight: 13 }}>
                      {badge}
                    </Text>
                  </View>
                ) : null}
              </View>
              {/* Подпись - только у открытой вкладки. Длинные (KY) ужимаются, а не обрезаются многоточием. */}
              {focused && !compact ? (
                <Text bold maxFontSizeMultiplier={TAB_LABEL_MAX_FONT_SCALE} style={{ color: tokens.surface, fontSize: 15, lineHeight: 20, flexShrink: 1 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75} testID={`tab-${id}-label`}>
                  {label[id]}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
