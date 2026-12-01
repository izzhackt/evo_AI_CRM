// Обои за лентой беседы (новый вид 30.11.2026): узор EVO из веб-CRM (`--evi-pattern` в staff.css: кубы, шапочки выпускника,
// карандаши, бумажные самолётики), плитка 384×168, повёрнутая на -20°, как у веба. Узор стоит на месте, лента прокручивается
// поверх. Это только фон: текст на него не опирается, читалка его не видит.
// Фон чуть темнее страницы (светлая тема: `skeleton` под белыми пузырями; тёмная: сам `bg`, пузыри `surface` светлее него),
// рисунок - цвет текста с малой непрозрачностью: на светлом он чуть темнее фона, на тёмном чуть светлее (тот же тихий шаг).
import { StyleSheet, View } from "react-native";
import Svg, { Defs, G, Path, Pattern, Rect } from "react-native-svg";

import { useTheme } from "@/theme/ThemeProvider";

/** Фигуры узора в своих координатах (веб: `<g id='s|c|p|a'>`). */
const SHAPES = {
  // кубик
  s: ["M0 91 156 180 312 91 312 270 156 361 0 270Z", "M0 91 156 0 156 12 10 97Z", "M74 133 228 43 228 55 84 139Z"],
  // шапочка выпускника
  c: ["M0 90 160 10 320 90 160 170Z", "M60 140 160 190 260 140 260 222Q160 272 60 222Z", "M292 104 302 99 302 220 292 220Z", "M283 216 311 216 316 262 278 262Z"],
  // карандаш
  p: ["M64 0 270 0 270 60 64 60Z", "M284 0 340 30 284 60Z", "M18 0 50 0 50 60 18 60Q4 60 4 46L4 14Q4 0 18 0Z"],
  // бумажный самолётик
  a: ["M0 118 310 0 112 150Z", "M128 160 310 6 236 236Z", "M112 168 140 182 104 226Z"],
} as const;

/** Места фигур в плитке 384×168: сдвиг и масштаб, как у `<use>` веба (последняя шапочка - перенос через край плитки). */
const PLACES: readonly (readonly [keyof typeof SHAPES, number, number, number])[] = [
  ["s", 30.5, 21.8, 0.112],
  ["c", 121.6, 22.3, 0.14],
  ["p", 213.9, 37.5, 0.15],
  ["a", 315.9, 26.7, 0.13],
  ["p", 69.9, 121.5, 0.15],
  ["a", 171.8, 110.7, 0.13],
  ["s", 270.5, 105.8, 0.112],
  ["c", 361.6, 106.3, 0.14],
  ["c", -22.4, 106.3, 0.14],
];

/** Непрозрачность рисунка: виден, но тише любого текста (у веба шаг узора к фону около 1.08:1). */
const INK_OPACITY = 0.06;

export function ChatWallpaper() {
  const { tokens, scheme } = useTheme();
  const ink = tokens.text;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="chat-wallpaper"
      style={[StyleSheet.absoluteFill, { backgroundColor: scheme === "dark" ? tokens.bg : tokens.skeleton }]}
    >
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="evo-doodles" patternUnits="userSpaceOnUse" width={384} height={168} patternTransform="rotate(-20)">
            {/* Как у веба: фигура залита и обведена (6 в своих координатах, скругление углов), рисунок сплошной. */}
            <G fill={ink} stroke={ink} strokeWidth={6} strokeLinejoin="round">
              {PLACES.map(([shape, x, y, scale], index) => (
                <G key={index} transform={`translate(${x} ${y}) scale(${scale})`}>
                  {SHAPES[shape].map((d) => (
                    <Path key={d} d={d} />
                  ))}
                </G>
              ))}
            </G>
          </Pattern>
        </Defs>
        {/* Непрозрачность у всего слоя, а не у фигур: обводка поверх заливки не темнеет по краям. */}
        <Rect width="100%" height="100%" fill="url(#evo-doodles)" opacity={INK_OPACITY} />
      </Svg>
    </View>
  );
}
