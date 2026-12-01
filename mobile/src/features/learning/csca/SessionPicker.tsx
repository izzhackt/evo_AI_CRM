// Календарь сессий CSCA во вкладке «Об экзамене» (веб: components/portal/csca/SessionPicker.tsx; контракт §3, §11):
// даты экзамена как факт со ссылкой на csca.cn; окно регистрации только там, где его опубликовал csca.cn; «Готовлюсь к этой»
// хранит сервер. Три сессии на виду (и выбранная, если она дальше), остальные под «Ещё сессии: N». Свой выбор показывает дни
// до экзамена; три этапа плана (основа, слабые места, пробные тесты) считает клиент от `examFrom`: это ориентир EVO, а не
// обещание. Приложение ничего не напоминает.
// Новый вид (01.12.2026, как «Учёба»): заголовок секции со счётчиком над карточкой, сессии строками через волосяную линию,
// у выбранной чип «Моя сессия» и блок «до экзамена», у остальных серая кнопка «Готовлюсь к этой».
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react-native";
import { Fragment, useState } from "react";
import { Linking, Pressable, View } from "react-native";

import { sessionLabels, type SessionLabels } from "@web/components/portal/csca/session-labels";
import { daysBetween, type CscaHome, type CscaSession } from "@web/lib/portal/csca";

import { usePortalApi } from "@/api/PortalApi";
import { StatusChip } from "@/features/hub/controls";
import { HubCard, SectionHeading, font } from "@/features/hub/parts";
import { setTargetSession } from "@/features/learning/csca/api";
import { CARD_PAD, Divider, INNER_RADIUS, PillButton } from "@/features/learning/csca/parts";
import { useLang } from "@/i18n/LangProvider";
import { sansFont } from "@/theme/fonts";
import { useTheme } from "@/theme/ThemeProvider";
import { InlineAlert, LinkButton, MIN_TARGET } from "@/ui/CardParts";
import { Turn } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** Сколько сессий видно сразу (веб `VISIBLE`). */
export const VISIBLE_SESSIONS = 3;

/** Этап плана по дням до экзамена: основа > 28, слабые места ≤ 28, полные пробные ≤ 7 (ориентир EVO). */
export function planStage(daysLeft: number): "foundation" | "intensify" | "sprint" {
  return daysLeft <= 7 ? "sprint" : daysLeft <= 28 ? "intensify" : "foundation";
}

/** Сколько строк открыто: три, а если выбранная дальше, то по неё включительно (веб `visibleCount`). */
export function visibleSessionCount(ordered: readonly Pick<CscaSession, "sessionKey">[], target: string | null): number {
  const targetIndex = ordered.findIndex((session) => session.sessionKey === target);
  return Math.max(VISIBLE_SESSIONS, targetIndex + 1);
}

/** Дата проверки в начале блока: самая поздняя из `verifiedOn` (веб `page.tsx`). Подпись с ней на экране не рисуется (01.12.2026). */
export function latestVerifiedOn(home: Pick<CscaHome, "sessions" | "today">): string {
  return home.sessions.map((session) => session.verifiedOn).sort().at(-1) ?? home.today;
}

function SessionRow({
  session,
  label,
  chosen,
  daysLeft,
  busyKey,
  onChoose,
}: {
  session: CscaSession;
  label: SessionLabels[string] | undefined;
  chosen: boolean;
  daysLeft: number;
  busyKey: string | null;
  onChoose: (key: string | null, rowKey: string) => void;
}) {
  const { m, t, format } = useLang();
  const { tokens } = useTheme();
  const c = t("csca");
  const dates = label?.dates ?? session.examFrom;
  const busy = busyKey === session.sessionKey;
  const stage = planStage(daysLeft);
  return (
    <View style={{ gap: 8, paddingHorizontal: CARD_PAD, paddingVertical: 14 }} testID={`session-${session.sessionKey}`}>
      <View style={{ gap: 2 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 }}>
          <Text variant="body" style={[font.rowTitle, { flexShrink: 1 }]}>
            {dates}
          </Text>
          {chosen ? <StatusChip tone="neutral" label={c.sessionTarget} /> : null}
        </View>
        {/* «Окно регистрации ещё не опубликовано» у всех дат сразу ничего не сообщает (Айвар 01.12.2026): строка - только когда есть
            даты регистрации или срок до закрытия. */}
        {label?.registration && (label.registration !== c.sessionRegistrationPending || label.closesIn) ? (
          <Text variant="secondary" tone="text2" style={font.sub}>
            {label.registration}
            {label.closesIn ? (
              <>
                {" · "}
                <Text variant="secondary" style={[font.sub, { fontFamily: sansFont("semibold") }]}>
                  {label.closesIn}
                </Text>
              </>
            ) : null}
          </Text>
        ) : null}
      </View>
      {label?.registerUrl ? <LinkButton label={c.sessionRegister} onPress={() => void Linking.openURL(label.registerUrl as string).catch(() => undefined)} /> : null}
      {chosen && daysLeft >= 0 ? (
        <View style={{ gap: 2, padding: 12, borderRadius: INNER_RADIUS, backgroundColor: tokens.bg }} testID="sessions-plan">
          <Text variant="body" style={[font.rowTitle, { fontSize: 15.5 }]}>
            {format(c.sessionDaysLeft, { count: String(daysLeft) })}
          </Text>
          {/* «Ориентир EVO, не требование экзамена» - оговорка о честности, остаётся. */}
          <Text variant="secondary" tone="text2" style={font.sub}>
            {m(stage === "foundation" ? "learn.stageFoundation" : stage === "intensify" ? "learn.stageIntensify" : "learn.stageSprint")}. {m("learn.stageNote")}
          </Text>
        </View>
      ) : null}
      {chosen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busyKey !== null, busy }}
          disabled={busyKey !== null}
          onPress={() => onChoose(null, session.sessionKey)}
          testID="session-clear"
          style={{ alignSelf: "flex-start", minHeight: MIN_TARGET, justifyContent: "center", paddingRight: 8 }}
        >
          <Text variant="secondary" tone={busyKey !== null ? "text2" : "text"} style={{ fontFamily: sansFont("semibold"), textDecorationLine: "underline" }}>
            {busy ? c.sessionSaving : c.sessionClear}
          </Text>
        </Pressable>
      ) : (
        <PillButton
          label={busy ? c.sessionSaving : c.sessionChoose}
          accessibilityLabel={`${c.sessionChoose}: ${dates}`}
          disabled={busyKey !== null}
          busy={busy}
          onPress={() => onChoose(session.sessionKey, session.sessionKey)}
          testID={`session-choose-${session.sessionKey}`}
        />
      )}
    </View>
  );
}

export function SessionPicker({ home, testID, onLayoutY }: { home: CscaHome; testID?: string; onLayoutY?: (y: number) => void }) {
  const { lang, t, format } = useLang();
  const { tokens } = useTheme();
  const { transport, userKey } = usePortalApi();
  const client = useQueryClient();
  const c = t("csca");
  // Свой выбор, пока сервер не подтвердил его перечитанной главной; новое значение с сервера его заменяет.
  const [override, setOverride] = useState<{ key: string | null } | null>(null);
  const [seenTarget, setSeenTarget] = useState(home.targetSessionKey);
  if (seenTarget !== home.targetSessionKey) {
    setSeenTarget(home.targetSessionKey);
    setOverride(null);
  }
  const target = override ? override.key : home.targetSessionKey;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState(false);
  const ordered = [...home.sessions].sort((a, b) => a.examFrom.localeCompare(b.examFrom));
  if (ordered.length === 0) return null;
  const labels = sessionLabels(ordered, lang, c, { serverNow: home.serverNow, today: home.today });
  const visible = visibleSessionCount(ordered, target);

  async function choose(key: string | null, rowKey: string) {
    setBusyKey(rowKey);
    setFailed(false);
    try {
      const receipt = await setTargetSession(transport, key);
      setOverride({ key: receipt.targetSessionKey });
      void client.invalidateQueries({ queryKey: ["portal", userKey, "csca-home"] });
    } catch {
      setFailed(true);
    } finally {
      setBusyKey(null);
    }
  }

  const row = (session: CscaSession, first: boolean) => (
    <Fragment key={session.sessionKey}>
      {first ? null : <Divider />}
      <SessionRow
        session={session}
        label={labels[session.sessionKey]}
        chosen={session.sessionKey === target}
        daysLeft={daysBetween(home.today, session.examFrom)}
        busyKey={busyKey}
        onChoose={(key, rowKey) => void choose(key, rowKey)}
      />
    </Fragment>
  );
  const rest = ordered.slice(visible);
  // Корень блока сообщает своё место экрану (прокрутка к сессиям): он прямой ребёнок списка вкладки, обёрток над ним нет.
  return (
    <View testID={testID} onLayout={onLayoutY ? (event) => onLayoutY(event.nativeEvent.layout.y) : undefined} style={{ gap: 10 }}>
      <SectionHeading title={c.sessionsHeading} count={ordered.length} />
      <HubCard style={{ overflow: "hidden" }}>
        {ordered.slice(0, visible).map((session, index) => row(session, index === 0))}
        {rest.length > 0 ? (
          <>
            <Divider />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: more }}
              onPress={() => setMore((value) => !value)}
              testID="sessions-more"
              style={({ pressed }) => ({ minHeight: MIN_TARGET + 8, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: CARD_PAD, backgroundColor: pressed ? tokens.bg : undefined })}
            >
              <Text variant="secondary" style={{ flex: 1, fontFamily: sansFont("semibold") }}>
                {format(c.sessionsMore, { count: String(rest.length) })}
              </Text>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Turn turned={more}>
                  <ChevronDown size={18} strokeWidth={2} color={tokens.text2} />
                </Turn>
              </View>
            </Pressable>
            {more ? rest.map((session) => row(session, false)) : null}
          </>
        ) : null}
        {failed ? (
          <View style={{ paddingHorizontal: CARD_PAD, paddingBottom: 12 }}>
            <InlineAlert message={c.errorUnavailable} testID="sessions-error" />
          </View>
        ) : null}
        <Divider />
        <View style={{ paddingHorizontal: CARD_PAD }}>
          <LinkButton label={c.sessionSource} onPress={() => void Linking.openURL(ordered[0].sourceUrl).catch(() => undefined)} testID="sessions-source" />
        </View>
      </HubCard>
    </View>
  );
}
