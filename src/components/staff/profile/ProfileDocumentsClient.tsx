"use client";

import { useRouter } from "next/navigation";
import { useActionState, useRef, useState, useTransition, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { fieldLabelCls, inputCls } from "@/components/ui";
import type { DocumentKindOptions } from "@/lib/document-slot-choice";
import { QUEUE_CONFIRM, QUEUE_SECONDARY } from "@/components/staff/queue/queue-buttons";
import {
  applyCaseBaselineChecklistAction,
  createPlatformCustomDocumentSlotAction,
  type PlatformCaseBaselineChecklistActionState,
  type PlatformDocumentChecklistActionState,
} from "@/lib/platform-document-checklist-actions";

import { ChecklistFeedback, useRefreshAfterSave } from "./DocumentChecklistFeedback";
import { DocumentKindFields } from "./DocumentKindFields";
import { DocumentRow, useHydrated } from "./DocumentRow";
import {
  DOCUMENT_UPLOAD_HINT,
  DOCUMENT_UPLOAD_IDLE,
  DOCUMENT_UPLOAD_SAVED,
  documentUploadConfirmed,
  documentUploadErrorCode,
  documentUploadFailure,
  documentUploadBody,
  documentUploadFileProblem,
  type DocumentUploadResult,
  type DocumentUploadState,
} from "./document-upload";
import { DocumentsNextLayout } from "./next/tabs/DocumentsNextLayout";
import { DocumentsZipPicker } from "./DocumentsZipPicker";
import { documentStatusChip } from "./documents-view";

import type {
  ActiveDocumentGroup,
  BaselineChecklistOption,
  DocumentItem,
  DocumentUploadAccess,
} from "./document-types";
import { keepFormValues } from "@/components/staff/blocks/keep-form-values";

const ACCESS_MESSAGE: Record<Exclude<DocumentUploadAccess, "allowed">, string> = {
  forbidden: "В режиме этой роли документы доступны только для просмотра.",
  closed: "Закрытое дело доступно только для просмотра.",
};

/** id области «+ Документ»: на странице одна вкладка «Документы». */
const ADD_REGION_ID = "case-documents-add";

function ApplyBaselineChecklist({
  studentCaseId,
  options,
  requestId,
}: Readonly<{
  studentCaseId: string;
  options: readonly BaselineChecklistOption[];
  requestId: string;
}>) {
  const initialState: PlatformCaseBaselineChecklistActionState = {
    status: "idle",
    requestId,
    countryRequirementVersionId: options[0]?.countryRequirementVersionId ?? null,
    seededCount: null,
  };
  const [state, action, pending] = useActionState(
    applyCaseBaselineChecklistAction,
    initialState,
  );
  // "stale" here means case_already_bound — a permanent state: refresh brings
  // in the seeded checklist (and this form disappears with it).
  useRefreshAfterSave(state.status === "stale" ? "saved" : state.status);
  const locked = pending || state.status === "saved" || state.status === "stale";

  return (
    <form
      ref={keepFormValues}
      action={action}
      className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end"
      aria-busy={pending}
      data-testid="v3-document-baseline-checklist"
    >
      <input type="hidden" name="student_case_id" value={studentCaseId} />
      <input type="hidden" name="request_id" value={state.requestId || requestId} />
      <label>
        <span className={fieldLabelCls}>Базовый чек-лист</span>
        <select
          required
          name="country_requirement_version_id"
          className={inputCls}
          disabled={locked}
        >
          {options.map((option) => (
            <option
              key={option.countryRequirementVersionId}
              value={option.countryRequirementVersionId}
            >
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={QUEUE_CONFIRM} disabled={locked}>
        {pending ? "Применяем…" : "Применить базовый чек-лист"}
      </button>
      <p className="t-meta text-fg-2 md:col-span-2">
        Применяется один раз: страна и степень дела фиксируются.
      </p>
      <div className="md:col-span-2">
        <ChecklistFeedback state={state} />
      </div>
    </form>
  );
}

/**
 * The server could not read the approved baseline versions for this case.
 * Retry re-requests the route (the server read stays the authority); it never
 * applies a checklist or creates an item.
 */
function BaselineChecklistUnavailable() {
  const router = useRouter();
  const [retrying, startRetry] = useTransition();

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3"
      aria-busy={retrying}
      data-testid="v3-document-baseline-checklist-unavailable"
    >
      <p role="alert" className="min-w-0 flex-1 t-body-compact text-danger">
        Не удалось загрузить базовые чек-листы. Это не значит, что их нет — повторите попытку.
      </p>
      <button
        type="button"
        className={QUEUE_SECONDARY}
        disabled={retrying}
        onClick={() => startRetry(() => router.refresh())}
      >
        {retrying ? "Загружаем…" : "Повторить"}
      </button>
    </div>
  );
}

function CreateChecklistItem({
  studentCaseId,
  requestId,
  kindOptions,
}: Readonly<{
  studentCaseId: string;
  requestId: string;
  kindOptions: DocumentKindOptions;
}>) {
  const initialState: PlatformDocumentChecklistActionState = {
    status: "idle",
    requestId,
    documentSlotId: null,
    version: null,
  };
  const [state, action, pending] = useActionState(
    createPlatformCustomDocumentSlotAction,
    initialState,
  );
  useRefreshAfterSave(state.status);
  const locked = pending || state.status === "saved";

  return (
    <form
      ref={keepFormValues}
      action={action}
      className="flex flex-wrap items-end gap-3"
      aria-busy={pending}
      data-testid="v3-document-checklist-create"
    >
      <input type="hidden" name="student_case_id" value={studentCaseId} />
      <input type="hidden" name="request_id" value={state.requestId || requestId} />
      <DocumentKindFields options={kindOptions} initial={{ kind: "", label: "", group: "other" }} disabled={locked} />
      <button type="submit" className={QUEUE_CONFIRM} disabled={locked}>
        {pending ? "Добавляем…" : "Добавить"}
      </button>
      <div className="w-full">
        <ChecklistFeedback state={state} />
      </div>
    </form>
  );
}

/**
 * Пустой чек-лист говорит, что делать, а не повторяет форму над собой: есть базовый чек-лист — применить его, шаблонов
 * для дела нет — добавить документы вручную; чтение шаблонов не сказало «нет» — просто добавить вручную.
 */
function emptyChecklistText(hasBaseline: boolean, templatesAbsent: boolean): string {
  if (hasBaseline) return "Чек-лист пока пуст. Нажмите «Применить базовый чек-лист» или добавьте документы вручную — формы выше.";
  if (templatesAbsent) return "Чек-лист пуст, готовых шаблонов нет. Добавьте документы вручную в форме выше.";
  return "Чек-лист пока пуст. Добавьте документы вручную в форме выше.";
}

/**
 * Вкладка «Документы» дела (Э8.1). Сверху — «N из M принято» и фильтр по
 * состоянию (их рисует сервер из того же чтения); «+ Документ» — тихая
 * кнопка, раскрывающая формы пункта и базового чек-листа (сплошной красный на
 * странице остаётся главному действию шапки). Строки — `DocumentRow`.
 *
 * Загрузка: файл уходит сразу после выбора (отдельной «Сохранить» нет), до
 * отправки — те же проверки, что у сервера; успех — только 201 с квитанцией
 * этого пункта, затем страница перечитывается. Итог живёт здесь, по id
 * пункта: строка с новой версией файла пересоздаётся, а слово остаётся.
 * Под фильтром строка после загрузки или решения уходит в своё состояние —
 * тогда вместо неё одна тихая фраза «Документ «…» перенесён в «…»».
 */
export function ProfileDocumentsClient({
  groups,
  uploadAccess,
  studentCaseId,
  createRequestId,
  baselineOptions = [],
  baselineOptionsUnavailable = false,
  baselineTemplatesAbsent = false,
  baselineChecklistRequestId = null,
  today,
  progress = null,
  checklistEmpty = false,
  listWillAssemble = false,
  nextUi = false,
  sorting = null,
  kindOptions,
}: Readonly<{
  /** Варианты «Документ» для нового пункта: документы страны дела, которых нет, потом остальные виды (`documentKindOptions`). */
  kindOptions: DocumentKindOptions;
  /** Разбор файлов из amoCRM: рисуется над чек-листом. */
  sorting?: ReactNode;
  /** «Новый вид»: тот же список и те же команды в карточках набора (`DocumentsNextLayout`); без признака разметка прежняя. */
  nextUi?: boolean;
  /** Пункты, которые показывает выбранный фильтр (без фильтра — все). */
  groups: readonly ActiveDocumentGroup[];
  uploadAccess: DocumentUploadAccess;
  studentCaseId: string | null;
  createRequestId: string | null;
  baselineOptions?: readonly BaselineChecklistOption[];
  /** The options read failed; distinct from an empty (nothing to apply) list. */
  baselineOptionsUnavailable?: boolean;
  /** The read succeeded with no template for this case, and none was applied. */
  baselineTemplatesAbsent?: boolean;
  baselineChecklistRequestId?: string | null;
  /** «Сегодня» по Бишкеку с сервера (даты строк). */
  today: string;
  /** «N из M принято» — только из прочитанного чек-листа; null — чисел нет. */
  progress?: ReactNode;
  /** В чек-листе нет ни одного пункта: формы «+ Документ» открыты сразу. */
  checklistEmpty?: boolean;
  /**
   * Портал ещё не открыт, а у страны есть готовый список: он соберётся при открытии. Формы тогда сами не открываются —
   * добавленный раньше пункт отменил бы список.
   */
  listWillAssemble?: boolean;
}>) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [uploads, setUploads] = useState<Readonly<Record<string, DocumentUploadState>>>({});
  const inFlight = useRef(new Set<string>());
  const canChangeChecklist = uploadAccess === "allowed" && studentCaseId !== null && createRequestId !== null;
  const formsAlwaysOpen = checklistEmpty && !listWillAssemble;
  const [addOpen, setAddOpen] = useState(formsAlwaysOpen);

  function record(itemId: string, next: DocumentUploadResult | "sending", file: File | null) {
    const state: DocumentUploadState = next === "sending"
      ? { outcome: "sending", message: "Загружаем файл…", next: null, file }
      : { ...next, file: next.next === "retry" ? file : null };
    setUploads((current) => ({ ...current, [itemId]: state }));
  }

  async function upload(item: DocumentItem, file: File) {
    if (inFlight.current.has(item.id)) return;
    if (uploadAccess !== "allowed" || !item.uploadRequestId) {
      record(item.id, documentUploadFailure(403, null), null);
      return;
    }
    const problem = documentUploadFileProblem(file);
    if (problem) {
      record(item.id, problem, null);
      return;
    }

    inFlight.current.add(item.id);
    record(item.id, "sending", file);
    // Ровно два поля, как требует сервер: файл и ключ запроса этого пункта.
    const body = new FormData();
    body.set("file", documentUploadBody(file));
    body.set("request_id", item.uploadRequestId);
    try {
      const response = await fetch(`/api/v2/document-slots/${item.id}/versions`, {
        method: "POST",
        body,
      });
      const payload: unknown = await response.json().catch(() => null);
      if (response.status !== 201) {
        record(item.id, documentUploadFailure(response.status, documentUploadErrorCode(payload)), file);
        return;
      }
      if (!documentUploadConfirmed(payload, item.id)) {
        record(item.id, documentUploadFailure(null, null), file);
        return;
      }
      record(item.id, DOCUMENT_UPLOAD_SAVED, null);
      router.refresh();
    } catch {
      record(item.id, documentUploadFailure(null, null), file);
    } finally {
      inFlight.current.delete(item.id);
    }
  }

  const baseline = uploadAccess === "allowed" && studentCaseId && baselineOptionsUnavailable ? (
    <BaselineChecklistUnavailable />
  ) : uploadAccess === "allowed" && studentCaseId && baselineChecklistRequestId &&
    baselineOptions.length > 0 ? (
      <ApplyBaselineChecklist
        key={baselineChecklistRequestId}
        studentCaseId={studentCaseId}
        options={baselineOptions}
        requestId={baselineChecklistRequestId}
      />
    ) : uploadAccess === "allowed" && studentCaseId && createRequestId && baselineTemplatesAbsent && !checklistEmpty ? (
      // A quiet fact, not an error: the manual form right below is the way. Пустой чек-лист говорит это сам («Чек-лист пуст»).
      <p className="t-body-compact text-fg-2"
        data-testid="v3-document-baseline-checklist-empty">
        Шаблонов чек-листа нет.
      </p>
    ) : null;

  const addToggle = canChangeChecklist && !formsAlwaysOpen ? (
    <button
      type="button"
      className={`${QUEUE_SECONDARY} v3-choice`}
      aria-expanded={addOpen}
      aria-controls={ADD_REGION_ID}
      disabled={!hydrated}
      onClick={() => setAddOpen((open) => !open)}
      data-testid="v3-document-add-toggle"
    >
      <Icon name="plus" size={16} className="shrink-0" />
      <span><span className="sr-only">Добавить </span>Документ</span>
    </button>
  ) : null;
  const hasUploadHint = uploadAccess === "allowed" && groups.some((group) => group.items.some((item) => item.presence !== "present" && item.uploadRequestId !== null));
  const accessNote = uploadAccess !== "allowed" ? (
    <p className="t-body-compact text-fg-2" role="status">
      {ACCESS_MESSAGE[uploadAccess]}
    </p>
  ) : !canChangeChecklist ? (
    <p className="t-body-compact text-danger" role="status">
      Изменение чек-листа недоступно: сервер не подтвердил дело или команду.
    </p>
  ) : null;
  const addRegion = canChangeChecklist && studentCaseId && createRequestId ? (
    <div id={ADD_REGION_ID} hidden={!(addOpen || formsAlwaysOpen)} className="space-y-4 border-y border-border py-4" data-testid="v3-document-add">
      {listWillAssemble ? <p className="t-body-compact text-fg">Если добавить пункт сейчас, готовый список не соберётся.</p> : null}
      {baseline}
      <CreateChecklistItem
        key={createRequestId}
        studentCaseId={studentCaseId}
        requestId={createRequestId}
        kindOptions={kindOptions}
      />
    </div>
  ) : null;
  // «Скачать ZIP» (владелец 18.12): все пункты по группам; выбрать можно только файлы, которые сервер готов отдать.
  const zipGroups = groups.map((group) => ({
    title: group.title,
    items: group.items.map((item) => ({
      id: item.id,
      versionId: item.currentVersionId && item.downloadReady ? item.currentVersionId : null,
      name: item.name,
      filename: item.currentVersionId ? item.currentFilename : null,
      status: documentStatusChip(item.status)?.label ?? null,
      accepted: item.status === "approved",
    })),
  }));
  const zipReady = zipGroups.some((group) => group.items.some((item) => item.versionId));
  const headerActions = zipReady || addToggle ? (
    <div className="flex flex-wrap items-center gap-2">
      <DocumentsZipPicker groups={zipGroups} disabled={!hydrated} />
      {addToggle}
    </div>
  ) : null;
  const emptyNote = (
    <p className="py-4 t-body-compact text-fg-2" data-testid="v3-document-empty">
      {listWillAssemble ? "Список соберётся сам после открытия Портала."
        : checklistEmpty && canChangeChecklist ? emptyChecklistText(baselineOptions.length > 0, baselineTemplatesAbsent) : "В чек-листе пока нет документов."}
    </p>
  );
  const groupRows = (group: ActiveDocumentGroup) => (
    <ul className={nextUi ? "@container/documents min-w-0 [&>li:last-child]:border-b-0" : undefined}>
      {group.items.map((item) => (
        <DocumentRow
          key={`${item.id}:${item.currentVersionId ?? "none"}`}
          item={item}
          studentCaseId={studentCaseId}
          uploadAccess={uploadAccess}
          today={today}
          upload={uploads[item.id] ?? DOCUMENT_UPLOAD_IDLE}
          onUpload={(target, file) => void upload(target, file)}
        />
      ))}
    </ul>
  );

  if (nextUi) {
    return (
      <DocumentsNextLayout
        progress={progress}
        addToggle={headerActions}
        uploadHint={hasUploadHint ? `Загрузка: ${DOCUMENT_UPLOAD_HINT}` : null}
        accessNote={accessNote}
        addRegion={addRegion}
        sorting={sorting}
        empty={groups.length === 0 ? emptyNote : null}
        groups={groups.map((group) => ({ title: group.title, count: group.items.length, rows: groupRows(group) }))}
      />
    );
  }

  return (
    <section aria-labelledby="case-documents-title" className="min-w-0 space-y-3" data-testid="v3-case-documents">
      <h2 id="case-documents-title" className="sr-only">Документы дела</h2>

      {progress || headerActions ? (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">{progress}</div>
          {headerActions}
        </div>
      ) : null}

      {hasUploadHint ? (
        // Одна подсказка про форматы на весь список, а не у каждой «Загрузить файл».
        <p className="t-meta text-fg-2" data-testid="v3-document-upload-hint">Загрузка: {DOCUMENT_UPLOAD_HINT}</p>
      ) : null}

      {accessNote}

      {sorting}

      {addRegion}

      {groups.length === 0 ? emptyNote : (
        <ul className="@container/documents min-w-0">
          {groups.map((group) => (
            <li key={group.title}>
              <div className="flex items-center justify-between gap-3 border-b border-border pb-2 pt-3">
                <h3 className="t-caption text-fg-2">{group.title}</h3>
                <span className="t-caption tabular-nums text-fg-2">{group.items.length}</span>
              </div>
              {groupRows(group)}
            </li>
          ))}
        </ul>
      )}

    </section>
  );
}
