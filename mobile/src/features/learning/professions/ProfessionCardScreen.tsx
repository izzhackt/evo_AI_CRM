// Карточка профессии: фото, что это за работа, предметы и навыки, «Где учиться в EVO» (программы каталога с ценой,
// набором и избранным), «Подробнее о работе» свёрнуто, источник O*NET (CC BY 4.0). Веб: professions/[cardId]/page.tsx.
// Новый вид (вид «Живой EVO», 01.12.2026): шапка со стрелкой - стек раздела; ниже фото со скруглением 20, белая карточка «о работе»
// (метки интересов, итог одной фразой, день из жизни), списки под заголовками секций в своих карточках и раскрывающаяся строка
// «Подробнее о работе» с шевроном.
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey } from "@/api/queries";
import { CARD_RADIUS, HubCard, SectionHeading, font } from "@/features/hub/parts";
import { readProfessionCard } from "@/features/learning/professions/api";
import { ProfessionPhoto, professionPhotoSource } from "@/features/learning/professions/ProfessionPhoto";
import { ProfessionPrograms } from "@/features/learning/professions/ProfessionPrograms";
import { BulletList, ScaleTags } from "@/features/learning/professions/ProfessionsParts";
import { StackPage, SubHeader, useBack } from "@/features/learning/ui";
import { useLang } from "@/i18n/LangProvider";
import { useTheme } from "@/theme/ThemeProvider";
import { CardSkeleton, InlineAlert, LinkButton } from "@/ui/CardParts";
import { Turn } from "@/ui/motion";
import { Text } from "@/ui/Text";

/** Часть раскрытого «Подробнее»: подзаголовок строки списка (16 полужирным) и содержимое. */
function MoreBlock({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="body" style={font.rowTitle}>
        {heading}
      </Text>
      {children}
    </View>
  );
}

export function ProfessionCardScreen({ cardId }: { cardId: string }) {
  const { lang, m, t } = useLang();
  const { tokens, scheme } = useTheme();
  const { transport, userKey } = usePortalApi();
  const back = useBack("/professions");
  const p = t("professions");
  const [moreOpen, setMoreOpen] = useState(false);
  const card = useQuery({ queryKey: ["portal", userKey, "profession-card", cardId], queryFn: () => readProfessionCard(transport, cardId), staleTime: 0 });
  const body = card.data?.body;
  const ky = lang === "ky";
  const summary = body ? (ky ? body.summary_ky : body.summary_ru) : null;
  const subjects = body ? (ky ? body.school_subjects_ky : body.school_subjects_ru) : null;
  const panels = body
    ? [
        ...(subjects ? [{ heading: p.subjectsHeading, items: subjects }] : []),
        { heading: p.skillsHeading, items: ky ? body.skills_ky : body.skills_ru },
      ]
    : [];
  const more = body
    ? [
        { heading: p.interestingHeading, items: ky ? body.interesting_ky : body.interesting_ru },
        { heading: p.hardHeading, items: ky ? body.hard_ky : body.hard_ru },
        { heading: p.studyHeading, items: ky ? body.study_directions_ky : body.study_directions_ru },
      ]
    : [];
  // Фото и его подложка с тенью - только когда снимок есть: пустой блок с тенью рисовал бы на странице тонкую полосу.
  const photoKey = card.data && professionPhotoSource(card.data.cardKey) !== null ? card.data.cardKey : null;
  return (
    <StackPage header={<SubHeader title={body ? (ky ? body.title_ky : body.title_ru) : p.cardTitle} onBack={back} backLabel={p.backToGrid} testID="profession-title" />} testID="profession-screen">
      {!body ? (
        card.status === "error" ? (
          <InlineAlert message={m(loadErrorKey(card.error))} retryLabel={m("gate.retry")} onRetry={() => void card.refetch()} testID="profession-error" />
        ) : (
          <HubCard style={{ padding: 16 }}>
            <CardSkeleton label={m("state.loading")} lines={5} />
          </HubCard>
        )
      ) : (
        <>
          {/* Снимок профессии над текстом, как в шапке страницы веба (`pt-prof-detail-photo`); нет файла - ничего не рисуется. */}
          {photoKey ? (
            <View style={{ borderRadius: CARD_RADIUS, boxShadow: scheme === "dark" ? undefined : tokens.shadowCard }}>
              <ProfessionPhoto cardKey={photoKey} radius={CARD_RADIUS} eager testID="profession-photo" />
            </View>
          ) : null}
          <HubCard testID="profession-about" style={{ padding: 16, gap: 12 }}>
            <ScaleTags labels={body.orvis_scales.map((sc) => p[`scale.${sc}`])} />
            {summary ? (
              <Text variant="body" bold testID="profession-summary">
                {summary}
              </Text>
            ) : null}
            <Text variant="body">{ky ? body.day_in_work_ky : body.day_in_work_ru}</Text>
          </HubCard>
          {panels.map((panel) =>
            panel.items.length > 0 ? (
              <View key={panel.heading} style={{ gap: 10 }}>
                <SectionHeading title={panel.heading} />
                <HubCard style={{ padding: 16 }}>
                  <BulletList items={panel.items} />
                </HubCard>
              </View>
            ) : null,
          )}
          <View style={{ gap: 10 }}>
            <View testID="study-in-evo">
              <SectionHeading title={p.studyInEvoHeading} />
            </View>
            <ProfessionPrograms refs={body.linked_program_refs} directions={ky ? body.study_directions_ky : body.study_directions_ru} />
          </View>
          <HubCard style={{ overflow: "hidden" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: moreOpen }}
              onPress={() => setMoreOpen((v) => !v)}
              testID="profession-more-toggle"
              style={({ pressed }) => ({ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: pressed ? tokens.bg : undefined })}
            >
              <Text variant="body" style={[font.rowTitle, { flex: 1 }]}>
                {p.moreHeading}
              </Text>
              <Turn turned={moreOpen}>
                <ChevronDown size={20} strokeWidth={2} color={tokens.text2} />
              </Turn>
            </Pressable>
            {moreOpen ? (
              <View style={{ gap: 16, paddingHorizontal: 16, paddingBottom: 16 }} testID="profession-more">
                <MoreBlock heading={p.environmentHeading}>
                  <Text variant="body">{ky ? body.environment_ky : body.environment_ru}</Text>
                </MoreBlock>
                {more.map((l) =>
                  l.items.length > 0 ? (
                    <MoreBlock key={l.heading} heading={l.heading}>
                      <BulletList items={l.items} />
                    </MoreBlock>
                  ) : null,
                )}
                <MoreBlock heading={p.trialHeading}>
                  <Text variant="body">{ky ? body.trial_task_ky : body.trial_task_ru}</Text>
                </MoreBlock>
              </View>
            ) : null}
          </HubCard>
          {/* Условие лицензии CC BY 4.0: подпись источника и ссылки остаются (не пояснение, а требование лицензии). */}
          <View style={{ paddingHorizontal: 4 }}>
            <Text variant="caption" tone="text2">
              {p.attribution}
            </Text>
            {body.sources.map((source, i) => (
              <LinkButton key={source} label={body.sources.length > 1 ? `${p.sourcesHeading} ${i + 1}` : p.sourcesHeading} onPress={() => void Linking.openURL(source).catch(() => undefined)} />
            ))}
            <LinkButton label={p.attributionLink} onPress={() => void Linking.openURL("https://creativecommons.org/licenses/by/4.0/").catch(() => undefined)} />
          </View>
        </>
      )}
    </StackPage>
  );
}
