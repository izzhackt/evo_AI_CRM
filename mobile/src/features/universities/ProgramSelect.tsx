// Действие «Добавить в мои программы» в окне программы (веб: SelectionAction.tsx). Студент выбирает «вуз + программа»: наборов
// каталога у выбора нет (решение владельца 04.12.2026). Какие программы уже добавлены, говорит список `student_catalog_preparations_v2`
// (`usePreparations`), а не поле `preparations` карточки вуза: оно хранит только прежние строки с набором. Тексты - из словаря веба
// (`preparations`), порядок действий - `useAddProgram` и `add-program.ts`.
import { useEffect } from "react";
import { View } from "react-native";

import { isPlatformApplicationCountryCode } from "@web/lib/platform-application-contract";
import type { UniversityProgram } from "@web/lib/platform-university-catalog";
import type { StudentUniversityDetail } from "@web/lib/portal/university-index";

import { usePortalApi } from "@/api/PortalApi";
import { usePreparations } from "@/api/queries";
import { useLang } from "@/i18n/LangProvider";
import { announce } from "@/ui/a11y";
import { Button } from "@/ui/Button";
import { Text } from "@/ui/Text";

import { selectionMessage } from "./add-program";
import { useAddProgram } from "./hooks";
import { ACTION_BUTTON } from "./look";

export function ProgramSelect({
  program,
  detail,
  onOpenApplication,
  onRefresh,
}: {
  program: UniversityProgram;
  detail: StudentUniversityDetail;
  /**
   * Открыть страницу программы: после добавления и по кнопке «Открыть». Экран сначала закрывает окно программы и только потом
   * переходит (иначе страница откроется ПОД ещё показанным нативным окном).
   */
  onOpenApplication: (applicationId: string) => void;
  /** Перечитать карточку вуза («Обновить страницу»). */
  onRefresh: () => void;
}) {
  const { t } = useLang();
  const prep = t("preparations");
  const { canSelectPrograms } = usePortalApi();
  const list = usePreparations();
  // Список программ дела; не прочитался - честно «не знаем» (`bindings === null`), пока читается - кнопки нет.
  const bindings = list.data ?? null;
  const existing = bindings?.find((item) => item.institutionId === detail.university.id && item.programId === program.id) ?? null;
  const blocked = !isPlatformApplicationCountryCode(detail.university.content.country) ? "unsupportedCountry" : null;
  const add = useAddProgram(program.id ? { institutionId: detail.university.id, programId: program.id, publicationVersion: detail.university.version } : null, onOpenApplication);
  const busy = add.state.phase === "busy";
  const message = add.state.phase === "uncertain" || add.state.phase === "refused" ? selectionMessage(add.state.reason, prep) : null;
  // Ошибку слышит и читалка iPhone (роль «alert» там ничего не произносит).
  useEffect(() => {
    if (message !== null) announce(message);
  }, [message]);

  const openedId = existing?.applicationId ?? (add.state.phase === "done" ? add.state.applicationId : null);
  if (openedId !== null) return <Button label={prep.open} onPress={() => onOpenApplication(openedId)} testID="program-open" style={ACTION_BUTTON} />;
  if (bindings === null && list.isPending) return null;
  if (bindings !== null && !canSelectPrograms) return null; // выбор закрыт для дела: на программе нет кнопки «Добавить» (владелец, 02.12.2026)
  const unavailable = bindings === null ? prep.listUnavailable : blocked ? prep[blocked] : null;
  const refused = add.state.phase === "refused";
  return (
    <View style={{ gap: 10 }}>
      {unavailable ? (
        <Text variant="caption" tone="text2" testID="program-unavailable">
          {unavailable}
        </Text>
      ) : (
        <>
          <Text variant="caption" tone="text2">
            {prep.selectionHint}
          </Text>
          {refused ? null : (
            <Button label={busy ? prep.selecting : add.pending || add.state.phase === "uncertain" ? prep.retrySelection : prep.select} busy={busy} onPress={() => void add.run()} testID="program-add" style={ACTION_BUTTON} />
          )}
        </>
      )}
      {message ? (
        <Text variant="caption" tone="error" accessibilityRole="alert" testID="program-error">
          {message}
        </Text>
      ) : null}
      {refused || bindings === null ? (
        <Button
          variant="ghost"
          label={prep.refresh}
          onPress={() => {
            add.reset();
            void list.refetch();
            onRefresh();
          }}
          testID="program-refresh"
          style={ACTION_BUTTON}
        />
      ) : null}
    </View>
  );
}
