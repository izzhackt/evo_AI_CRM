// Карточки «Главной» (HomeCase, HomeDates, HomeNews, CscaHomeCard, карточка анкеты approved и задача EVO из
// OverviewView; веб #1412, #1355, #1489). Каждая карточка получает уже прочитанные данные и своё состояние: сбой
// одного источника не трогает остальные. Новый вид (вариант B «Живой EVO», 30.11.2026): заголовок раздела с числом над
// карточкой листа (sheet.tsx), у главного дела - плитка 52, сумма крупно, срок «до …» и одна красная кнопка. Тексты те же,
// что у веба, кроме главного дела (слово дела над названием): сверку держит src/domain/__tests__/home-web-parity.test.tsx.
import { Bell, CalendarDays, Check, ChevronRight, ClipboardCheck, FileText, GraduationCap, MessagesSquare, Wallet, type LucideIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { PublishedUniversity } from "@web/lib/platform-university-catalog";
import type { CscaHomeCardView } from "@web/lib/portal/csca-home-card";
import { homeDaysLabel, homeDaysUntil, homeMonthShort, homeTimeLabel, homeWeek, laterHomeDate, upcomingHomeDates, type HomeDateItem } from "@web/lib/portal/home-dates";
import { formatPortalString, type PortalStrings } from "@web/lib/portal/i18n";
import { nearestUniversityIntake, universityDateLabel, universityMonthLabel } from "@web/lib/portal/universities";

import { applicationSteps, caseRows, homeDueStatus, type HomeApplication, type HomeNewsView } from "@/domain/home-model";
import type { StudentPortalAction, StudentPortalEvoAction, StudentPortalOverview } from "@/domain/portal-source";
import {
  actionHref,
  actionTitle,
  evoActionDueLabel,
  evoActionStatusLabel,
  evoActionTone,
  formatPortalMoney,
  notificationRoute,
  portalNotificationKind,
  portalNotificationText,
  studentActionDueLabel,
  type PortalNotificationKind,
} from "@/domain/presentation";
import { IconTile, SHEET_GHOST_BUTTON, SHEET_PRIMARY_BUTTON, SectionHead, SheetCard } from "@/features/home/sheet";
import { APPLICATION_ROUTE, go, goStamped, openLink } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { CardSkeleton, EmptyBlock, InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { StatusPill } from "@/ui/StatusPill";
import { Text } from "@/ui/Text";

type Load = { state: "loading" } | { state: "error"; message: string; onRetry: () => void };

function Skeletons({ load, label }: { load: Load; label: string }) {
  const { m } = useLang();
  return load.state === "loading" ? (
    <CardSkeleton label={`${label}. ${m("state.loading")}`} />
  ) : (
    <InlineAlert message={load.message} retryLabel={m("gate.retry")} onRetry={load.onRetry} testID="card-error" />
  );
}

// ---- Что сделать сейчас ----------------------------------------------------------

/** «?» у заголовка раздела: пояснение «откуда это» по нажатию, а не строкой на экране (веб HomeHint, 18.11.2026). */
function HintButton({ label, open, onPress }: { label: string; open: boolean; onPress: () => void }) {
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={4}
      testID="case-hint"
      style={{ width: MIN_TARGET, height: MIN_TARGET, marginVertical: -8, marginRight: -12, alignItems: "center", justifyContent: "center" }}
    >
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: open ? tokens.text : tokens.text2, alignItems: "center", justifyContent: "center" }}>
        <Text variant="caption" bold style={{ color: open ? tokens.text : tokens.text2, lineHeight: 15 }}>
          ?
        </Text>
      </View>
    </Pressable>
  );
}

function actionIcon(action: StudentPortalAction): LucideIcon {
  return action.kind === "payment" ? Wallet : FileText;
}

/** Что за дело одним словом над названием: «Оплата», «Загрузите документ», «Замените документ» (слова `actionTitle`). */
function actionVerb(action: StudentPortalAction, admission: PortalStrings<"admission">): string {
  return action.kind === "payment" ? admission.actionPayment : action.kind === "upload_document" ? admission.actionUpload : admission.actionReplace;
}

/** Срок дела словом в пилюле: «через 5 дней», «завтра», красным «просрочено на 3 дня» (HomeCase DueStatus, веб). */
function DueStatus({ dueAt, now, testID }: { dueAt: string; now: Date; testID?: string }) {
  const { lang, t } = useLang();
  const status = homeDueStatus(dueAt, now, lang, t("home"));
  return <StatusPill label={status.label} tone={status.tone} testID={testID} />;
}

/** Сумма и срок главного дела одной строкой (макет): «600 $», значок календаря и «до 20.01.2027», пилюля «через 51 день». */
function PrimaryTerms({ action, now }: { action: StudentPortalAction; now: Date }) {
  const { t, format } = useLang();
  const { tokens } = useTheme();
  const admission = t("admission");
  const due = action.dueAt ? studentActionDueLabel(action) : null;
  if (!due && action.kind !== "payment") return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 8 }}>
      {action.kind === "payment" ? (
        <Text testID="case-primary-amount" maxFontSizeMultiplier={1.4} style={{ fontFamily: sansFont("bold"), fontSize: AMOUNT_SIZE, lineHeight: AMOUNT_SIZE * 1.15, fontVariant: ["tabular-nums"], color: tokens.text }}>
          {formatPortalMoney(action.amountMinor, action.currency)}
        </Text>
      ) : null}
      {due && action.dueAt ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <CalendarDays size={16} strokeWidth={1.75} color={tokens.text2} />
            <Text variant="secondary" tone="text2" style={{ fontVariant: ["tabular-nums"] }}>
              {format(admission.howToPayAmountDue, { date: due })}
            </Text>
          </View>
          <DueStatus dueAt={action.dueAt} now={now} testID="case-primary-due" />
        </View>
      ) : null}
    </View>
  );
}

/** Сумма главного дела (макет: 26 pt жирным, Golos с цифрами одной ширины). */
const AMOUNT_SIZE = 26;

export function CaseCard({ overview, load, now }: { overview: StudentPortalOverview | null; load: Load | null; now: Date }) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const admission = t("admission");
  const { primary, next, remaining } = caseRows(overview);
  const [hint, setHint] = useState(false);
  const failed = load !== null;
  return (
    <View style={{ gap: 12 }}>
      <SectionHead
        title={home.caseHeading}
        count={failed ? null : (overview?.studentActions.length ?? null)}
        action={failed ? null : <HintButton label={home.caseHint} open={hint} onPress={() => setHint((value) => !value)} />}
      />
      <SheetCard>
        {hint ? (
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: tokens.bg }} testID="case-hint-text">
            <Text variant="caption">{home.caseFoot}</Text>
          </View>
        ) : null}
        {load ? (
          <Skeletons load={load} label={home.caseHeading} />
        ) : primary ? (
          <View style={{ gap: 16 }} testID="case-primary">
            <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
              <IconTile icon={actionIcon(primary)} size={52} accent />
              {/* Читалка слышит одну фразу «Оплата: Сервисный сбор EVO», как заголовок дела веба. */}
              <View accessible accessibilityLabel={actionTitle(primary, admission)} testID="case-primary-title" style={{ flex: 1, gap: 2 }}>
                <Text variant="caption" tone="text2">
                  {actionVerb(primary, admission)}
                </Text>
                <Text variant="heading" style={{ fontFamily: sansFont("bold"), fontSize: 19, lineHeight: 24 }}>
                  {primary.label}
                </Text>
              </View>
            </View>
            {/* Срок и сумма - только когда они есть: «Срок: не указан» ничего не сообщает. */}
            <PrimaryTerms action={primary} now={now} />
            {/* Красная кнопка только у первого дела: следующие - строками ниже. */}
            <Button
              label={primary.kind === "payment" ? admission.openPayment : admission.openDocument}
              onPress={() => go(actionHref(primary))}
              testID="case-open"
              style={SHEET_PRIMARY_BUTTON}
            />
          </View>
        ) : (
          <EmptyBlock icon={ClipboardCheck} title={overview ? admission.calmDone : admission.calmNoPlan} />
        )}
        {!failed && (next.length > 0 || remaining > 0) ? (
          <View testID="case-rest" style={{ marginHorizontal: -16, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
            {next.map((action, index) => {
              const due = action.dueAt ? studentActionDueLabel(action) : null;
              const title = actionTitle(action, admission);
              // Читалка слышит и дату, и слова пилюли («Срок 12.09.2026, через 4 дня»): веб читает оба (`pt-sr-only` и пилюля).
              const status = action.dueAt ? homeDueStatus(action.dueAt, now, lang, home) : null;
              return (
                <Pressable
                  key={action.kind === "payment" ? `payment-${index}` : action.documentSlotId}
                  accessibilityRole="button"
                  accessibilityLabel={`${title}${due ? `. ${admission.dueTerm} ${due}${status ? `, ${status.label}` : ""}` : ""}`}
                  onPress={() => go(actionHref(action))}
                  testID={`case-next-${index}`}
                  style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: tokens.line, opacity: pressed ? 0.7 : 1 })}
                >
                  <IconTile icon={actionIcon(action)} size={40} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text variant="body" style={{ fontFamily: sansFont("semibold"), fontSize: 16, lineHeight: 21 }}>
                      {title}
                    </Text>
                    {/* Срок у следующих дел остаётся пилюлей: просрочка - предупреждение, его не прячут. */}
                    {due && action.dueAt ? (
                      <View style={{ flexDirection: "row" }}>
                        <DueStatus dueAt={action.dueAt} now={now} />
                      </View>
                    ) : null}
                  </View>
                  <ChevronRight size={20} strokeWidth={1.75} color={tokens.text2} />
                </Pressable>
              );
            })}
            {remaining > 0 ? <LinkButton label={format(home.caseMore, { count: String(remaining) })} onPress={() => go("/documents")} testID="case-more" /> : null}
          </View>
        ) : null}
      </SheetCard>
    </View>
  );
}

/**
 * approved: вместо «Что сделать сейчас» карточка «Ваша анкета» (веб: ссылка на /apply/status). Отметки с датами из своей
 * анкеты - что уже сделано (зелёная галочка), текущий шаг «Менеджер свяжется с вами» без срока (веб #1489).
 */
export function ApplicationCard({ application, now }: { application: HomeApplication | null; now: Date }) {
  const { lang, t } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const admission = t("admission");
  const steps = applicationSteps(application, now, lang, home);
  return (
    <SheetCard>
      <Text variant="caption" tone="text2" bold style={{ textTransform: "uppercase", letterSpacing: 0.8 }}>
        {home.applicationKicker}
      </Text>
      <Text variant="heading" accessibilityRole="header" style={{ fontFamily: sansFont("bold") }}>
        {admission.pendingApplicationHeading}
      </Text>
      <View testID="application-steps" accessibilityRole="list">
        {steps.map((step, index) => (
          <View key={step.text} testID={`application-step-${step.kind}`} style={{ minHeight: 36, flexDirection: "row", alignItems: "center", gap: 10 }}>
            {index > 0 ? <View style={{ position: "absolute", top: -7, left: 10, height: 14, borderLeftWidth: 1, borderLeftColor: tokens.line }} /> : null}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{ width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", borderWidth: step.kind === "current" ? 2 : 1.5, borderColor: step.kind === "done" ? tokens.ok : step.kind === "current" ? tokens.text : tokens.controlEdge }}
            >
              {step.kind === "done" ? <Check size={14} strokeWidth={2.5} color={tokens.ok} /> : null}
            </View>
            <Text variant="secondary" bold={step.kind === "current"} style={{ flex: 1 }}>
              {step.text}
            </Text>
            {step.date ? (
              <Text variant="caption" tone="text2" style={{ fontVariant: ["tabular-nums"] }}>
                {step.date}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      <Button label={admission.pendingApplicationLink} variant="ghost" onPress={() => go(APPLICATION_ROUTE)} testID="application-open" style={SHEET_GHOST_BUTTON} />
    </SheetCard>
  );
}

/** Задача команды EVO (OverviewView, веб): под шапкой «Главной», только когда она есть. */
export function EvoTaskCard({ action }: { action: StudentPortalEvoAction }) {
  const { tokens } = useTheme();
  const { t } = useLang();
  const admission = t("admission");
  const due = evoActionDueLabel(action);
  const tone = evoActionTone(action);
  return (
    <View style={{ gap: 12 }}>
      <SectionHead title={admission.evoHeading} />
      <SheetCard>
        <Text variant="body" bold testID="evo-title" style={{ fontSize: 17 }}>
          {action.title}
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <View style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: tokens.radiusChip, backgroundColor: tone === "warn" ? tokens.accentSoft : tokens.skeleton }}>
            <Text variant="caption" bold tone={tone === "warn" ? "error" : "text"}>
              {evoActionStatusLabel(action, admission)}
            </Text>
          </View>
          {due ? (
            <Text variant="secondary" tone="text2" style={{ fontVariant: ["tabular-nums"] }}>
              {admission.dueTerm} {due}
            </Text>
          ) : null}
        </View>
      </SheetCard>
    </View>
  );
}

// ---- Ближайший набор (общий текст для «Мой список» и дат) ----------------------------

type IntakeStrings = { intakeDatesPending: string; intakeDeadlineByDate: string; intakeStartFromDate: string };

/** Ближайший набор вуза словами («Подача до 1 мая 2027 г.»): тот же текст, что `intakeText` карточек каталога (веб). */
function intakeSentence(nearest: NonNullable<ReturnType<typeof nearestUniversityIntake>>, lang: "ru" | "ky", strings: IntakeStrings): string {
  if (nearest.kind === "deadline") return formatPortalString(strings.intakeDeadlineByDate, { date: universityDateLabel(nearest.value, lang) });
  return formatPortalString(strings.intakeStartFromDate, {
    date: nearest.kind === "start" ? universityDateLabel(nearest.value, lang) : universityMonthLabel(nearest.value, lang),
  });
}

/** Ближайший набор вуза; нет открытого набора - «Даты уточняются у источника» (таблица сравнения, веб FavoritesView). */
export function nearestIntakeText(item: PublishedUniversity, lang: "ru" | "ky", now: Date, strings: IntakeStrings): string {
  const nearest = nearestUniversityIntake(item.content, now);
  return nearest === null ? strings.intakeDatesPending : intakeSentence(nearest, lang, strings);
}

/**
 * Строка набора на карточке «Мои вузы» (веб HomeFavorites: `intake ? <span> : null`): нет открытого набора - строки нет
 * совсем, «даты уточняются» на карточке веб не пишет.
 */
export function nearestIntakeLine(item: PublishedUniversity, lang: "ru" | "ky", now: Date, strings: IntakeStrings): string | null {
  const nearest = nearestUniversityIntake(item.content, now);
  return nearest === null ? null : intakeSentence(nearest, lang, strings);
}

// ---- Ближайшие даты --------------------------------------------------------------

function weekday(day: string, lang: "ru" | "ky"): string {
  return new Intl.DateTimeFormat(lang === "ky" ? "ky" : "ru", { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/** Строка даты: плитка «число и месяц», название и под ним сколько осталось (веб HomeDates, 18.11.2026; на телефоне - под названием). */
function DateRow({ item, right, soon, separated }: { item: HomeDateItem; right: string | null; soon: boolean; separated: boolean }) {
  const { lang } = useLang();
  const { tokens } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${universityDateLabel(item.day, lang)}. ${item.title}${right ? `. ${right}` : ""}`}
      onPress={() => goStamped(item.href)}
      style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", gap: 12, alignItems: "center", paddingVertical: 10, borderTopWidth: separated ? StyleSheet.hairlineWidth : 0, borderTopColor: tokens.line, opacity: pressed ? 0.7 : 1 })}
      testID={`date-${item.day}`}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: tokens.bg, alignItems: "center", justifyContent: "center" }}
      >
        <Text variant="body" bold style={{ fontVariant: ["tabular-nums"], lineHeight: 18 }}>
          {Number(item.day.slice(8))}
        </Text>
        <Text variant="caption" tone="text2" bold style={{ lineHeight: 14 }}>
          {homeMonthShort(item.day, lang)}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="secondary" style={{ fontFamily: sansFont("medium") }}>
          {item.title}
        </Text>
        {right ? (
          <Text variant="caption" tone={soon ? "text" : "text2"} bold={soon} testID={`date-left-${item.day}`}>
            {right}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * «Ближайшие даты» (веб HomeDates): неделя от сегодня (сегодня - красным кругом, дни с пунктом - точкой) и до пяти
 * пунктов на 60 дней вперёд: сроки дел студента, сроки своих программ, дедлайн или старт избранных вузов и официальные
 * даты CSCA у выбравшего Китай. Если в окне дат нет, а позже есть, вместо «Дат пока нет» - «Дальше» и первая такая дата.
 */
export function DatesCard({ items, today }: { items: readonly HomeDateItem[]; today: string }) {
  const { lang, t } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const upcoming = upcomingHomeDates(items, today);
  const later = upcoming.length === 0 ? laterHomeDate(items, today) : null;
  const marked = new Set(items.map((item) => item.day));
  return (
    <View style={{ gap: 12 }}>
      <SectionHead title={home.datesHeading} count={upcoming.length} />
      <SheetCard>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: "row", gap: 4 }} testID="week-strip">
          {homeWeek(today).map((day) => {
            const isToday = day === today;
            return (
              <View key={day} style={{ flex: 1, alignItems: "center", gap: 6 }}>
                <Text variant="caption" tone="text2">
                  {weekday(day, lang)}
                </Text>
                <View
                  testID={isToday ? "week-today" : undefined}
                  style={{ width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: isToday ? tokens.accent : "transparent" }}
                >
                  <Text variant="secondary" bold style={{ color: isToday ? tokens.onAccent : tokens.text, fontVariant: ["tabular-nums"] }}>
                    {Number(day.slice(8))}
                  </Text>
                </View>
                <View testID={marked.has(day) ? `week-marked-${day}` : undefined} style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: marked.has(day) ? tokens.text : "transparent" }} />
              </View>
            );
          })}
        </View>
        {upcoming.length > 0 ? (
          <View accessibilityRole="list">
            {upcoming.map((item, index) => {
              const days = homeDaysUntil(item.day, today);
              return <DateRow key={`${item.day}-${item.href}-${item.title}`} item={item} right={homeDaysLabel(days, lang, home)} soon={days <= 1} separated={index > 0} />;
            })}
          </View>
        ) : later ? (
          <View style={{ gap: 2 }} testID="dates-later">
            <Text variant="caption" tone="text2" bold>
              {home.datesLater}
            </Text>
            <DateRow item={later} right={later.day.slice(0, 4) === today.slice(0, 4) ? null : later.day.slice(0, 4)} soon={false} separated={false} />
          </View>
        ) : (
          <EmptyBlock compact icon={CalendarDays} title={home.datesEmptyTitle} body={home.datesEmptyBody} />
        )}
      </SheetCard>
    </View>
  );
}

// ---- Что нового ------------------------------------------------------------------

const KIND_ICON: Record<PortalNotificationKind, LucideIcon> = {
  package: ClipboardCheck,
  document: FileText,
  message: MessagesSquare,
  payment: Wallet,
  other: Bell,
};

export function NewsCard({ news, load, now }: { news: HomeNewsView | null; load: Load | null; now: Date }) {
  const { lang, t } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const messages = t("messages");
  const admission = t("admission");
  return (
    <View style={{ gap: 12 }}>
      <SectionHead
        title={messages.updatesTitle}
        count={news?.unread ?? null}
        action={news && news.items.length > 0 ? <LinkButton label={home.newsAll} onPress={() => go("/messages/updates")} testID="news-all" /> : null}
      />
      <SheetCard>
        {load ? (
          <Skeletons load={load} label={messages.updatesTitle} />
        ) : !news || news.items.length === 0 ? (
          <EmptyBlock icon={MessagesSquare} title={admission.notificationsEmptyTitle} body={admission.notificationsEmptyBody} />
        ) : (
          <View accessibilityRole="list">
            {news.items.map((item, index) => {
              const text = portalNotificationText(item, admission);
              // Время словом: «сегодня, 14:00», «вчера», «3 дня назад» (веб HomeNews, 18.11.2026).
              const when = homeTimeLabel(item.createdAt, now, lang, home);
              const unread = item.readAt === null;
              const Icon = KIND_ICON[portalNotificationKind(item)];
              return (
                <Pressable
                  key={item.notificationId}
                  accessibilityRole="button"
                  accessibilityLabel={`${unread ? `${admission.statusNew}: ` : ""}${text.title}${when ? `. ${when}` : ""}`}
                  onPress={() => go(notificationRoute(item))}
                  testID={`news-${item.notificationId}`}
                  style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: tokens.line, opacity: pressed ? 0.7 : 1 })}
                >
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <IconTile icon={Icon} size={40} />
                    {unread ? (
                      <View
                        testID={`news-unread-${item.notificationId}`}
                        style={{ position: "absolute", top: -3, right: -3, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: tokens.surface, backgroundColor: tokens.accent }}
                      />
                    ) : null}
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="secondary" bold={unread} style={unread ? undefined : { fontFamily: sansFont("medium") }}>
                      {text.title}
                    </Text>
                    {when ? (
                      <Text variant="caption" tone="text2">
                        {when}
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </SheetCard>
    </View>
  );
}

// ---- CSCA (только Китай) -----------------------------------------------------------

/**
 * Короткая карточка CSCA: название, строка обзора, ближайшая сессия и «К подготовке». Срок регистрации здесь не
 * рисуется (веб, 19.11.2026): та же дата уже стоит строкой в «Ближайших датах», второй раз она ничего не сообщает.
 */
export function CscaCard({ view }: { view: CscaHomeCardView }) {
  return (
    <View style={{ gap: 12 }}>
      <SectionHead title={view.title} />
      <SheetCard>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <IconTile icon={GraduationCap} size={40} />
          <Text variant="secondary" style={{ flex: 1, fontFamily: sansFont("medium") }}>
            {view.summary}
          </Text>
        </View>
        {view.session ? (
          <View style={{ gap: 2 }} testID="csca-session">
            <Text variant="secondary" tone="text2">
              {view.session.line}
            </Text>
          </View>
        ) : null}
        <Button variant="ghost" label={view.action} onPress={() => openLink(view.href)} testID="csca-open" style={SHEET_GHOST_BUTTON} />
      </SheetCard>
    </View>
  );
}
