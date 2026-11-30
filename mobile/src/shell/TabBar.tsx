import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "expo-router";
import { useEffect, useState } from "react";
import type { BottomTabBarProps } from "expo-router/js-tabs";
import { Animated, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePortalUnread } from "@/api/PortalPoll";
import { usePortalApi } from "@/api/PortalApi";
import { useLang } from "@/i18n/LangProvider";
import { SECTION_ICONS } from "@/shell/icons";
import { BADGE_MAX_FONT_SCALE, BADGE_MIN_SIZE } from "@/shell/badge";
import { tabBarDock, tabBarShown } from "@/shell/chat-fab-rules";
import { inboxStackOf, inboxToListActions } from "@/shell/inbox-stack";
import { PHONE_TABS, SECTIONS } from "@/shell/sections";
import { reportTabBarHeight, useMeasuredTabBarHeight } from "@/shell/tab-bar-metrics";
import { hasUnsentChat } from "@/shell/unsent-chat";
import { useTheme } from "@/theme/ThemeProvider";
import { bezierOf, useReducedMotion } from "@/ui/motion";
import { Text } from "@/ui/Text";

export { TAB_BAR_CLEARANCE } from "@/shell/useTabBarClearance";

/** Плавающая панель: отступ 12, радиус 20, поверхность + линия + тень, вкладка >= 52; справа от неё кнопка «Написать EVO». */
export function TabBar({ state, descriptors, navigateToTab }: BottomTabBarProps) {
  const { tokens, scheme } = useTheme();
  const { shell, format } = useLang();
  const insets = useSafeAreaInsets();
  const unread = usePortalUnread();
  const pathname = usePathname();
  const { tier } = usePortalApi();
  const cabinet = useQueryClient();
  const measured = useMeasuredTabBarHeight();
  const shown = tabBarShown(tier, pathname);
  const motionless = useReducedMotion();
  // Справа панель оставляет место под кнопку «Написать EVO»: те же размеры, что у самой кнопки (`tabBarDock`). Где кнопки нет
  // («Входящие»), панель плавно занимает её место за `motionBase`, а не прыгает при смене вкладки.
  const { bar } = tabBarDock(tier, pathname, measured, insets);
  const [right] = useState(() => new Animated.Value(bar.right));
  useEffect(() => {
    if (motionless) {
      right.setValue(bar.right);
      return undefined;
    }
    const animation = Animated.timing(right, { toValue: bar.right, duration: tokens.motionBase, easing: bezierOf(tokens.easeOut), useNativeDriver: false });
    animation.start();
    return () => animation.stop();
  }, [bar.right, motionless, right, tokens.easeOut, tokens.motionBase]);
  // Панели нет (беседа, approved) или она ушла: высота для кнопки «Написать EVO» снова «неизвестна» (tab-bar-metrics.ts).
  useEffect(() => {
    if (!shown) reportTabBarHeight(0);
  }, [shown]);
  useEffect(() => () => reportTabBarHeight(0), []);
  // В беседе (с командой и с Эви) панель убрана: поле ввода и клавиатура получают весь низ экрана. Одна вкладка (approved) - не
  // панель: остаётся шапка с ☰ (веб Shell.tsx, `tabSections.length > 1`).
  if (!shown) return null;
  const visible = state.routes.filter((r) => (PHONE_TABS as readonly string[]).includes(r.name));
  return (
    <Animated.View pointerEvents="box-none" testID="tab-bar-anchor" style={{ position: "absolute", left: bar.left, right, bottom: bar.bottom }}>
      <View
        accessibilityRole="tablist"
        testID="tab-bar"
        // Настоящая высота панели уходит кнопке «Написать EVO»: по ней диаметр кнопки и её место по центру панели.
        onLayout={(event) => reportTabBarHeight(event.nativeEvent.layout.height)}
        style={{
          flexDirection: "row",
          backgroundColor: tokens.surface,
          borderRadius: 20,
          borderWidth: 1,
          borderColor: tokens.line,
          padding: 4,
          boxShadow: scheme === "dark" ? undefined : tokens.shadowRaised,
        }}
      >
        {visible.map((route) => {
          const section = SECTIONS.find((s) => s.id === route.name);
          if (!section) return null;
          const focused = state.routes[state.index]?.key === route.key;
          const Icon = SECTION_ICONS[section.icon];
          const color = focused ? tokens.accent : tokens.text2;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              // Имя вкладки со словами, а не голой цифрой (веб: «Входящие» и скрытое «Новых уведомлений: N» в одной ссылке).
              accessibilityLabel={section.id === "messages" && unread ? `${shell[section.navKey]}, ${format(shell.notificationsUnread, { count: String(unread) })}` : undefined}
              onPress={() => {
                if (!focused) {
                  navigateToTab(route.key);
                  return;
                }
                // Нажатие на открытую вкладку «Входящие» возвращает к списку (вкладки iOS: «на корень»), в том числе из ленты,
                // открытой колокольчиком: списка под ней в стеке нет (`shell/inbox-stack.ts`). Если под лентой или списком лежит беседа с
                // неотправленным, нажатие ничего не делает, как на main: возврат к списку закрыл бы беседу и унёс набранное (`shell/unsent-chat.ts`).
                if (section.id === "messages" && !hasUnsentChat(cabinet)) {
                  const dispatch = descriptors?.[route.key]?.navigation.dispatch;
                  for (const action of inboxToListActions(inboxStackOf(route))) dispatch?.(action as never);
                }
              }}
              testID={`tab-${section.id}`}
              // Открытая вкладка: красные значок и слово, без плашки (веб, телефон: `.pt-nav-link[aria-current]` без фона и планки).
              style={{ flex: 1, minHeight: 52, borderRadius: 16, alignItems: "center", justifyContent: "center", gap: 2 }}
            >
              <View>
                {Icon ? <Icon size={20} strokeWidth={1.75} color={color} /> : null}
                {section.id === "messages" && unread ? (
                  <View testID="tab-messages-badge" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ position: "absolute", top: -6, right: -12, minWidth: BADGE_MIN_SIZE, minHeight: BADGE_MIN_SIZE, paddingHorizontal: 5, borderRadius: BADGE_MIN_SIZE / 2, backgroundColor: tokens.accent, alignItems: "center", justifyContent: "center" }}>
                    <Text variant="caption" tone="onAccent" bold maxFontSizeMultiplier={BADGE_MAX_FONT_SCALE} style={{ fontSize: 11, lineHeight: 14 }}>
                      {unread > 99 ? "99+" : unread}
                    </Text>
                  </View>
                ) : null}
              </View>
              {/* Длинные подписи (KY «Келген каттар») на узкой панели ужимаются, а не обрезаются многоточием. */}
              <Text variant="tab" bold={focused} style={{ color }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
                {shell[section.navKey]}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}
