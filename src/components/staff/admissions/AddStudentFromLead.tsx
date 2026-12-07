"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useImperativeHandle, useRef, useState, useTransition, type Ref } from "react";

import { Icon } from "@/components/icons";
import { createAdmissionsCaseFromLeadAction, searchAdmissionsLeadsAction } from "@/lib/admissions-direct-student-actions";
import { admissionsDirectCaseHref } from "@/lib/admissions-direct-student-contract";
import {
  ADMISSIONS_LEAD_QUERY_MAX,
  ADMISSIONS_LEAD_QUERY_MIN,
  admissionsFromLeadMessage,
  admissionsLeadCountry,
  type AdmissionsFromLeadResult,
  type AdmissionsLeadPick,
} from "@/lib/admissions-from-lead-contract";
import { admissionsPipelineDirectionOfCountry, entryStage } from "@/lib/admissions-pipeline-steps";

import { QUEUE_CONFIRM, QUEUE_FIELD, QUEUE_SECONDARY } from "../queue/queue-buttons";
import { ADD_STUDENT_DRAWER_CLS, type AddStudentCuratorChoice, type AddStudentDrawerHandle } from "./AddStudentDrawer";
import { TEXT_ACTION } from "./AddStudentFields";
import { AddStudentLeadResults, caseHref } from "./AddStudentLeadResults";
import { AddStudentPickedLead } from "./AddStudentPickedLead";

type SearchStatus = "idle" | "pending" | "ready" | "forbidden" | "unavailable";

/**
 * «Добавить студента» → «Из лидов» (миграция 410, решения владельца 08.12.2026). Сотрудник находит лид по имени или
 * телефону, выбирает его, проверяет страну и куратора и создаёт дело: передача из продаж срабатывает сама (лид
 * становится «Переданы»). Продажа не записана — предупреждение над кнопкой, но создать можно. У лида с делом —
 * «Открыть дело». Ключ запроса живёт с выбранным лидом: повтор после «не подтверждено» безопасен.
 */
export function AddStudentFromLead({ curator, handle, returnFocusId }: Readonly<{
  curator: AddStudentCuratorChoice; handle: Ref<AddStudentDrawerHandle>; returnFocusId: string;
}>) {
  const router = useRouter();
  const headingId = useId();
  const searchId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const generation = useRef(0);
  const [query, setQuery] = useState("");
  const [leads, setLeads] = useState<readonly AdmissionsLeadPick[]>([]);
  const [status, setStatus] = useState<SearchStatus>("idle");
  const [, startSearch] = useTransition();
  const [picked, setPicked] = useState<AdmissionsLeadPick | null>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [country, setCountry] = useState("");
  const [curatorId, setCuratorId] = useState(() => curator.kind === "self" ? curator.membershipId
    : curator.withoutCurator ? "" : curator.options[0]?.membershipId ?? "");
  const [result, setResult] = useState<AdmissionsFromLeadResult | null>(null);
  const [pending, setPending] = useState(false);

  useImperativeHandle(handle, () => ({
    open: () => {
      const dialog = dialogRef.current;
      if (!dialog || dialog.open) return;
      dialog.showModal();
      document.getElementById(searchId)?.focus();
    },
  }), [searchId]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onClose = () => document.getElementById(returnFocusId)?.focus();
    dialog.addEventListener("close", onClose);
    return () => dialog.removeEventListener("close", onClose);
  }, [returnFocusId]);

  const search = (value: string) => {
    setQuery(value);
    const trimmed = value.trim();
    const gen = ++generation.current;
    if (trimmed.length < ADMISSIONS_LEAD_QUERY_MIN) { setLeads([]); setStatus("idle"); return; }
    setStatus("pending");
    startSearch(async () => {
      const answer = await searchAdmissionsLeadsAction(trimmed).catch(() => ({ status: "unavailable" as const }));
      if (gen !== generation.current) return;
      setLeads(answer.status === "ready" ? answer.leads : []);
      setStatus(answer.status);
    });
  };
  const pick = (lead: AdmissionsLeadPick | null) => {
    setPicked(lead);
    setResult(null);
    setRequestId(crypto.randomUUID());
    setCountry(lead ? admissionsLeadCountry(lead.direction) : "");
    if (!lead) requestAnimationFrame(() => document.getElementById(searchId)?.focus());
  };

  const submit = async () => {
    if (!picked || pending || country === "") return;
    setPending(true);
    setResult(null);
    const answer = await createAdmissionsCaseFromLeadAction({
      requestId, leadId: picked.leadId,
      payload: {
        country, pipelineStage: entryStage(admissionsPipelineDirectionOfCountry(country)),
        ...(curatorId !== "" ? { curatorMembershipId: curatorId } : {}),
      },
    }).catch((): AdmissionsFromLeadResult => ({ status: "unavailable" }));
    setResult(answer);
    if (answer.status === "saved") { router.push(admissionsDirectCaseHref(answer)); return; }
    setPending(false);
  };
  const saved = result?.status === "saved";

  return (
    <dialog ref={dialogRef} aria-labelledby={headingId} data-testid="v3-admissions-add-from-lead-drawer" className={ADD_STUDENT_DRAWER_CLS}>
      <div className="flex min-h-full flex-col">
        <div className="sticky top-0 z-10 flex min-h-16 items-center gap-3 border-b border-border bg-surface ps-4 pe-2">
          <h2 id={headingId} className="t-section min-w-0 flex-1 truncate text-fg">Студент из лидов</h2>
          <button type="button" onClick={() => dialogRef.current?.close()} aria-label="Закрыть"
            className="flex size-11 shrink-0 items-center justify-center rounded-nav text-fg-2 hover:bg-surface-2 hover:text-fg">
            <Icon name="x" size={20} />
          </button>
        </div>

        <div className="min-w-0 flex-1 space-y-3 p-4">
          {picked ? (
            <AddStudentPickedLead lead={picked} curator={curator} country={country} onCountry={setCountry}
              curatorId={curatorId} onCurator={setCuratorId} disabled={pending || saved} onBack={() => pick(null)} />
          ) : <>
            <label htmlFor={searchId} className="block t-label text-fg">Имя или телефон лида</label>
            <input id={searchId} type="search" autoComplete="off" maxLength={ADMISSIONS_LEAD_QUERY_MAX} value={query}
              onChange={(event) => search(event.target.value)} placeholder="Имя или номер телефона"
              className={QUEUE_FIELD} data-testid="v3-add-student-lead-search" />
            <div aria-live="polite">
              {status === "pending" ? <p className="t-meta text-fg-2">Ищем…</p> : null}
              {status === "ready" && leads.length === 0 ? <p className="t-meta text-fg-2">Открытых лидов не найдено.</p> : null}
              {status === "unavailable" ? <p className="t-meta text-danger">Поиск недоступен. Повторите.</p> : null}
              {status === "forbidden" ? <p className="t-meta text-danger">Нет права добавлять студентов.</p> : null}
            </div>
            {status === "ready" && leads.length > 0 ? <AddStudentLeadResults leads={leads} onPick={pick} /> : null}
          </>}
        </div>

        <div className="sticky bottom-0 z-10 space-y-2 border-t border-border bg-surface p-4">
          {picked && !picked.saleRecorded && !result ? (
            <p className="flex items-start gap-2 t-body-compact text-warn" data-testid="v3-add-student-no-sale">
              <Icon name="alert" size={16} className="mt-0.5 shrink-0" />
              Продажа не записана: нет подтверждённого договора, оплаты или записи в «Отчёте продаж». Дело создать можно.
            </p>
          ) : null}
          {result ? (
            <div>
              <p role={saved ? "status" : "alert"} className={`t-body-compact ${saved ? "text-fg-2" : "text-danger"}`}>
                {admissionsFromLeadMessage(result)}
              </p>
              {result.status === "case_exists" && result.studentCaseId
                ? <Link href={caseHref(result.studentCaseId)} className={TEXT_ACTION}>Открыть дело</Link> : null}
            </div>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => dialogRef.current?.close()} className={QUEUE_SECONDARY}>Отмена</button>
            {picked ? (
              <button type="button" onClick={submit} className={QUEUE_CONFIRM} disabled={pending || saved || country === ""}
                data-testid="v3-add-student-from-lead-submit">
                {pending || saved ? "Создаём…" : result?.status === "unavailable" ? "Повторить" : "Создать дело"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  );
}
