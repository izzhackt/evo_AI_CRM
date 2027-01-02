// Вкладка «Об экзамене» (контракт §19; веб: components/portal/csca/Overview.tsx): что такое CSCA, календарь сессий,
// кому нужен, предметы и формат, стоимость, вопросы. Контент: один строгий JSON, общий с вебом и iPhone
// (src/content/csca/overview.json), разбор тем же парсером (@web/lib/portal/csca-overview). Дат в тексте нет: ответ
// «Когда проходит экзамен?» ведёт к блоку сессий этой же вкладки. Обзор статичен и виден без сети; календарь сессий
// приходит со своим запросом и подставляется в `sessions`.
// Новый вид (01.12.2026, как «Учёба»): белые карточки без рамки, фото во всю ширину карточки, заголовки секций над группами,
// строки через волосяные линии; состояние «В EVO» - чипом со словом.
import { Fragment, type ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import {
  CSCA_OVERVIEW,
  cscaEvoStatus,
  cscaGroupFacts,
  type CscaEvoStatus,
  type CscaOverviewGroup,
  type CscaOverviewSubject,
} from "@web/lib/portal/csca-overview";

import { StatusChip } from "@/features/hub/controls";
import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { CscaPhoto } from "@/features/learning/csca/CscaPhoto";
import { Disclosure } from "@/features/learning/csca/Disclosure";
import { CARD_PAD, Divider } from "@/features/learning/csca/parts";
import { useLang } from "@/i18n/LangProvider";
import { monoFont, sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

/** Чип «В EVO»: «Уроки и тесты» - зелёный оттенок («есть»), «Позже» и «Пока нет» нейтральные. Смысл несёт слово. */
const EVO_TONE: Record<CscaEvoStatus, "ok" | "neutral"> = { available: "ok", later: "neutral", none: "neutral" };

/** Название предмета или группы: английское слово экзамена, рядом название на языке студента (если оно есть). */
function Names({ en, local, large = false }: { en: string; local: string | null; large?: boolean }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 8 }}>
      <Text variant={large ? "heading" : "body"} accessibilityLanguage="en" style={large ? font.cardTitle : font.rowTitle}>
        {en}
      </Text>
      {local ? (
        <Text variant="secondary" tone="text2" style={font.sub}>
          {local}
        </Text>
      ) : null}
    </View>
  );
}

function FactGrid({ facts, testID }: { facts: readonly { key: string; label: string; value: string }[]; testID?: string }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 8 }} testID={testID}>
      {facts.map((fact) => (
        <View key={fact.key} style={{ gap: 1 }}>
          <Text variant="caption" tone="text2" style={font.label}>
            {fact.label}
          </Text>
          <Text variant="secondary" style={{ fontFamily: sansFont("semibold") }}>
            {fact.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

function SubjectRow({ subject, own, group, open }: { subject: CscaOverviewSubject; own: readonly { key: string; label: string; value: string }[]; group: CscaOverviewGroup; open: readonly string[] }) {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  const status = cscaEvoStatus(subject, open);
  const evo = `${o.subjects.columns.evo[lang]}: ${o.subjects.evoStatus[status][lang]}`;
  const local = subject.name ? subject.name[lang] : null;
  return (
    <View
      accessible
      accessibilityLabel={[subject.nameEn, local, ...own.map((fact) => `${fact.label}: ${fact.value}`), evo].filter(Boolean).join(". ")}
      style={{ gap: 8, paddingHorizontal: CARD_PAD, paddingVertical: 14 }}
      testID={`subject-${group.key}-${subject.key}`}
    >
      <Names en={subject.nameEn} local={local} />
      {own.length > 0 ? <FactGrid facts={own} /> : null}
      <View style={{ flexDirection: "row" }}>
        <StatusChip tone={EVO_TONE[status]} label={evo} />
      </View>
    </View>
  );
}

/** Группа предметов: общие факты один раз сеткой «подпись над значением», ниже предметы строками. */
function GroupCard({ group, open }: { group: CscaOverviewGroup; open: readonly string[] }) {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  const facts = cscaGroupFacts(o, group, lang);
  return (
    <HubCard style={{ overflow: "hidden" }}>
      <View style={{ gap: 12, padding: CARD_PAD }}>
        <View accessibilityRole="header">
          <Names en={group.nameEn} local={group.name[lang]} large />
        </View>
        {facts.shared.length > 0 ? <FactGrid facts={facts.shared} testID={`group-facts-${group.key}`} /> : null}
      </View>
      {group.subjects.map((subject) => (
        <Fragment key={subject.key}>
          <Divider />
          <SubjectRow subject={subject} own={facts.bySubject[subject.key] ?? []} group={group} open={open} />
        </Fragment>
      ))}
    </HubCard>
  );
}

/** «Нужен» закрашенный круг с галочкой, «не нужен» кольцо с чертой: смысл несёт слово, значок только подкрепляет. */
function VerdictIcon({ needed }: { needed: boolean }) {
  const { tokens } = useTheme();
  const color = needed ? tokens.text : tokens.text2;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={28} height={28} viewBox="0 0 28 28" fill="none">
        <Circle cx={14} cy={14} r={13} fill={needed ? color : "none"} stroke={color} strokeWidth={1.5} />
        {needed ? (
          <Path d="m8.5 14.5 3.6 3.5 7.4-8" stroke={tokens.surface} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <Path d="M9 14h10" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
        )}
      </Svg>
    </View>
  );
}

function Verdict({ needed, label, text }: { needed: boolean; label: string; text: string }) {
  return (
    <View style={{ gap: 4, paddingHorizontal: CARD_PAD, paddingVertical: 14 }} testID={needed ? "verdict-needed" : "verdict-not-needed"}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <VerdictIcon needed={needed} />
        <Text variant="body" style={[font.rowTitle, { flex: 1 }]}>
          {label}
        </Text>
      </View>
      <Text variant="secondary" style={{ marginLeft: 42 }}>
        {text}
      </Text>
    </View>
  );
}

function Audience() {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  // Фото кампуса во всю ширину карточки перед текстом, как на вебе в узком листе.
  return (
    <HubCard style={{ overflow: "hidden" }}>
      <CscaPhoto photoKey={o.photos.audience} aspectRatio={16 / 9} testID="overview-photo-audience" />
      <View style={{ paddingHorizontal: CARD_PAD, paddingTop: CARD_PAD, paddingBottom: 2 }}>
        <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
          {o.audience.title[lang]}
        </Text>
      </View>
      <Verdict needed label={o.audience.needed.label[lang]} text={o.audience.needed.text[lang]} />
      <Divider />
      <Verdict needed={false} label={o.audience.notNeeded.label[lang]} text={o.audience.notNeeded.text[lang]} />
    </HubCard>
  );
}

function Subjects({ open }: { open: readonly string[] }) {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading title={o.subjects.title[lang]} />
      {o.subjects.groups.map((group) => (
        <GroupCard key={group.key} group={group} open={open} />
      ))}
    </View>
  );
}

function Fees() {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading title={o.fees.title[lang]} />
      <HubCard style={{ overflow: "hidden" }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8, paddingHorizontal: CARD_PAD, paddingTop: 14, paddingBottom: 10 }}>
          <Text variant="caption" tone="text2" style={[font.label, { flex: 1 }]}>
            {o.fees.columns.subjects[lang]}
          </Text>
          <Text variant="caption" tone="text2" style={font.label}>
            {o.fees.columns.fee[lang]}
          </Text>
        </View>
        {o.fees.rows.map((row) => (
          <Fragment key={row.key}>
            <Divider />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8, minHeight: 52, paddingHorizontal: CARD_PAD, paddingVertical: 14 }} testID={`fee-${row.key}`}>
              <Text variant="body" style={[font.rowTitle, { flex: 1 }]}>
                {row.label[lang]}
              </Text>
              {/* Суммы моноширинным шрифтом, как во всём приложении. */}
              <Text variant="body" style={{ fontFamily: monoFont("bold") }}>
                {row.fee}
              </Text>
            </View>
          </Fragment>
        ))}
      </HubCard>
    </View>
  );
}

/** Вопросы свёрнуты, как `<details>` на вебе; ответ «Когда проходит экзамен?» ведёт к блоку сессий. */
function Faq({ sessionsShown, onOpenSessions }: { sessionsShown: boolean; onOpenSessions: () => void }) {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  return (
    <View style={{ gap: 10 }}>
      <SectionHeading title={o.faq.title[lang]} />
      <HubCard style={{ overflow: "hidden" }}>
        {o.faq.items.map((item, index) => (
          <Fragment key={item.id}>
            {index > 0 ? <Divider /> : null}
            <Disclosure
              testID={`faq-${item.id}`}
              headerTestID={`faq-toggle-${item.id}`}
              minHeight={MIN_TARGET + 12}
              headerStyle={{ paddingHorizontal: CARD_PAD, paddingVertical: 10 }}
              header={
                <Text variant="body" style={font.rowTitle}>
                  {item.question[lang]}
                </Text>
              }
            >
              <View style={{ gap: 8, paddingHorizontal: CARD_PAD, paddingBottom: 14 }}>
                {item.link && !sessionsShown ? (
                  <Text variant="secondary">{item.link.withoutSessions[lang]}</Text>
                ) : (
                  item.answer.map((part, partIndex) => (
                    <Text key={partIndex} variant="secondary">
                      {part[lang]}
                    </Text>
                  ))
                )}
                {item.link && sessionsShown ? <FaqLink label={item.link.label[lang]} onPress={onOpenSessions} /> : null}
              </View>
            </Disclosure>
          </Fragment>
        ))}
      </HubCard>
    </View>
  );
}

function FaqLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={{ alignSelf: "flex-start" }}>
      <Text variant="secondary" accessibilityRole="link" onPress={onPress} testID="faq-sessions" style={{ fontFamily: sansFont("semibold"), textDecorationLine: "underline", paddingVertical: 12 }}>
        {label}
      </Text>
    </View>
  );
}

export function OverviewSection({ sessionsShown, sessions, openSubjects, onOpenSessions }: { sessionsShown: boolean; sessions: ReactNode; openSubjects: readonly string[]; onOpenSessions: () => void }) {
  const { lang } = useLang();
  const o = CSCA_OVERVIEW;
  return (
    <View style={{ gap: 16 }} testID="csca-overview">
      <HubCard style={{ overflow: "hidden" }}>
        <CscaPhoto photoKey={o.photos.hero} aspectRatio={16 / 10} testID="overview-photo-hero" />
        <View style={{ padding: CARD_PAD }}>
          {/* Только главная фраза (Айвар 01.12.2026: короче, минималистичнее); остальные абзацы вступления в модели остаются. */}
          {o.intro.slice(0, 1).map((paragraph, index) => (
            <Text key={index} variant="body" style={[font.rowTitle, { fontSize: 17, lineHeight: 23 }]}>
              {paragraph[lang]}
            </Text>
          ))}
        </View>
      </HubCard>
      {sessions}
      <Audience />
      <Subjects open={openSubjects} />
      <Fees />
      <Faq sessionsShown={sessionsShown} onOpenSessions={onOpenSessions} />
    </View>
  );
}
