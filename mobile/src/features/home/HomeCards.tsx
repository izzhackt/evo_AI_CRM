// Карточки «Главной» (HomeCase, HomeDates, CscaHomeCard, карточка анкеты approved и задача EVO из
// OverviewView; веб #1412, #1355, #1489). Каждая карточка получает уже прочитанные данные и своё состояние: сбой
// одного источника не трогает остальные. Новый вид (вариант B «Живой EVO», 30.11.2026): заголовок раздела с числом над
// карточкой листа (sheet.tsx), у главного дела - плитка 52, сумма крупно, срок «до …» и одна красная кнопка. Тексты те же,
// что у веба, кроме главного дела (слово дела над названием): сверку держит src/domain/__tests__/home-web-parity.test.tsx.
import { CalendarDays, Check, ChevronRight, ClipboardCheck, FileText, GraduationCap, MessageCircle, Wallet, type LucideIcon } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { todayForTimeline } from "@web/lib/portal/country-timeline";
import type { CscaHomeCardView } from "@web/lib/portal/csca-home-card";
import { homeDaysLabel, homeDaysUntil, homeDueDate, homeMonthShort, homeWeek, laterHomeDate, upcomingHomeDates, type HomeDateItem } from "@web/lib/portal/home-dates";
import type { PortalStrings } from "@web/lib/portal/i18n";
import { universityDateLabel } from "@web/lib/portal/universities";

import { applicationSteps, caseRows, homeDueStatus, type HomeApplication } from "@/domain/home-model";
import type { StudentPortalAction, StudentPortalEvoAction, StudentPortalOverview } from "@/domain/portal-source";
import {
  actionHref,
  actionTitle,
  evoActionDueLabel,
  evoActionStatusLabel,
  evoActionTone,
  formatPortalMoney,
  studentActionDueLabel,
} from "@/domain/presentation";
import { IconTile, SHEET_GHOST_BUTTON, SHEET_PRIMARY_BUTTON, SectionHead, SheetCard } from "@/features/home/sheet";
import { ProgressLine } from "@/features/hub/parts";
import { openNextStep } from "@/features/learning/csca/routes";
import { APPLICATION_ROUTE, go, goStamped, openLink } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { useEnterSection } from "@/shell/open-section";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { CardSkeleton, EmptyBlock, InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { Money } from "@/ui/Money";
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
  return action.kind === "payment" ? Wallet : action.kind === "task" ? ClipboardCheck : FileText;
}

/** Что за дело одним словом над названием: «Оплата», «Задача», «Загрузите документ», «Нужно исправить» (слова `actionTitle`). */
function actionVerb(action: StudentPortalAction, admission: PortalStrings<"admission">): string {
  return action.kind === "payment" ? admission.actionPayment : action.kind === "task" ? admission.actionTask : action.kind === "upload_document" ? admission.actionUpload : admission.actionReplace;
}

/** Срок дела словом без рамки: «через 5 дней», «завтра», красным «просрочено на 3 дня» (HomeCase DueStatus, веб; 23.12.2026). */
function DueStatus({ dueAt, now, testID }: { dueAt: string; now: Date; testID?: string }) {
  const { lang, t } = useLang();
  const { tokens } = useTheme();
  const status = homeDueStatus(dueAt, now, lang, t("home"));
  const color = status.tone === "danger" ? tokens.error : status.tone === "warn" ? tokens.warn : tokens.text2;
  return (
    <Text variant="caption" testID={testID} style={{ fontFamily: sansFont("semibold"), color }}>
      {status.label}
    </Text>
  );
}

/** Сумма и срок главного дела одной строкой (макет): «600 $», значок календаря и «до 20.01.2027», пилюля «через 51 день». */
function PrimaryTerms({ action, now }: { action: StudentPortalAction; now: Date }) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const admission = t("admission");
  const due = action.dueAt ? homeDueDate(action.dueAt, todayForTimeline(now), lang) : null;
  if (!due && action.kind !== "payment") return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 8 }}>
      {action.kind === "payment" ? (
        <Money testID="case-primary-amount" weight="bold" size={AMOUNT_SIZE} maxFontSizeMultiplier={1.4}>
          {formatPortalMoney(action.amountMinor, action.currency)}
        </Money>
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

/** Сумма главного дела (макет: 26 pt жирным; моноширинным, как все суммы: `ui/Money.tsx`). */
const AMOUNT_SIZE = 26;

export function CaseCard({ overview, load, now }: { overview: StudentPortalOverview | null; load: Load | null; now: Date }) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const home = t("home");
  const admission = t("admission");
  const { primary, next, rest } = caseRows(overview);
  // «Ещё N» раскрывает остальные дела в карточке, «Свернуть» прячет обратно (веб HomeCaseRows).
  const [more, setMore] = useState(false);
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
              label={primary.kind === "payment" ? admission.openPayment : primary.kind === "task" ? admission.openTask : admission.openDocument}
              // Сообщение команде задачу не выполняет: кнопка контурная, красная остаётся документу и оплате.
              variant={primary.kind === "task" ? "ghost" : "primary"}
              icon={primary.kind === "task" ? MessageCircle : undefined}
              onPress={() => go(actionHref(primary))}
              testID="case-open"
              style={SHEET_PRIMARY_BUTTON}
            />
          </View>
        ) : (
          <EmptyBlock icon={ClipboardCheck} title={overview ? admission.calmDone : admission.calmNoPlan} />
        )}
        {!failed && next.length > 0 ? (
          <View testID="case-rest" style={{ marginHorizontal: -16, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.line }}>
            {(more ? [...next, ...rest] : next).map((action, index) => {
              const due = action.dueAt ? studentActionDueLabel(action) : null;
              const title = actionTitle(action, admission);
              // Читалка слышит и дату, и слова пилюли («Срок 12.09.2026, через 4 дня»): веб читает оба (`pt-sr-only` и пилюля).
              const status = action.dueAt ? homeDueStatus(action.dueAt, now, lang, home) : null;
              return (
                <Pressable
                  key={action.kind === "payment" ? `payment-${index}` : action.kind === "task" ? `task-${action.taskId}` : action.documentSlotId}
                  accessibilityRole="button"
                  accessibilityLabel={`${title}${due ? `. ${admission.dueTerm} ${due}${status ? `, ${status.label}` : ""}` : ""}`}
                  onPress={() => go(actionHref(action))}
                  testID={`case-next-${index}`}
                  style={({ pressed }) => ({ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderTopColor: tokens.line, opacity: pressed ? 0.7 : 1 })}
                >
                  <IconTile icon={actionIcon(action)} size={40} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="caption" tone="text2">
                      {actionVerb(action, admission)}
                    </Text>
                    <Text variant="body" style={{ fontFamily: sansFont("semibold"), fontSize: 16, lineHeight: 21 }}>
                      {action.label}
                    </Text>
                    {/* Срок виден и у следующих дел: просрочка - предупреждение, его не прячут. */}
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
            {rest.length > 0 ? <LinkButton label={more ? home.caseLess : format(home.caseMore, { count: String(rest.length) })} expanded={more} onPress={() => setMore((value) => !value)} testID="case-more" /> : null}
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

// ---- CSCA (только Китай) -----------------------------------------------------------

/**
 * Карточка CSCA (веб: CscaHomeCard): что дальше, сколько тем пройдено, ближайшая сессия и одна кнопка прямо на этот шаг;
 * `primary` - красная кнопка там, где на «Главной» нет своей (до договора). Срок регистрации здесь не рисуется (веб,
 * 19.11.2026): та же дата уже стоит строкой в «Ближайших датах»; описание экзамена - в разделе «Об экзамене».
 */
export function CscaCard({ view, primary }: { view: CscaHomeCardView; primary: boolean }) {
  // Шаг занятий открывается с начала стека CSCA: прежний урок не остаётся под новым, «назад» ведёт на главную CSCA.
  const enterSection = useEnterSection();
  const open = () => {
    const target = view.target;
    if (!target) {
      openLink(view.href);
      return;
    }
    enterSection("csca", () => openNextStep(target));
  };
  return (
    <View style={{ gap: 12 }}>
      <SectionHead title={view.title} />
      <SheetCard>
        <View style={{ gap: 6 }}>
          <Text variant="body" style={{ fontFamily: sansFont("semibold") }} testID="csca-next">
            {view.next}
          </Text>
          {view.progress ? (
            <>
              <Text variant="secondary" tone="text2" testID="csca-progress">
                {view.progress.label}
              </Text>
              <ProgressLine done={view.progress.done} total={view.progress.total} label={view.progress.label} testID="csca-bar" />
            </>
          ) : null}
        </View>
        {view.session ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }} testID="csca-session">
            <IconTile icon={GraduationCap} size={40} />
            <Text variant="secondary" style={{ flex: 1, fontFamily: sansFont("medium") }}>
              {view.session.line}
            </Text>
          </View>
        ) : null}
        <Button
          variant={primary ? "primary" : "ghost"}
          label={view.action}
          accessibilityLabel={`${view.action}: ${view.next}`}
          onPress={open}
          testID="csca-open"
          style={primary ? SHEET_PRIMARY_BUTTON : SHEET_GHOST_BUTTON}
        />
      </SheetCard>
    </View>
  );
}
