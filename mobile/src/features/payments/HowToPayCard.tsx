// «Как оплатить» (веб: HowToPayCard.tsx, #1476), новый вид (01.12.2026): заголовок раздела и белая карточка без рамки со строками
// «подпись над значением» и круглой кнопкой «Скопировать» справа: банк, получатель, телефон из текста реквизитов и «Сумма к оплате»
// (ближайший неоплаченный транш, срок под суммой, просроченный - красным). Ниже остальной текст реквизитов как есть и QR
// (`HowToPayQr`). Блока нет, пока реквизитов нет. Строки-пояснения «Оплатили? Приложите чек…» под QR нет (владелец 01.12.2026:
// заголовки, данные и кнопки): кнопка чека стоит в строке платежа.
import { Check, Copy } from "lucide-react-native";
import { Fragment, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import type { PaymentDetails } from "@web/lib/portal/payment-center";
import { parseHowToPayText, type HowToPayAmount, type HowToPayFieldKey } from "@web/lib/portal/how-to-pay";

import { font, HubCard, SectionHeading } from "@/features/hub/parts";
import { HowToPayQr } from "@/features/payments/HowToPayQr";
import type { PaymentsIo } from "@/features/payments/io";
import { Divider } from "@/features/payments/parts";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Money } from "@/ui/Money";
import { Text } from "@/ui/Text";

type FieldKey = HowToPayFieldKey | "amount";
type Feedback = Readonly<{ key: FieldKey; ok: boolean }>;
type Row = Readonly<{ key: FieldKey; value: string; copyValue: string; due: string | null; overdue: boolean }>;

const COPY_LABEL = { bank: "howToPayCopyBank", recipient: "howToPayCopyRecipient", phone: "howToPayCopyPhone", amount: "howToPayCopyAmount" } as const;
const FIELD_LABEL = { bank: "howToPayBankLabel", recipient: "howToPayRecipientLabel", phone: "howToPayPhoneLabel", amount: "howToPayAmountLabel" } as const;

/** Строка реквизита: подпись, значение (сумма - моноширинным), срок суммы, отклик копирования и круглая кнопка 44 справа. */
function CopyRow({ row, mine, onCopy }: { row: Row; mine: Feedback | null; onCopy: () => void }) {
  const { t } = useLang();
  const { tokens } = useTheme();
  const strings = t("admission");
  return (
    <View testID={`how-to-pay-${row.key}`} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 10 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="caption" tone="text2">
          {strings[FIELD_LABEL[row.key]]}
        </Text>
        {row.key === "amount" ? (
          <Money weight="bold" size={tokens.sizeBody} selectable testID={`how-to-pay-${row.key}-value`}>
            {row.value}
          </Money>
        ) : (
          <Text variant="body" selectable style={font.rowTitle} testID={`how-to-pay-${row.key}-value`}>
            {row.value}
          </Text>
        )}
        {row.due ? (
          <Text variant="caption" tone={row.overdue ? "error" : "text2"} style={{ fontVariant: ["tabular-nums"] }}>
            {row.due}
          </Text>
        ) : null}
        {mine ? (
          <Text variant="caption" tone={mine.ok ? "ok" : "error"} accessibilityLiveRegion="polite" accessibilityRole={mine.ok ? undefined : "alert"} testID={`how-to-pay-${row.key}-feedback`}>
            {mine.ok ? strings.howToPayCopied : strings.howToPayCopyFailed}
          </Text>
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={strings[COPY_LABEL[row.key]]}
        onPress={onCopy}
        testID={`how-to-pay-${row.key}-copy`}
        style={({ pressed }) => ({ width: MIN_TARGET, height: MIN_TARGET, borderRadius: MIN_TARGET / 2, alignItems: "center", justifyContent: "center", backgroundColor: tokens.bg, transform: [{ scale: pressed ? tokens.pressScale : 1 }] })}
      >
        {mine?.ok ? <Check size={18} strokeWidth={2} color={tokens.ok} /> : <Copy size={18} strokeWidth={1.8} color={tokens.text} />}
      </Pressable>
    </View>
  );
}

export function HowToPayCard({ details, amount = null, io }: { details: PaymentDetails; amount?: HowToPayAmount | null; io: PaymentsIo }) {
  const { t, format } = useLang();
  const strings = t("admission");
  const parsed = parseHowToPayText(details.text);
  const qrId = details.hasQr ? details.qrId : null;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async (key: FieldKey, value: string) => {
    const ok = await io.copyText(value);
    setFeedback({ key, ok });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setFeedback(null);
    }, 2000);
  };

  const dueText = amount?.dueOn ? format(amount.overdue ? strings.howToPayAmountOverdue : strings.howToPayAmountDue, { date: amount.dueOn }) : null;
  const rows: Row[] = [
    ...parsed.fields.map((item) => ({ key: item.key as FieldKey, value: item.value, copyValue: item.copyValue, due: null, overdue: false })),
    ...(amount ? [{ key: "amount" as const, value: amount.display, copyValue: amount.copyValue, due: dueText, overdue: amount.overdue }] : []),
  ];
  // Показать нечего (ни строк, ни текста, ни QR) - нет и пустой карточки.
  if (rows.length === 0 && !parsed.rest && !qrId) return null;

  // Строки, остальной текст и QR - соседи одной карточки с линиями между ними.
  return (
    <View testID="how-to-pay" style={{ gap: 10 }}>
      <SectionHeading title={strings.howToPayTitle} />
      <HubCard style={{ overflow: "hidden" }}>
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            {index > 0 ? <Divider /> : null}
            <CopyRow row={row} mine={feedback?.key === row.key ? feedback : null} onCopy={() => void copy(row.key, row.copyValue)} />
          </Fragment>
        ))}
        {parsed.rest ? (
          <>
            {rows.length > 0 ? <Divider /> : null}
            <View style={{ padding: 16 }}>
              <Text variant="body" selectable testID="how-to-pay-text">
                {parsed.rest}
              </Text>
            </View>
          </>
        ) : null}
        {qrId ? (
          <>
            {rows.length > 0 || parsed.rest ? <Divider /> : null}
            <HowToPayQr qrId={qrId} brand={parsed.brand} io={io} />
          </>
        ) : null}
      </HubCard>
    </View>
  );
}
