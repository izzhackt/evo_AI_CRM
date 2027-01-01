"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useEffectEvent, useId, useRef, useState, useTransition } from "react";
import { btnCls, btnGhostCls, inputCls, fieldLabelCls } from "@/components/ui";
import { AmountInput } from "./blocks/AmountInput";
import { salesRecordOverpayment } from "./blocks/overpayment";
import { SaveConfirm, useSaveConfirm } from "./blocks/SaveConfirm";
import { QUEUE_CONFIRM } from "./queue/queue-buttons";
import {
  saveSalesRegisterAction, saveSalesTargetAction, importSalesRegisterAction,
  searchSalesRegisterStudentsAction, readSalesReportConditionsPreviewAction,
  type SalesRegisterActionState, type SalesReportConditionsPreview,
} from "@/lib/platform-sales-register-actions";
import { SALES_CREATE_DETAIL_KEYS, SALES_CURRENCIES, type SalesRegisterRow, type SalesRegisterTarget, type SalesRegisterIntakeOptions } from "@/lib/platform-sales-register-contract";
import { bishkekDay } from "@/lib/platform-organization-time";
import { UPLOAD_DOCUMENT_ACCEPT, UPLOAD_DOCUMENT_MIME_TYPES, UPLOAD_MAX_BYTES } from "@/lib/portal/upload-limits";
import { DateWarning } from "./blocks/DateWarning";
import { SalesExtraPayments } from "./sales-next/SalesExtraPayments";
import { SalesReceipts, uploadSalesReceipt } from "./sales-next/SalesReceipts";
import { decimal, extraDraftsOf, extraPaymentsText, extraPaymentsWire, minor } from "./sales-next/sales-payment-draft";
import { salesManualReview, salesRowContractPaid } from "@/lib/sales-register-view";
import { salesCountryCurator, salesCountryDirection } from "@/lib/sales-country-curator";
import { isStudyCountryCode, studyCountryFromText, studyCountryOptions } from "@/lib/study-countries";
import type { LeadSaleConditions } from "@/lib/lead-sale-conditions-contract";
import type { SalesEvoRates } from "@/lib/sales-evo-rate";

const MESSAGES: Record<Exclude<SalesRegisterActionState["status"], "idle">, string> = {
  saved: "Сохранено.", invalid: "Проверьте поля, суммы, даты, валюту и причину изменения.",
  forbidden: "Нет доступа к этому действию или сотруднику.",
  stale: "Запись изменил другой сотрудник. Ваш ввод сохранён. Обновите данные и сравните изменения.",
  request_conflict: "Это уже сохранялось. Откройте запись и проверьте, всё ли на месте.",
  unavailable: "Не удалось подтвердить сохранение. Проверьте запись и повторите.",
  already_transferred: "Этот студент уже передан куратору. Откройте существующую продажу в отчёте.",
  conditions_missing: "В карточке лида не заполнены условия продажи. Заполните их в карточке и повторите сохранение.",
};
type Draft = Record<string, string>;
const FIELD_LABELS: Record<string, string> = {
  report_month: "Месяц отчёта", signing_date: "Дата продажи", applicant_name: "Заявитель",
  phone: "Телефон", country: "Страна", university: "Университет", program: "Программа",
  direction: "Направление", intake: "Набор", contract_number: "Номер договора",
  manager_label: "Менеджер в отчёте", status_raw: "Статус в отчёте", owner_membership_id: "Ответственный сотрудник",
  cost: "Стоимость", service_cost_currency: "Валюта стоимости", service_cost_raw: "Исходная стоимость",
  paid: "Оплачено", paid_currency: "Валюта оплаты", paid_raw: "Исходная оплата",
  paid_contract: "Оплачено в валюте договора",
  needs_review: "Нужно уточнить", notes: "Примечание",
  parent_name: "ФИО родителей", parent_phone: "Телефон родителей", paid_date: "Дата оплаты", receipt_note: "Чек", extra_payments: "Доплаты",
};
function previewMoney(minorValue: number | null, currency: string | null): string {
  return minorValue === null || !currency ? "не указано" : `${decimal(minorValue)} ${currency}`;
}
function fields(row: SalesRegisterRow | null, reportMonth: string, owner: string, label: string): Draft {
  return {
    report_month: (row?.reportMonth ?? reportMonth).slice(0, 7), signing_date: row?.signingDate ?? "",
    applicant_name: row?.applicantName ?? "", phone: row?.phone ?? "", country: row?.country ?? "",
    university: row?.university ?? "", program: row?.program ?? "", direction: row?.direction ?? "", intake: row?.intake ?? "",
    contract_number: row?.contractNumber ?? "", manager_label: row?.managerLabel ?? label, status_raw: row?.statusRaw ?? "",
    owner_membership_id: row ? row.ownerMembershipId ?? "" : owner,
    service_cost_raw: row?.serviceCostRaw ?? "", cost: decimal(row?.serviceCostMinor ?? null), service_cost_currency: row?.serviceCostCurrency ?? "",
    paid_raw: row?.paidRaw ?? "", paid: decimal(row?.paidMinor ?? null), paid_currency: row?.paidCurrency ?? "",
    paid_contract: decimal(row ? salesRowContractPaid(row) : null),
    // Отметка в форме — ручная (253): пробелы, которые сервер отмечает сам, её заранее не ставят.
    needs_review: String(row ? salesManualReview(row) : true), notes: row?.notes ?? "",
    parent_name: row?.parentName ?? "", parent_phone: row?.parentPhone ?? "", paid_date: row?.paidDate ?? "",
    receipt_note: row?.receiptNote ?? "", extra_payments: extraDraftsOf(row),
  };
}
/** Страна договора из лида: одна страна списка в «Стране» карточки, иначе страна анкеты; иначе не угадываем. */
function leadStudyCountry(wishes: string, application: string | null | undefined): string {
  const wished = [...new Set(wishes.split(",").flatMap(part => studyCountryFromText(part) ?? []))];
  return wished.length === 1 ? wished[0] : isStudyCountryCode(application) ? application : "";
}
type FormProps = Readonly<{
  record: SalesRegisterRow | null; recordId: string | null; reportMonth: string;
  ownerOptions: readonly Readonly<{ id: string; label: string }>[]; canChooseOwner: boolean;
  ownMembershipId: string; ownLabel: string; requestId: string; archiveRequestId: string; backHref: string; readUnavailable: boolean;
  intakeOptions?: SalesRegisterIntakeOptions | null;
  /**
   * Э4 (27.09.2026): запись открыта в правой панели рядом со списком — без
   * «← К отчёту», поля в одну колонку, «Сохранить продажу» — тёмная
   * нейтральная кнопка: сплошной красный отчёта — «Добавить продажу». С Э7
   * имя (заголовок с этим id, фокус панели) и «Открыть профиль студента» —
   * шапка общей боковой панели (`salesRecordPanelHeader`).
   */
  panelHeadingId?: string;
  /**
   * «Оформить продажу» из Lead 360 (Э4): тот же поиск лида формы запускается
   * сам по имени лида и выбирает его, если он найден; иначе — прежний выбор.
   */
  initialLead?: Readonly<{ id: string; query: string }> | null;
  /** Курсы EVO: вопрос «Оплата больше договора» пересчитывает оплату в другой валюте, как «Долг» отчёта (№14). */
  rates?: SalesEvoRates | null;
}>;

export function SalesRegisterForm(props: FormProps) {
  const [lastRead, setLastRead] = useState(props.record);
  if (props.record && props.record !== lastRead) setLastRead(props.record);
  if (props.recordId && !lastRead) return <div className="space-y-4"><p role="alert" className="t-body-compact text-fg-2">Запись недоступна. Возможно, она была переназначена или соединение прервалось.</p><Link href={props.backHref} className={`${btnGhostCls} min-h-11`}>К отчёту</Link></div>;
  return <SalesDraft {...props} record={lastRead} readUnavailable={props.readUnavailable || Boolean(props.recordId && !props.record)} />;
}

/** «Заполнить условия в карточке» — plan §6: the report never re-collects
 * conditions, it only links back to the same lead card block. */
function ConditionsPreview({ leadId, preview, pending }: {
  leadId: string; preview: SalesReportConditionsPreview | null; pending: boolean;
}) {
  const cardHref = `/profile?id=${encodeURIComponent(leadId)}&tab=overview#sale-conditions`;
  if (pending) return <p role="status" className="t-body-compact text-fg-2">Загружаем условия продажи из карточки…</p>;
  if (!preview || preview.status !== "ready") {
    return <p role="alert" className="t-body-compact text-fg-2">Не удалось загрузить условия продажи. Обновите страницу перед сохранением.</p>;
  }
  const conditions: LeadSaleConditions = preview.conditions;
  const missing = conditions.serviceCostMinor === null || !preview.reportMonth;
  if (missing) {
    return <div className="space-y-2 rounded-card border border-border p-4 t-body-compact" data-testid="v3-sales-conditions-missing">
      <p className="text-fg-2">Для добавления продажи заполните в карточке стоимость услуг и дату продажи.</p>
      <Link href={cardHref} className={`${btnGhostCls} min-h-11`}>Исправить условия</Link>
    </div>;
  }
  return <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 t-body-compact" data-testid="v3-sales-conditions-preview">
    <dt className="text-fg-3">Услуга/пакет</dt><dd className="text-right text-fg">{conditions.serviceLabel || "не указано"}</dd>
    <dt className="text-fg-3">Дата продажи</dt><dd className="text-right text-fg">{conditions.signingDate ? conditions.signingDate.split("-").reverse().join(".") : "не указана"}</dd>
    <dt className="text-fg-3">Месяц отчёта</dt><dd className="text-right font-medium text-fg">{new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${preview.reportMonth}T00:00:00Z`))}</dd>
    <dt className="text-fg-3">Стоимость</dt><dd className="text-right tabular-nums text-fg">{previewMoney(conditions.serviceCostMinor, conditions.serviceCostCurrency)}</dd>
    <dt className="text-fg-3">Оплачено</dt><dd className="text-right tabular-nums text-fg">{previewMoney(conditions.paidMinor, conditions.paidCurrency)}</dd>
    {conditions.paymentNote ? <><dt className="text-fg-3">Об оплате</dt><dd className="text-right text-fg">{conditions.paymentNote}</dd></> : null}
    <dt className="col-span-2 border-t border-border pt-2 t-meta text-fg-3">
      <Link href={cardHref} className="inline-flex min-h-11 items-center t-body-compact text-fg underline underline-offset-4">Исправить условия</Link>
    </dt>
  </dl>;
}

function SalesDraft({ record, recordId, reportMonth, ownerOptions, canChooseOwner, ownMembershipId, ownLabel, requestId, archiveRequestId, backHref, readUnavailable, intakeOptions, panelHeadingId, initialLead, rates }: FormProps) {
  const panel = Boolean(panelHeadingId);
  const pair = panel ? "grid gap-4" : "grid gap-4 sm:grid-cols-2";
  const router = useRouter();
  const [base, setBase] = useState({ version: record?.version ?? 0, values: fields(record, reportMonth, ownMembershipId, ownLabel) });
  const [draft, setDraft] = useState(base.values);
  const [reason, setReason] = useState("");
  const [leadId, setLeadId] = useState("");
  // Выбранное рукой (и пустое тоже); null — форма подставляет сама (страна из лида, куратор этой страны — 335).
  const [chosenCurator, setChosenCurator] = useState<string | null>(null);
  const [chosenCountry, setChosenCountry] = useState<string | null>(null);
  const [studentQuery, setStudentQuery] = useState("");
  const warningId = useId();
  const [studentResults, setStudentResults] = useState<SalesRegisterIntakeOptions["leads"]>([]);
  const [searchStatus, setSearchStatus] = useState<"idle" | "ready" | "invalid" | "unavailable">("idle");
  const [searchPending, startSearch] = useTransition();
  const [selectedLead, setSelectedLead] = useState<SalesRegisterIntakeOptions["leads"][number] | null>(null);
  const [conditionsPreview, setConditionsPreview] = useState<SalesReportConditionsPreview | null>(null);
  const [previewPending, startPreview] = useTransition();
  const selectionGeneration = useRef(0);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptProblem, setReceiptProblem] = useState<"file" | "upload" | null>(null);
  const finished = useRef(false);
  // Форму могли закрыть, пока чек загружался: тогда с открытой страницы не уводим.
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // React 19 после `action` сбрасывает форму: списки показали бы «Не указана» и «Не назначен» при сохранённых значениях.
  // Все поля ведёт состояние, поэтому сброс не нужен. `onReset` здесь не сработает: сброс идёт во время коммита.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const keep = (event: Event) => event.preventDefault();
    form.addEventListener("reset", keep);
    return () => form.removeEventListener("reset", keep);
  }, []);
  const initialLeadRef = useRef(initialLead ?? null);
  const [state, action, pending] = useActionState(async (previous: SalesRegisterActionState & { submittedVersion: number }, form: FormData) => ({
    ...await saveSalesRegisterAction(previous, form), submittedVersion: base.version,
  }), { status: "idle", requestId, recordId, leadId: null, submittedVersion: base.version } as SalesRegisterActionState & { submittedVersion: number });
  const reportQuery = state.reportMonth ? { tab: "sales", year: state.reportMonth.slice(0, 4), month: String(Number(state.reportMonth.slice(5, 7))) } : null;
  const finishSale = useEffectEvent(async () => {
    if (recordId || finished.current || state.status !== "saved" || !state.recordId || !reportQuery) return;
    finished.current = true;
    if (receiptFile && !(await uploadSalesReceipt(state.recordId, receiptFile))) { setReceiptProblem("upload"); return; }
    if (!mounted.current) return;
    const params = new URLSearchParams({ ...reportQuery, saved: state.recordId });
    // Дело студента открыла сама продажа: отчёт ведёт в него, а не только в карточку лида.
    if (state.studentCaseId) params.set("case", state.studentCaseId);
    router.push(`/finance?${params.toString()}#saved-sale`);
  });
  useEffect(() => { void finishSale(); }, [state.status, state.recordId]);
  // Своё сохранение поднимает версию на одну: форма берёт её за основу, а не показывает «изменения другого сотрудника» (№21).
  // «Архивировать» и «Восстановить» — тоже своё сохранение: `ArchiveForm` называет версию, с которой отправил.
  const [archivedFrom, setArchivedFrom] = useState<number | null>(null);
  const savedHere = state.status === "saved" && record !== null && record.version === state.submittedVersion + 1;
  const archivedHere = record !== null && archivedFrom !== null && record.version === archivedFrom + 1;
  const status = savedHere || state.submittedVersion === base.version ? state.status : "idle";
  const uploadingReceipt = !recordId && status === "saved" && receiptFile !== null && receiptProblem !== "upload";
  const fresh = fields(record, reportMonth, ownMembershipId, ownLabel);
  if (savedHere && base.version !== record.version) { setBase({ version: record.version, values: fresh }); setDraft(fresh); }
  else if (archivedHere && base.version === archivedFrom) {
    // Архив не меняет поля: набранное и несохранённое остаётся.
    setDraft(previous => Object.fromEntries(Object.keys(fresh).map(key => [key, previous[key] === base.values[key] ? fresh[key] : previous[key]])));
    setBase({ version: record.version, values: fresh });
  }
  const displayValue = (key: string, value: string) => {
    if (key === "owner_membership_id") {
      if (!value) return "Не назначен";
      const owner = ownerOptions.find(option => option.id === value);
      return owner ? owner.label || "Сотрудник без имени" : "Сотрудник недоступен";
    }
    if (key === "needs_review") return value === "true" ? "Нужно уточнить" : "Данные уточнены";
    if (key === "extra_payments") return extraPaymentsText(value) || "Нет";
    return value || "Не указано";
  };
  const changed = Boolean(record && record.version !== base.version);
  const locked = pending || status === "saved";
  const cardConditions = conditionsPreview?.status === "ready" && conditionsPreview.conditions.leadId === leadId ? conditionsPreview.conditions : null;
  const country = chosenCountry ?? (cardConditions ? leadStudyCountry(cardConditions.wishesCountries, selectedLead?.applicationCountry) : "");
  const countryCurator = salesCountryCurator(intakeOptions?.countryCurators ?? {}, salesCountryDirection(country));
  const curatorId = chosenCurator ?? countryCurator ?? "";
  const curatorAuto = chosenCurator === null && Boolean(countryCurator);
  const conditionsReady = !recordId ? conditionsPreview?.status === "ready" && conditionsPreview.conditions.serviceCostMinor !== null && Boolean(conditionsPreview.reportMonth) && conditionsPreview.conditions.leadId === leadId : true;
  const canSubmit = !locked && !readUnavailable && !changed && status !== "stale" && !record?.archived
    && (Boolean(recordId) || (Boolean(intakeOptions) && Boolean(curatorId) && Boolean(leadId) && Boolean(country) && conditionsReady));
  const update = (key: string, value: string) => setDraft(previous => ({ ...previous, [key]: value }));
  // Оплачено больше стоимости — сначала вопрос (проверка 30.12.2026, №14).
  const confirm = useSaveConfirm((form) => salesRecordOverpayment(form, rates ?? undefined));
  /** Страна договора, файл чека, родители, дата и пометка чека принадлежат лиду, при котором их ввели: у другого лида их нет. */
  function forgetStudentDetails() {
    setChosenCountry(null); setChosenCurator(previous => previous || null); setReceiptFile(null); setReceiptProblem(null);
    setDraft(previous => ({ ...previous, parent_name: "", parent_phone: "", paid_date: "", receipt_note: "" }));
  }
  function chooseLead(lead: SalesRegisterIntakeOptions["leads"][number] | null) {
    const generation = ++selectionGeneration.current;
    if ((lead?.id ?? "") !== leadId) forgetStudentDetails();
    setLeadId(lead?.id ?? ""); setSelectedLead(lead); setConditionsPreview(null);
    if (lead) startPreview(async () => {
      const result = await readSalesReportConditionsPreviewAction(lead.id).catch(() => ({ status: "unavailable" as const }));
      if (generation === selectionGeneration.current) setConditionsPreview(result);
    });
  }
  // «Оформить продажу» из Lead 360: прежний поиск по имени лида — один раз, при открытии формы.
  const searchInitialLead = useEffectEvent(() => {
    const wanted = initialLeadRef.current;
    initialLeadRef.current = null;
    if (!wanted || recordId || wanted.query.trim().length < 2) return;
    setStudentQuery(wanted.query);
    const generation = ++selectionGeneration.current;
    startSearch(async () => {
      const result = await searchSalesRegisterStudentsAction(wanted.query).catch(() => ({ status: "unavailable" as const, leads: [] }));
      if (generation !== selectionGeneration.current) return;
      setStudentResults(result.leads); setSearchStatus(result.status);
      const lead = result.leads.find(item => item.id === wanted.id) ?? null;
      if (lead) chooseLead(lead);
    });
  });
  useEffect(() => { searchInitialLead(); }, []);
  const searchStudents = () => startSearch(async () => {
    const generation = ++selectionGeneration.current;
    forgetStudentDetails();
    setLeadId(""); setSelectedLead(null); setConditionsPreview(null);
    const result = await searchSalesRegisterStudentsAction(studentQuery).catch(() => ({ status: "unavailable" as const, leads: [] }));
    if (generation !== selectionGeneration.current) return;
    setStudentResults(result.leads); setSearchStatus(result.status); setLeadId(""); setSelectedLead(null); setConditionsPreview(null);
  });
  // «Оплачено в валюте договора» — только у оплаты в другой валюте и всегда в валюте стоимости (253).
  const otherCurrency = Boolean(draft.service_cost_currency && draft.paid_currency && draft.paid_currency !== draft.service_cost_currency);
  const contractMinor = otherCurrency ? minor(draft.paid_contract) : "";
  const wire: Draft = { ...draft, report_month: `${draft.report_month}-01`, service_cost_minor: minor(draft.cost), paid_minor: minor(draft.paid),
    paid_contract_minor: contractMinor, paid_contract_currency: contractMinor ? draft.service_cost_currency : "",
    extra_payments: extraPaymentsWire(draft.extra_payments) };
  delete wire.cost; delete wire.paid; delete wire.paid_contract;
  const input = (key: string, type = "text", required = false, maxLength = 200, placeholder?: string) => <label key={key} className="block min-w-0"><span className={fieldLabelCls}>{FIELD_LABELS[key]}</span>
    <input type={type} value={draft[key]} onChange={event => update(key, event.target.value)} required={required} maxLength={maxLength} placeholder={placeholder}
      min={type === "month" ? "1900-01" : type === "date" ? "1900-01-01" : undefined}
      // Оплата — не из будущего (так же проверяет база).
      max={key === "paid_date" ? bishkekDay() : type === "month" ? "2100-12" : type === "date" ? "2100-12-31" : undefined}
      aria-describedby={type === "date" ? `${warningId}-${key}` : undefined}
      className={`${inputCls} min-h-11 w-full`} />{type === "date" ? <DateWarning id={`${warningId}-${key}`} value={draft[key]} kind="received" /> : null}</label>;
  function chooseReceipt(file: File | null) {
    const usable = Boolean(file && (UPLOAD_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type) && file.size > 0 && file.size <= UPLOAD_MAX_BYTES);
    setReceiptFile(usable ? file : null);
    setReceiptProblem(file && !usable ? "file" : null);
  }
  const currency = (key: string) => <label className="block"><span className={fieldLabelCls}>Валюта</span><select value={draft[key]} onChange={event => update(key, event.target.value)} className={`${inputCls} min-h-11 w-full`}>
    <option value="">Не указана</option>{SALES_CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}
  </select></label>;

  return <div className="space-y-6">
    {panel ? null : <>
      <Link href={backHref} className={`${btnGhostCls} min-h-11`}>← К отчёту</Link>
      <h1 className="t-page-title">{recordId ? "Запись продажи" : "Добавить продажу"}</h1>
    </>}
    {!panel && record?.sourceKind === "pipeline" && record.leadId ? <Link href={`/profile?id=${encodeURIComponent(record.leadId)}`} className="inline-flex min-h-11 items-center t-body-compact underline underline-offset-4">Открыть профиль студента</Link> : null}
    {record?.archived ? <p className="t-body-compact text-fg-2">Эта запись в архиве и не входит в рабочие итоги. Для редактирования сначала восстановите её.</p> : null}
    <form ref={formRef} action={action} onSubmit={confirm.guard} onChange={confirm.cancel} aria-busy={pending} className="space-y-6" data-testid="sales-register-form">
      <input type="hidden" name="operation" value={recordId ? "update" : "create"} />
      <input type="hidden" name="record_id" value={recordId ?? ""} />
      <input type="hidden" name="expected_version" value={base.version} />
      <input type="hidden" name="request_id" value={state.requestId} />
      {!recordId ? <>
        <input type="hidden" name="lead_id" value={leadId} />
        <input type="hidden" name="curator_membership_id" value={curatorId} />
        <input type="hidden" name="country" value={country} />
        {SALES_CREATE_DETAIL_KEYS.map(key => <input key={key} type="hidden" name={key} value={draft[key]} />)}
      </> : null}
      {recordId ? Object.entries(wire).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />) : null}
      <fieldset disabled={locked || record?.archived} className="space-y-6">
        {!recordId ? <>
          {/* «Выберите лида и куратора» — план §6: отчёт больше не создаёт
              нового студента и не переспрашивает условия продажи. */}
          <div className="space-y-4">
            <p className="t-body-compact text-fg-2">Выберите лида и куратора: условия продажи подставятся из карточки.</p>
            <label className="block"><span className={fieldLabelCls}>Имя или телефон</span><div className="flex gap-2">
              <input value={studentQuery} onChange={e => {
                selectionGeneration.current += 1;
                forgetStudentDetails();
                setStudentQuery(e.target.value); setLeadId(""); setSelectedLead(null); setStudentResults([]); setSearchStatus("idle"); setConditionsPreview(null);
              }} onKeyDown={e => {
                // Enter ищет: форма ниже сохраняет, а её кнопка до выбора лида недоступна — без этого Enter молчал.
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (!searchPending && studentQuery.trim().length >= 2) searchStudents();
              }} maxLength={200} enterKeyHint="search" className={`${inputCls} min-h-11 min-w-0 flex-1`} />
              <button type="button" disabled={searchPending || studentQuery.trim().length < 2} className={`${btnGhostCls} min-h-11`} onClick={searchStudents}>{searchPending ? "Ищем…" : "Найти"}</button>
            </div></label>
            {searchStatus === "ready" && studentResults.length > 0 ? <label className="block"><span className={fieldLabelCls}>Выберите лида</span><select value={leadId} required onChange={e => {
              chooseLead(studentResults.find(item => item.id === e.target.value) ?? null);
            }} className={`${inputCls} min-h-11 w-full`}>
              <option value="">Выберите лида</option>{studentResults.map(lead => <option key={lead.id} value={lead.id}>{lead.label}{lead.phone ? ` · ${lead.phone}` : ""}</option>)}
            </select></label> : null}
            {searchStatus === "ready" && studentResults.length === 0 ? <p role="status" className="t-body-compact text-fg-2">Непереданных лидов не найдено. Уточните имя или телефон.</p> : null}
            {searchStatus === "unavailable" ? <p role="alert" className="t-body-compact text-fg-2">Поиск недоступен. Попробуйте ещё раз.</p> : null}
          </div>
          {selectedLead ? <div className={pair}>
            <p className="t-body-compact"><span className={fieldLabelCls}>Заявитель</span><span className="block text-fg">{selectedLead.label}</span></p>
            <p className="t-body-compact"><span className={fieldLabelCls}>Телефон</span><span className="block text-fg">{selectedLead.phone || "не указан"}</span></p>
          </div> : null}
          {/* 339: у лида без ответственного им становится тот, кто сохраняет продажу. */}
          {selectedLead && selectedLead.ownerId === null ? <p className="t-meta text-fg-2">Ответственного у лида нет: после сохранения им станете вы.</p> : null}
          {leadId ? <label className="block max-w-md"><span className={fieldLabelCls}>Страна</span><select value={country} required onChange={e => setChosenCountry(e.target.value)} className={`${inputCls} min-h-11 w-full`}>
            <option value="">Выберите страну</option>{studyCountryOptions("ru").map(option => <option value={option.code} key={option.code}>{option.label}</option>)}
          </select></label> : null}
          <label className="block max-w-md"><span className={fieldLabelCls}>Куратор</span><select value={curatorId} required onChange={e => setChosenCurator(e.target.value)} className={`${inputCls} min-h-11 w-full`}>
            <option value="">Выберите куратора</option>{intakeOptions?.curators.map(curator => <option value={curator.id} key={curator.id}>{curator.label}</option>)}
          </select></label>
          {curatorAuto && curatorId ? <p className="t-meta text-fg-2">Подставлен куратор страны. Можно выбрать другого.</p> : null}
          <p className="t-meta text-fg-2">После сохранения продажа попадёт в отчёт, а дело студента откроется у выбранного куратора.</p>
          {intakeOptions && intakeOptions.curators.length === 0 ? <p role="alert" className="t-body-compact text-fg-2">Нет доступного куратора. Администратор может назначить роль сотруднику в настройках команды.</p> : null}
          {!intakeOptions ? <p role="alert" className="t-body-compact text-fg-2">Не удалось загрузить кураторов. Обновите страницу перед сохранением.</p> : null}
          {leadId ? <div className="border-t border-border pt-4">
            <h2 className="t-item mb-2 text-fg">Условия продажи</h2>
            <ConditionsPreview leadId={leadId} preview={conditionsPreview} pending={previewPending} />
          </div> : null}
          {leadId ? <div className={`border-t border-border pt-4 ${pair}`}>
            {input("parent_name", "text", false, 500, "из карточки лида")}{input("parent_phone", "tel", false, 300)}
            {input("paid_date", "date")}{input("receipt_note", "text", false, 200, "например, нал")}
            <label className="block min-w-0"><span className={fieldLabelCls}>Файл чека</span>
              {/* Без `name`: файл уходит отдельной загрузкой после сохранения продажи. */}
              <input key={leadId} type="file" accept={UPLOAD_DOCUMENT_ACCEPT} onChange={event => chooseReceipt(event.target.files?.[0] ?? null)} className="t-body-compact min-h-11 max-w-full" />
              {receiptProblem === "file" ? <span role="alert" className="t-meta text-fg-2">Нужен PDF, JPEG или PNG до 25 МБ.</span> : null}</label>
          </div> : null}
        </> : null}
        {recordId ? <>
        <div className={pair}>{input("applicant_name", "text", true, 300)}{input("phone", "tel")}{input("parent_name", "text", false, 500)}{input("parent_phone", "tel", false, 300)}{input("report_month", "month", true)}{input("signing_date", "date")}</div>
        <div className={panel ? "grid gap-5" : "grid gap-5 sm:grid-cols-2"}>
          <div className="space-y-3 border-t border-border pt-4"><div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
            <label><span className={fieldLabelCls}>Стоимость услуг</span><AmountInput value={draft.cost} onChange={e => update("cost", e.target.value)} className={`${inputCls} min-h-11 w-full`} /></label>{currency("service_cost_currency")}
          </div>{record?.serviceCostRaw ? <p className="break-words t-meta text-fg-3">В источнике: {record.serviceCostRaw}</p> : null}</div>
          <div className="space-y-3 border-t border-border pt-4"><div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3">
            <label><span className={fieldLabelCls}>Оплачено</span><AmountInput value={draft.paid} onChange={e => update("paid", e.target.value)} className={`${inputCls} min-h-11 w-full`} /></label>{currency("paid_currency")}
          </div>{record?.paidRaw ? <p className="break-words t-meta text-fg-3">В источнике: {record.paidRaw}</p> : null}
          {input("paid_date", "date")}{input("receipt_note", "text", false, 200, "например, нал")}
          {/* Оплата в другой валюте: сколько это в валюте договора — вводит менеджер, система не пересчитывает (Э8.6). */}
          {otherCurrency ? <div className="space-y-1" data-testid="sales-contract-amount">
            <label className="block"><span className={fieldLabelCls}>Оплачено в валюте договора</span>
              <span className="flex items-center gap-3">
                <AmountInput hint={false} value={draft.paid_contract} onChange={e => update("paid_contract", e.target.value)}
                  aria-describedby="sales-contract-amount-hint" className={`${inputCls} min-h-11 w-full min-w-0`} />
                <span className="w-12 shrink-0 t-label text-fg-2">{draft.service_cost_currency}</span>
              </span></label>
            <p id="sales-contract-amount-hint" className="t-meta text-fg-2">Сколько оплачено в {draft.service_cost_currency}, валюте стоимости. Система валюты не пересчитывает; без этой суммы остатка нет и запись отмечается «Нужно уточнить».</p>
          </div> : null}</div>
        </div>
        <p className="t-meta text-fg-3">Если сумма неизвестна, оставьте сумму и валюту пустыми.</p>
        <SalesExtraPayments value={draft.extra_payments} onChange={value => update("extra_payments", value)} currency={draft.paid_currency || draft.service_cost_currency} />
        <div className={pair}>{input("manager_label", "text", false, 300)}
          {canChooseOwner ? <label><span className={fieldLabelCls}>Ответственный за продажу</span><select value={draft.owner_membership_id} disabled={locked} onChange={e => update("owner_membership_id", e.target.value)} className={`${inputCls} min-h-11 w-full`}>
            <option value="">Не назначен</option>{ownerOptions.map(owner => <option value={owner.id} key={owner.id}>{owner.label || "Сотрудник без имени"}</option>)}
          </select></label> : null}
        </div>
        <details><summary className="t-label cursor-pointer py-3">Программа и договор</summary><div className={`mt-3 ${pair}`}>
          {input("country")}{input("university", "text", false, 500)}{input("program", "text", false, 500)}{input("direction", "text", false, 500)}{input("intake")}{input("contract_number")}{input("status_raw", "text", false, 2000)}
        </div></details>
        <label className="block"><span className={fieldLabelCls}>Примечание</span><textarea value={draft.notes} onChange={e => update("notes", e.target.value)} maxLength={2000} rows={3} className={`${inputCls} w-full`} /></label>
        <div><label className="flex min-h-11 items-center gap-3 t-body-compact"><input type="checkbox" checked={draft.needs_review === "true"} onChange={e => update("needs_review", String(e.target.checked))} aria-describedby="sales-review-hint" className="h-5 w-5" />Нужно уточнить данные</label>
          <p id="sales-review-hint" className="t-meta text-fg-2">Отметка ставится сама, пока нет даты продажи, стоимости, оплаты или суммы в валюте договора.</p></div>
        <label className="block"><span className={fieldLabelCls}>Причина изменения</span><input name="reason" value={reason} onChange={e => setReason(e.target.value)} required maxLength={1000} className={`${inputCls} min-h-11 w-full`} /></label>
        </> : null}
      </fieldset>
      {readUnavailable ? <p role="alert" className="t-body-compact text-fg-2">Актуальные данные недоступны. Ввод сохранён; отправка остановлена.</p> : null}
      {status !== "idle" ? <p role={status === "saved" ? "status" : "alert"} className="t-body-compact text-fg-2">{status === "saved" && !recordId ? uploadingReceipt ? "Продажа добавлена. Загружаю чек…" : "Продажа добавлена" : MESSAGES[status]}</p> : null}
      {receiptProblem === "upload" && state.recordId && reportQuery ? <p role="alert" className="t-body-compact text-fg-2">Чек не загрузился. <Link
        href={`/finance?${new URLSearchParams({ ...reportQuery, record: state.recordId, edit: "true" }).toString()}`} className="underline underline-offset-4">Прикрепите его в записи</Link>.</p> : null}
      {status === "conditions_missing" && leadId ? <Link href={`/profile?id=${encodeURIComponent(leadId)}&tab=overview#sale-conditions`} className={`${btnGhostCls} min-h-11`}>Заполнить условия в карточке</Link> : null}
      {changed ? <div className="space-y-3 border-s-2 border-border ps-4">
        <p className="t-label">Изменения другого сотрудника</p>
        <ul className="space-y-2 t-body-compact text-fg-2">{Object.keys(fresh).filter(key => fresh[key] !== base.values[key]).map(key => <li key={key} className="break-words">{FIELD_LABELS[key]}: {displayValue(key, fresh[key])}. {draft[key] !== base.values[key] ? `Ваш ввод: ${displayValue(key, draft[key])}.` : "Будет обновлено в форме."}</li>)}</ul>
        <button type="button" className={`${btnGhostCls} min-h-11`} disabled={pending || readUnavailable} onClick={() => {
          setDraft(previous => Object.fromEntries(Object.keys(fresh).map(key => [key, previous[key] === base.values[key] ? fresh[key] : previous[key]])));
          setBase({ version: record!.version, values: fresh });
        }}>Сверил изменения, продолжить с моим вводом</button>
      </div> : null}
      {status === "stale" || status === "unavailable" || readUnavailable ? <button type="button" className={`${btnGhostCls} min-h-11`} disabled={pending} onClick={() => router.refresh()}>Обновить данные без сброса ввода</button> : null}
      <div className="flex flex-wrap gap-3"><button type="submit" disabled={!canSubmit} className={panel ? QUEUE_CONFIRM : `${btnCls} min-h-11`}>{pending ? "Сохраняем…" : recordId ? "Сохранить продажу" : "Сохранить"}</button>{uploadingReceipt ? null : <Link href={backHref} className={`${btnGhostCls} min-h-11`}>{status === "saved" ? panel ? "Готово" : "Готово — к отчёту" : "Отмена"}</Link>}</div>
      <SaveConfirm asked={confirm.asked} yesRef={confirm.yes} onCancel={confirm.cancel} disabled={!canSubmit} />
    </form>
    {record ? <SalesReceipts record={record} canWrite={!record.archived && !readUnavailable} /> : null}
    {record ? <details className="border-t border-border pt-3"><summary className="t-label cursor-pointer py-3">Источник и архив</summary>
      {record.sourceSheet ? <p className="my-3 t-body-compact text-fg-3">Импорт: {record.sourceSheet}, строка {record.sourceRow}.</p> : null}
      <ArchiveForm key={record.id} record={record} expectedVersion={base.version} requestId={archiveRequestId} disabled={readUnavailable || changed || pending || status === "saved"} backHref={backHref} onSaved={setArchivedFrom} />
    </details> : null}
  </div>;
}

function ArchiveForm({ record, expectedVersion, requestId, disabled, backHref, onSaved }: { record: SalesRegisterRow; expectedVersion: number; requestId: string; disabled: boolean; backHref: string; onSaved: (version: number) => void }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState(async (previous: SalesRegisterActionState & { submittedVersion: number }, form: FormData) => {
    const result = await saveSalesRegisterAction(previous, form);
    if (result.status === "saved") onSaved(expectedVersion);
    return { ...result, submittedVersion: expectedVersion };
  }, { status: "idle", requestId, recordId: record.id, leadId: null, submittedVersion: expectedVersion } as SalesRegisterActionState & { submittedVersion: number });
  // После своего сохранения форма берёт новую версию за основу, а «Сохранено» остаётся на месте.
  const status = state.submittedVersion === expectedVersion || (state.status === "saved" && expectedVersion === state.submittedVersion + 1) ? state.status : "idle";
  return <form action={action} className="space-y-3" aria-busy={pending}>
    <input type="hidden" name="operation" value={record.archived ? "restore" : "archive"} /><input type="hidden" name="record_id" value={record.id} />
    <input type="hidden" name="expected_version" value={expectedVersion} /><input type="hidden" name="request_id" value={state.requestId} />
    <p className="t-body-compact text-fg-3">{record.archived ? "Запись снова войдёт в рабочий отчёт." : "Запись уйдёт из рабочих итогов. История сохранится, восстановить можно здесь."}</p>
    <label className="block"><span className={fieldLabelCls}>Причина</span><input name="reason" required maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} className={`${inputCls} min-h-11 w-full`} /></label>
    {status !== "idle" ? <p role={status === "saved" ? "status" : "alert"} className="t-body-compact">{MESSAGES[status]}</p> : null}
    {status === "stale" || status === "unavailable" ? <button type="button" className={`${btnGhostCls} min-h-11`} disabled={pending} onClick={() => router.refresh()}>Обновить и сверить запись выше</button> : null}
    {status === "saved" ? <Link href={backHref} className={`${btnGhostCls} min-h-11`}>К отчёту</Link> : <button disabled={disabled || pending || status === "stale"} className={`${btnGhostCls} min-h-11`}>{pending ? "Сохраняем…" : record.archived ? "Восстановить запись" : "Архивировать запись"}</button>}
  </form>;
}

export function SalesTargetForm({ reportMonth, target, requestId, readUnavailable }: { reportMonth: string; target: SalesRegisterTarget | null; requestId: string; readUnavailable: boolean }) {
  const router = useRouter();
  const [lastRead, setLastRead] = useState(target);
  if (!readUnavailable && target !== lastRead) setLastRead(target);
  const current = readUnavailable ? lastRead : target;
  const [base, setBase] = useState(target);
  const [count, setCount] = useState(target ? String(target.targetCount) : "");
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState(async (previous: SalesRegisterActionState & { submittedVersion: number }, form: FormData) => {
    if (readUnavailable) return { ...previous, status: "unavailable" as const };
    return { ...await saveSalesTargetAction(previous, form), submittedVersion: base?.version ?? 0 };
  }, { status: "idle", requestId, recordId: target?.id ?? null, leadId: null, submittedVersion: base?.version ?? 0 } as SalesRegisterActionState & { submittedVersion: number });
  // Как у записи продажи (№21): новая версия плана после своего сохранения — не чужое изменение.
  const savedHere = state.status === "saved" && !readUnavailable && current?.version === state.submittedVersion + 1;
  if (savedHere && base?.version !== current.version) { setBase(current); setCount(String(current.targetCount)); }
  const status = savedHere || state.submittedVersion === (base?.version ?? 0) ? state.status : "idle";
  const changed = !readUnavailable && base?.version !== current?.version;
  return <form action={action} aria-busy={pending} className="mt-3 max-w-md space-y-3">
    <input type="hidden" name="request_id" value={state.requestId} /><input type="hidden" name="record_id" value={base?.id ?? ""} />
    <input type="hidden" name="expected_version" value={base?.version ?? 0} /><input type="hidden" name="report_month" value={reportMonth} /><input type="hidden" name="manager_label" value="" />
    <label className="block"><span className={fieldLabelCls}>План отдела — количество продаж</span><input name="target_count" type="number" required min="0" max="1000000" value={count} onChange={e => setCount(e.target.value)} className={`${inputCls} min-h-11 w-full`} /></label>
    <label className="block"><span className={fieldLabelCls}>Причина</span><input name="reason" value={reason} onChange={e => setReason(e.target.value)} required maxLength={1000} className={`${inputCls} min-h-11 w-full`} /></label>
    {status !== "idle" ? <p role={status === "saved" ? "status" : "alert"} className="t-body-compact">{MESSAGES[status]}</p> : null}
    {readUnavailable ? <p role="alert" className="t-body-compact">Актуальный план недоступен. Ваш ввод сохранён; отправка остановлена.</p> : null}
    {changed || status === "stale" || status === "unavailable" || readUnavailable ? <div className="space-y-2">
      {!readUnavailable ? <p className="t-body-compact">Текущий план: {current?.targetCount ?? "не задан"}. Ваш ввод сохранён.</p> : null}
      <button type="button" className={`${btnGhostCls} min-h-11`} disabled={pending} onClick={() => router.refresh()}>Проверить актуальный план</button><button type="button" disabled={!changed || pending || readUnavailable} className={`${btnGhostCls} min-h-11`} onClick={() => { setBase(current); setCount(current ? String(current.targetCount) : ""); }}>Загрузить актуальное значение вместо моего ввода</button></div> : null}
    {/* Тёмная нейтральная: сплошной красный отчёта — «Добавить продажу» (Э4). */}
    <button disabled={pending || readUnavailable || changed || status === "saved" || status === "stale"} className={QUEUE_CONFIRM}>{pending ? "Сохраняем…" : "Сохранить план"}</button>
  </form>;
}

export function SalesRegisterImport({ requestId, readUnavailable = false }: { requestId: string; readUnavailable?: boolean }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [state, action, pending] = useActionState(async (previous: Awaited<ReturnType<typeof importSalesRegisterAction>>, form: FormData) => {
    if (readUnavailable) return { ...previous, status: "unavailable" as const };
    if (file) form.set("import_file", file);
    return importSalesRegisterAction(previous, form);
  }, { status: "idle", requestId, recordId: null, leadId: null, importResult: null } as Awaited<ReturnType<typeof importSalesRegisterAction>>);
  return <form action={action} aria-busy={pending} className="mt-3 max-w-xl space-y-3">
    <input type="hidden" name="request_id" value={state.requestId} />
    <p className="t-body-compact text-fg-3">Однократная загрузка подготовленной копии. Повтор не добавляет дубли и не заменяет исправления сотрудников.</p>
    <label className="block"><span className={fieldLabelCls}>Подготовленный файл переноса (.json)</span><input type="file" accept=".json,application/json" onChange={e => setFile(e.target.files?.[0] ?? null)} disabled={pending || readUnavailable || state.status === "saved"} className="t-body-compact min-h-11 max-w-full" /></label>
    {file ? <p className="break-words t-meta text-fg-3">Выбран: {file.name}</p> : null}
    {state.status !== "idle" ? <p role={state.status === "saved" ? "status" : "alert"} className="t-body-compact">{MESSAGES[state.status]}</p> : null}
    {state.importResult ? <div role="status" className="space-y-2 t-body-compact"><p>Добавлено записей: {state.importResult.inserted}. Уже были перенесены: {state.importResult.skipped}. Добавлено планов: {state.importResult.targetsInserted}.</p>
      {state.importResult.mismatches || state.importResult.targetsMismatched ? <p>Есть расхождения с ранее перенесёнными данными: записи — {state.importResult.mismatches}, планы — {state.importResult.targetsMismatched}. Существующие данные не перезаписаны.</p> : null}</div> : null}
    {readUnavailable ? <div className="space-y-2"><p role="alert" className="t-body-compact">{file ? "Перенос временно недоступен. Выбранный файл сохранён; отправка остановлена." : "Перенос временно недоступен. Проверьте доступ перед выбором файла."}</p><button type="button" disabled={pending} className={`${btnGhostCls} min-h-11`} onClick={() => router.refresh()}>Проверить доступ к переносу</button></div> : null}
    <button disabled={!file || pending || readUnavailable || state.status === "saved"} className={`${btnCls} min-h-11`}>{pending ? "Переносим записи…" : "Перенести записи в CRM"}</button>
  </form>;
}
