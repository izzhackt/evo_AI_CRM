// Документы: чек-лист студента, загрузка и скачивание, «Договор и чеки».
// Образец: src/app/(portal)/portal/documents/page.tsx и DocumentsView.tsx (веб). Новый вид (вариант B «Живой EVO»,
// 30.11.2026): крупный заголовок и колокольчик, сводка кольцом, документы группами «Нужно исправить», «На проверке»,
// «Не загружено», «Принято». Вход загрузки только в строке документа (#1361), пустой список ведёт к чату («Написать EVO»).
import { useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react-native";
import { useCallback, useState, type ReactElement } from "react";
import { View } from "react-native";

import { usePortalApi } from "@/api/PortalApi";
import { loadErrorKey, useCaseFiles, useDocuments, useRefetchOnFocus } from "@/api/queries";
import { CaseFilesCard } from "@/features/documents/CaseFilesCard";
import { groupCounts, groupDocuments, type ChecklistGroup } from "@/features/documents/checklist-groups";
import { DocumentRow } from "@/features/documents/DocumentRow";
import { Panel, SectionHead } from "@/features/documents/DocumentsParts";
import { DocumentsSummary } from "@/features/documents/DocumentsSummary";
import { useGuideCountry } from "@/features/documents/guide-country";
import { nativeDocumentsIo, type DocumentsIo } from "@/features/documents/io";
import { useHomeNow } from "@/features/home/useHomeNow";
import { go } from "@/features/portal/navigation";
import { useLang } from "@/i18n/LangProvider";
import { NotificationBell } from "@/shell/NotificationBell";
import { useTheme } from "@/theme/ThemeProvider";
import { Button } from "@/ui/Button";
import { CardSkeleton, EmptyBlock, InlineAlert } from "@/ui/CardParts";
import { Enter, EnterItem } from "@/ui/motion";
import { Screen } from "@/ui/Screen";
import { Text } from "@/ui/Text";

export function DocumentsScreen({ io = nativeDocumentsIo }: { io?: DocumentsIo }) {
  const { m, t } = useLang();
  const { tokens, scheme } = useTheme();
  const { userKey } = usePortalApi();
  const client = useQueryClient();
  useRefetchOnFocus();
  const strings = t("admission");
  const documents = useDocuments();
  const caseFiles = useCaseFiles();
  // Страна справки «Пример» для каждой строки: страна её дела, запасная - выбор студента (как на вебе, миграция 373).
  const guideCountryOf = useGuideCountry();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await client.refetchQueries({ queryKey: ["portal", userKey], type: "active" });
    } finally {
      setRefreshing(false);
    }
  }, [client, userKey]);

  const list = documents.data;
  // «Сейчас» по часам сервера для сроков в строках: пересчитывается в полночь по Бишкеку, в час ближайшего срока, при возврате в приложение
  // и на вкладку (`useHomeNow`), поэтому «Просрочено» появляется, когда срок прошёл, а не когда экран случайно перерисуют.
  const now = useHomeNow((list ?? []).map((document) => document.deadline));
  const groupTitle: Readonly<Record<ChecklistGroup, string>> = {
    fix: strings["docStatus.correction_required"],
    review: strings["docStatus.submitted"],
    missing: m("docs.groupMissing"),
    approved: strings.acceptedLabel,
  };
  // Заголовки групп и строки - соседи одного списка с ключами: документ, сменивший группу после загрузки, переезжает, а
  // не создаётся заново (его загрузка и сообщения не теряются). Первые строки входят по очереди (EnterItem).
  const checklist: ReactElement[] = [];
  let order = 0;
  for (const group of list ? groupDocuments(list) : []) {
    checklist.push(<SectionHead key={`group-${group.kind}`} title={groupTitle[group.kind]} count={group.items.length} warm={group.kind === "fix"} testID={`group-${group.kind}`} />);
    for (const document of group.items) {
      order += 1;
      checklist.push(
        <EnterItem key={document.documentSlotId} index={order}>
          <DocumentRow document={document} io={io} now={now} country={guideCountryOf(document.caseId)} />
        </EnterItem>,
      );
    }
  }

  return (
    <Screen topInset={false} tabBar onRefresh={() => void refresh()} refreshing={refreshing}>
      <View style={{ gap: 14 }} testID="documents-screen">
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 2 }}>
          <Text variant="display" accessibilityRole="header" maxFontSizeMultiplier={1.2} testID="title-documents" style={{ flexShrink: 1, fontSize: 34, lineHeight: 40, letterSpacing: -0.85 }}>
            {strings.documentsTitle}
          </Text>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: tokens.surface, alignItems: "center", justifyContent: "center", boxShadow: scheme === "light" ? tokens.shadowCard : undefined }}>
            <NotificationBell />
          </View>
        </View>

        {list === undefined ? (
          documents.status === "error" ? (
            <InlineAlert message={m(loadErrorKey(documents.error))} retryLabel={m("gate.retry")} onRetry={() => void documents.refetch()} testID="documents-error" />
          ) : (
            <Panel>
              <CardSkeleton label={`${strings.checklistHeading}. ${m("state.loading")}`} lines={4} />
            </Panel>
          )
        ) : list.length === 0 ? (
          <Panel>
            <EmptyBlock
              icon={FileText}
              title={strings.documentsEmptyTitle}
              body={strings.documentsEmptyBody}
              action={<Button variant="ghost" label={m("docs.emptyAction")} onPress={() => go("/messages/chat")} testID="documents-empty-action" />}
            />
          </Panel>
        ) : (
          <>
            <Enter index={0}>
              <DocumentsSummary counts={groupCounts(list)} total={list.length} />
            </Enter>
            <View style={{ gap: 10 }} testID="checklist">
              {checklist}
            </View>
          </>
        )}

        {caseFiles.data ? <CaseFilesCard files={caseFiles.data} io={io} /> : null}
      </View>
    </Screen>
  );
}
