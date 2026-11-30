import { usePathname } from "expo-router";
import { MessageCircle } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Animated, Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePortalApi } from "@/api/PortalApi";
import { go, WRITE_EVO_ROUTE } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { tabBarDock } from "@/shell/chat-fab-rules";
import { useMeasuredTabBarHeight } from "@/shell/tab-bar-metrics";
import { useTheme } from "@/theme/ThemeProvider";
import { bezierOf, useReducedMotion } from "@/ui/motion";

/**
 * Круглая кнопка «Написать EVO» (веб `.pt-chat-fab`) справа от плавающей панели вкладок, в одном ряду с ней: открывает беседу.
 * Встаёт в место, которое панель оставила справа (`tabBarDock`), поэтому содержимое экрана не закрывает.
 */
export function ChatFab() {
  const { tier } = usePortalApi();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { tokens, scheme } = useTheme();
  const { t } = useLang();
  const tabBarHeight = useMeasuredTabBarHeight();
  const { fab } = tabBarDock(tier, pathname, tabBarHeight, insets);
  const motionless = useReducedMotion();
  const visible = fab !== null;
  const [appear] = useState(() => new Animated.Value(motionless ? 1 : 0));
  // Кнопка возвращается (ушли с «Входящих» или из беседы) после того, как панель освободила место справа: ждёт `motionBase`
  // и проявляется за `motionFast`, поэтому не ложится на ещё широкую панель. При «Уменьшить движение» стоит сразу.
  useEffect(() => {
    if (!visible) return undefined;
    if (motionless) {
      appear.setValue(1);
      return undefined;
    }
    appear.setValue(0);
    const animation = Animated.timing(appear, { toValue: 1, duration: tokens.motionFast, delay: tokens.motionBase, easing: bezierOf(tokens.easeOut), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [appear, motionless, tokens.easeOut, tokens.motionBase, tokens.motionFast, visible]);
  if (!fab) return null;
  const label = t("home").writeAction;
  return (
    <Animated.View pointerEvents="box-none" testID="chat-fab-anchor" style={{ position: "absolute", right: fab.right, bottom: fab.bottom, opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => go(WRITE_EVO_ROUTE)}
        testID="chat-fab"
        hitSlop={4}
        style={{
          width: fab.size,
          height: fab.size,
          borderRadius: fab.size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: tokens.accent,
          boxShadow: scheme === "dark" ? undefined : tokens.shadowRaised,
        }}
      >
        <MessageCircle size={fab.iconSize} strokeWidth={1.75} color={tokens.onAccent} />
      </Pressable>
    </Animated.View>
  );
}
