// Курсы китайского с записью. Тексты и правила общие с вебом (`@web/lib/portal/chinese-course`, словарь «chinese»).
import { ChevronDown, ChevronUp } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { chineseCourseLevelLabel, type ChineseCourse, type ChineseCourseList } from "@web/lib/portal/chinese-course";

import { useChineseCourseWrite } from "@/features/chinese/course-queries";
import { PrimaryButton, StatusChip } from "@/features/hub/controls";
import { HubCard, font } from "@/features/hub/parts";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { InlineAlert, MIN_TARGET } from "@/ui/CardParts";
import { Text } from "@/ui/Text";

type Notice = Readonly<{ courseId: string; reason: "unavailable" | "closed" }> | null;

function Program({ steps }: { steps: readonly string[] }) {
  const { t } = useLang();
  const { tokens } = useTheme();
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronUp : ChevronDown;
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        style={{ minHeight: MIN_TARGET, flexDirection: "row", alignItems: "center", gap: 6 }}
        testID="chinese-program-toggle"
      >
        <Text variant="secondary" bold>{`${t("chinese").program}: ${steps.length}`}</Text>
        <Icon size={18} strokeWidth={1.75} color={tokens.text2} />
      </Pressable>
      {open
        ? steps.map((step, index) => (
            <Text key={`${index}-${step}`} variant="body">{`${index + 1}. ${step}`}</Text>
          ))
        : null}
    </View>
  );
}

function NoticeAlert({ reason }: { reason: "unavailable" | "closed" }) {
  const { t } = useLang();
  const c = t("chinese");
  return <InlineAlert message={reason === "closed" ? c.courseClosedNotice : c.errorUnavailable} testID="chinese-course-error" />;
}

function CourseCard({ course, busy, notice, onToggle }: { course: ChineseCourse; busy: boolean; notice: "unavailable" | "closed" | null; onToggle: () => void }) {
  const { t } = useLang();
  const c = t("chinese");
  return (
    <HubCard style={{ padding: 16, gap: 10 }} testID="chinese-course">
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <StatusChip label={chineseCourseLevelLabel(course.level)} tone="neutral" />
        {course.seats ? <StatusChip label={`${c.seats} ${course.seats}`} tone="neutral" /> : null}
        {course.open ? null : <StatusChip label={c.courseClosed} tone="neutral" />}
      </View>
      <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>
        {course.title}
      </Text>
      {course.forWhom ? <Text variant="secondary" tone="text2" style={font.sub}>{course.forWhom}</Text> : null}
      <Text variant="secondary" tone="text2" style={font.sub}>{course.schedule ?? c.scheduleLater}</Text>
      {course.program.length > 0 ? <Program steps={course.program} /> : null}
      {notice ? <NoticeAlert reason={notice} /> : null}
      {course.signedUp ? (
        <>
          <StatusChip label={c.courseSigned} tone="ok" testID="chinese-course-signed" />
          <Pressable
            accessibilityRole="button"
            onPress={onToggle}
            disabled={busy}
            testID="chinese-course-cancel"
            style={{ minHeight: MIN_TARGET, justifyContent: "center", alignSelf: "flex-start" }}
          >
            <Text variant="secondary" tone="accent" bold>{busy ? c.cancelling : c.cancel}</Text>
          </Pressable>
        </>
      ) : (
        <PrimaryButton label={busy ? c.signingUp : c.signUp} onPress={onToggle} testID="chinese-course-sign-up" />
      )}
    </HubCard>
  );
}

export function CourseList({ list }: { list: ChineseCourseList }) {
  const { t } = useLang();
  const c = t("chinese");
  const write = useChineseCourseWrite();
  const [notice, setNotice] = useState<Notice>(null);
  const toggle = (course: ChineseCourse) => {
    if (write.isPending) return;
    write.mutate({ kind: course.signedUp ? "cancel" : "sign_up", courseId: course.id }, {
      onSuccess: () => setNotice(null),
      // Набор закрыли (409): список перечитывает запрос, экран говорит, почему курс пропал.
      onError: (error) => setNotice({ courseId: course.id, reason: (error as { kind?: string }).kind === "conflict" ? "closed" : "unavailable" }),
    });
  };
  // Сообщение стоит на своей карточке. Курс мог пропасть из списка из-за закрытого набора: тогда оно остаётся сверху.
  const orphan = notice !== null && !list.courses.some((course) => course.id === notice.courseId) ? notice.reason : null;
  if (list.courses.length === 0 && !notice) return null;
  return (
    <View style={{ gap: 12 }} testID="chinese-courses">
      {list.courses.length > 0 ? <Text variant="heading" accessibilityRole="header" style={font.cardTitle}>{c.coursesHeading}</Text> : null}
      {orphan ? <NoticeAlert reason={orphan} /> : null}
      {list.courses.map((course) => (
        <CourseCard
          key={course.id}
          course={course}
          busy={write.isPending && write.variables?.courseId === course.id}
          notice={notice?.courseId === course.id ? notice.reason : null}
          onToggle={() => toggle(course)}
        />
      ))}
    </View>
  );
}
