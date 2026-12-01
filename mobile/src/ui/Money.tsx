// Денежная сумма: везде одним начертанием - моноширинным (JetBrains Mono, вариант `data`), как в строках платежей. Решение
// владельца (правка к новому виду 30.11.2026): суммы «К оплате», «600 $» на «Главной» и в «Ещё», плитки «Оплаты», сумма в «Как
// оплатить» и стоимость в карточках вузов выглядят одинаково, а цифры встают одной ширины. Шрифт Golos с `tabular-nums` для сумм
// не берём. `weight` - вес JetBrains Mono (у варианта `data` прежнее `bold` меняло гарнитуру на Golos), `size` - размер, если нужен
// крупнее обычного (`data`: 15 pt); остальное - как у `Text`.
import type { TextProps } from "react-native";

import { monoFont, type Weight } from "@/theme/fonts";
import { Text } from "@/ui/Text";

export function Money({ weight = "regular", size, style, ...rest }: Omit<TextProps, "children"> & { children: string; weight?: Weight; size?: number; tone?: "text" | "text2" }) {
  return <Text variant="data" {...rest} style={[{ fontFamily: monoFont(weight) }, size ? { fontSize: size, lineHeight: size * 1.15 } : null, style]} />;
}
