// Фото кампуса в обзоре CSCA (веб: OverviewPhoto в components/portal/csca/Overview.tsx): кадр по точке из манифеста фото.
// Подписи автора и лицензии на нём нет (решение владельца 07.12.2026): они есть в манифесте (`src/content/csca/photos.json`),
// на экране намеренно не рисуются.
import { Image } from "expo-image";
import { View } from "react-native";

import { CSCA_OVERVIEW_PHOTOS } from "@web/lib/portal/csca-overview";

import { photoSource } from "@/features/learning/csca/overview-photos";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";

/** «50% 55%» из манифеста в точку кадра `contentPosition`; неразобранное значение даёт середину. */
export function photoPosition(value: string): { left: `${number}%`; top: `${number}%` } {
  const match = /^(\d{1,3})%\s+(\d{1,3})%$/u.exec(value.trim());
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  return match ? { left: `${clamp(Number(match[1]))}%`, top: `${clamp(Number(match[2]))}%` } : { left: "50%", top: "50%" };
}

export function CscaPhoto({ photoKey, aspectRatio, rounded = false, testID }: { photoKey: string; aspectRatio: number; rounded?: boolean; testID?: string }) {
  const { lang } = useLang();
  const { tokens } = useTheme();
  const photo = CSCA_OVERVIEW_PHOTOS.find((entry) => entry.key === photoKey);
  const source = photo ? photoSource(photo) : null;
  if (!photo || !source) return null;
  return (
    <View testID={testID} style={{ aspectRatio, overflow: "hidden", backgroundColor: tokens.skeleton, borderRadius: rounded ? tokens.radiusItem : 0 }}>
      <Image source={source} contentFit="cover" contentPosition={photoPosition(photo.objectPosition)} accessibilityLabel={photo.alt[lang]} style={{ width: "100%", height: "100%" }} />
    </View>
  );
}
