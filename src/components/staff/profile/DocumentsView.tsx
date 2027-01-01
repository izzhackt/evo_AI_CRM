import type { ReactElement, ReactNode } from "react";

import { ProgressBar } from "@/components/staff/blocks/ProgressBar";
import { documentKindOptions } from "@/lib/document-slot-choice";

import { caseChecklistCounts } from "./case-work-view";
import type {
  ActiveDocumentGroup,
  BaselineChecklistOption,
  DocumentGroup,
  DocumentUploadAccess,
} from "./document-types";
import { ProfileDocumentsClient } from "./ProfileDocumentsClient";

export type DocumentsViewInput = Readonly<{
  groups: readonly DocumentGroup[];
  uploadAccess: DocumentUploadAccess;
  studentCaseId: string | null;
  /** «Сегодня» по Бишкеку: даты строк «18.09 16:58», год — только не текущий. */
  today: string;
  createRequestId: string | null;
  baselineOptions: readonly BaselineChecklistOption[];
  baselineOptionsUnavailable: boolean;
  baselineTemplatesAbsent: boolean;
  baselineChecklistRequestId: string | null;
  /** «Новый вид»: карточки набора вместо прежней раскладки (`DocumentsNextLayout`); те же данные и команды. */
  nextUi?: boolean;
  /** Разбор файлов из amoCRM (`AmoDocumentSorting`); null - разбирать нечего. */
  sorting?: ReactNode;
  /** Ключ списка документов дела (`documentChecklistKey`): «Новый документ» предлагает сначала документы этого списка. */
  documentListKey?: string | null;
  /** Открыт ли Портал студента по делу (`staff_student_case_cabinet_v1`); null — не прочитано. */
  portalOpen?: boolean | null;
}>;

/**
 * Вкладка «Документы» из уже прочитанного — синхронно, без чтений: страница
 * (`Documents`) читает базовые чек-листы и зовёт этот вид, статический рендер
 * (`tests/e2e/case-documents-static-render.cjs`) — с синтетикой.
 *
 * «N из M принято» — `caseChecklistCounts` того же чек-листа,
 * что у «Быстрого просмотра»; пустой чек-лист чисел не рисует.
 */
export function documentsView(input: DocumentsViewInput): ReactElement {
  const activeGroups = input.groups.filter(
    (group): group is ActiveDocumentGroup => group.kind === "active",
  );
  const counts = caseChecklistCounts(input.groups);
  const checklistEmpty = counts.total === 0;
  // Готовый список страны заводит база при открытии Портала (338) и только в дело без единого пункта, считая убранные.
  const listWillAssemble = input.portalOpen === false && Boolean(input.documentListKey)
    && input.groups.every((group) => group.items.length === 0);

  return (
    <ProfileDocumentsClient
      groups={activeGroups}
      uploadAccess={input.uploadAccess}
      studentCaseId={input.studentCaseId}
      createRequestId={input.createRequestId}
      baselineOptions={input.baselineOptions}
      baselineOptionsUnavailable={input.baselineOptionsUnavailable}
      baselineTemplatesAbsent={input.baselineTemplatesAbsent}
      baselineChecklistRequestId={input.baselineChecklistRequestId}
      today={input.today}
      progress={checklistEmpty ? null : (
        <ProgressBar done={counts.approved} total={counts.total} word="принято" />
      )}
      checklistEmpty={checklistEmpty}
      listWillAssemble={listWillAssemble}
      kindOptions={documentKindOptions(input.documentListKey ?? null,
        activeGroups.flatMap((group) => group.items.map((item) => item.kindCode)))}
      nextUi={input.nextUi}
      sorting={input.sorting ?? null}
    />
  );
}
