import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { BackHandler } from "react-native";

import { EviScreen } from "@/features/learning/evi/EviScreen";
import { useFocusEffect } from "@/lib/focus";

/**
 * Эви открыта со строки «Эви» в «Чатах» (`?from=chats`, новый вид 30.11.2026): стрелка экрана подписана «Чаты» и ведёт в «Чаты», и
 * «Назад» Android ведёт туда же, а свайп iPhone выключен: он снял бы Эви со стека и показал каталог «Профессий» под ней.
 */
export default function EviRoute() {
  const fromChats = useLocalSearchParams<{ from?: string }>().from === "chats";
  useFocusEffect(
    useCallback(() => {
      if (!fromChats) return undefined;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        router.navigate("/messages");
        return true;
      });
      return () => sub.remove();
    }, [fromChats]),
  );
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !fromChats }} />
      <EviScreen fromChats={fromChats} />
    </>
  );
}
