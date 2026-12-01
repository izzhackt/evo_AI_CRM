// Одна услуга «Оплаты» (веб: ServiceBlock в PaymentsView.tsx, #1452), новый вид (01.12.2026): белая карточка без рамки. Сверху
// название (категория «Услуги EVO», а не сгенерированное «Получено в USD») и имя транша, сводка «К оплате», «Оплачено» (с суммой
// на проверке), «Осталось» и «Возвращено» строками «подпись - сумма», полоса оплаты и «Следующий шаг»; ниже строки платежей.
import { View } from "react-native";
import type { PaymentProofResult } from "@web/lib/portal/payment-proof";

import type { AmountTile, ProgressBar, ServiceView } from "@/domain/payments-model";
import { font, HubCard } from "@/features/hub/parts";
import type { PaymentsIo } from "@/features/payments/io";
import { PaymentTable, type AttachedProofs } from "@/features/payments/PaymentRow";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Money } from "@/ui/Money";
import { GrowX } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** Название услуги в карточке: ступенью ниже заголовка раздела «Платежи» (19). */
const SERVICE_TITLE = { fontFamily: sansFont("bold"), fontSize: 17, lineHeight: 22 } as const;

/**
 * Сводка услуги строками: подпись слева, сумма справа (моноширинным, решение владельца). Строка не делит ширину с соседними
 * суммами, поэтому длинная сумма в сомах не рвётся; не помещается рядом с подписью - уходит строкой ниже.
 */
function Amounts({ tiles, index }: { tiles: readonly AmountTile[]; index: number }) {
  return (
    <View style={{ gap: 8 }}>
      {tiles.map((tile) => (
        <View key={tile.key} accessible style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", columnGap: 12, rowGap: 2 }}>
          <Text variant="secondary" tone="text2" style={[font.sub, { paddingTop: 1 }]}>
            {tile.label}
          </Text>
          <View style={{ flexShrink: 1, alignItems: "flex-end" }}>
            <Money weight="bold" size={16} testID={`amount-${tile.key}-${index}`}>
              {tile.value}
            </Money>
            {tile.aside ? (
              <Text variant="caption" tone="text2" style={{ textAlign: "right" }} testID={`amount-${tile.key}-aside-${index}`}>
                {tile.aside}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * Полоса «оплачено из» видом `ProgressLine` «Учёбы» (8 pt, радиус 4, заливка цветом текста): зачтённое сплошным, чеки на проверке
 * серым следом (веб: `.pt-pay-bar`). Заполненная часть один раз вырастает слева направо (`GrowX`, при «Уменьшить движение» стоит
 * сразу). Для читалки - одна подпись и целые проценты.
 */
function Bar({ bar, testID }: { bar: ProgressBar; testID: string }) {
  const { tokens } = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={bar.label}
      accessibilityValue={{ min: 0, max: 100, now: bar.valueNow }}
      testID={testID}
      style={{ height: 8, overflow: "hidden", borderRadius: 4, backgroundColor: tokens.line }}
    >
      <GrowX style={{ flex: 1, flexDirection: "row" }} delay={0}>
        <View testID={`${testID}-paid`} style={{ width: `${bar.paidPct}%`, height: 8, backgroundColor: tokens.text }} />
        {bar.reviewPct > 0 ? <View testID={`${testID}-review`} style={{ width: `${bar.reviewPct}%`, height: 8, backgroundColor: tokens.text2 }} /> : null}
      </GrowX>
    </View>
  );
}

export function ServiceBlock({
  view,
  index,
  io,
  attached,
  onAttached,
}: {
  view: ServiceView;
  index: number;
  io: PaymentsIo;
  attached: AttachedProofs;
  onAttached: (lineKey: string, result: PaymentProofResult | null) => void;
}) {
  const { t } = useLang();
  const strings = t("admission");
  return (
    <HubCard testID={`payment-${index}`} style={{ overflow: "hidden" }}>
      <View style={{ padding: 16, gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Text variant="heading" accessibilityRole="header" style={SERVICE_TITLE} testID={`payment-${index}-title`}>
            {view.title}
          </Text>
          {view.sharedName ? (
            <Text variant="secondary" tone="text2" style={font.sub} testID={`payment-${index}-name`}>
              {view.sharedName}
            </Text>
          ) : null}
        </View>
        <Amounts tiles={view.tiles} index={index} />
        {view.bar ? <Bar bar={view.bar} testID={`payment-${index}-bar`} /> : null}
        {view.nextActions.map((action) => (
          <Text key={action} variant="secondary" testID={`payment-${index}-next`}>
            <Text variant="secondary" bold>
              {strings.nextStepLabel}
            </Text>{" "}
            {action}
          </Text>
        ))}
      </View>
      {view.lines.length > 0 ? <PaymentTable lines={view.lines} dividedFirst io={io} attached={attached} onAttached={onAttached} testIDPrefix={`payment-${index}`} /> : null}
    </HubCard>
  );
}
