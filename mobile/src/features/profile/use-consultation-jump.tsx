// Ссылка «к консультации» (кнопка под репликой Эви: `/profile?to=consultation&at=<метка>`): «Профиль» показывает «Данные» и один
// раз прокручивает к карточке консультации (веб ведёт к ней же). Отметка перед карточкой появляется, когда всё выше неё уже
// прочитано (иначе карточка ещё уехала бы вниз), и заново на каждую ссылку: так она сообщает своё место.
import { useLocalSearchParams } from "expo-router";
import { useRef, useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";

import { useReducedMotion } from "@/ui/a11y";
import type { ScrollTarget } from "@/ui/Screen";

export function useConsultationJump(ready: boolean, onLink: () => void) {
  const params = useLocalSearchParams<{ to?: string; at?: string }>();
  const link = params.to === "consultation" ? `consultation:${params.at ?? ""}` : null;
  const [seenLink, setSeenLink] = useState<string | null>(null);
  const [wanted, setWanted] = useState(false);
  if (seenLink !== link) {
    setSeenLink(link);
    setWanted(link !== null);
    if (link !== null) onLink();
  }
  const scrollRef = useRef<ScrollTarget>(null);
  const reducedMotion = useReducedMotion();
  const place = (event: LayoutChangeEvent) => {
    setWanted(false);
    scrollRef.current?.scrollTo({ y: event.nativeEvent.layout.y, animated: !reducedMotion });
  };
  const mark = wanted && ready ? <View key={link} collapsable={false} onLayout={place} testID="profile-consultation-mark" /> : null;
  return { scrollRef, mark };
}
