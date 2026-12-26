import Link from "next/link";

import { Button } from "@/components/ui/button";
import { staffHasPermission, staffPresentationCan } from "@/lib/platform-access";
import { buildV3InboxHref } from "@/lib/v3/inbox-href";
import { sourceUnderLabel } from "@/lib/v3/wording";

import { LeadTestBadge } from "../../LeadTestBadge";
import { TaskComposerDialog } from "../../tasks/TaskComposerDialog";
import { TaskComposerContextMark } from "../../tasks/task-composer-context";
import { LeadCabinet } from "../LeadCabinet";
import { LeadTestToggle } from "../LeadTestToggle";
import { HandoffGateForms, HandoffStripBlock } from "../ProfileSalesTransition";
import { leadDay, leadMoment } from "../lead-work-view";
import type { LeadWorkPartsInput } from "../LeadWorkParts";
import { LeadContact } from "./LeadContact";
import { LeadMenu } from "./LeadMenu";
import { LeadOwnerField } from "./LeadOwnerField";
import { LeadSheet } from "./LeadSheet";
import { LeadStageSelect } from "./LeadStageSelect";
import { LeadStepField } from "./LeadStepField";
import type { LeadCardComputed, LeadNextSource } from "./lead-card-types";

/** «Задача» — такой же кнопкой, как «Заметка» чата (`InboxNoteToggle`). */
const TASK_BUTTON = "inline-flex h-11 shrink-0 items-center rounded-ctl px-2 t-label text-fg-2 hover:bg-surface-2 hover:text-fg";

/** Узлы новой карточки лида из уже посчитанного: чтений и новых прав здесь нет. */
export function leadCardSource(input: LeadWorkPartsInput, c: LeadCardComputed): LeadNextSource {
  const { actor, profile, draft, sales } = input;
  const task = c.taskContext ? (
    <TaskComposerDialog
      actor={actor} actorMembershipId={actor.membershipId} day={c.today}
      staffAllowed={c.leadTaskAllowed} caseAllowed={Boolean(c.taskCaseId)}
      initialCase={c.taskContext.case ?? null}
      sourceLeadId={c.taskContext.lead?.id} sourceLeadVersion={c.taskContext.lead?.version} sourceLeadName={c.taskContext.lead?.name ?? null}
      triggerClassName={TASK_BUTTON} triggerTitle={c.taskLabel} triggerTestId="v3-lead-task"
      triggerChildren={<>Задача<span className="sr-only"> {c.taskCaseId ? "по делу" : "по лиду"}</span></>}
    />
  ) : null;
  const portal = {
    word: c.cabinet.word,
    tone: c.cabinet.tone,
    content: (
      <LeadCabinet view={c.cabinet} application={draft.studentApplication} requestId={input.requestIds.platformAccess} leadId={c.leadId}
        caseLink={staffPresentationCan(actor, "admissions.read")} bare />
    ),
  };
  const paymentLabel = !c.gate.contractConfirmed && c.gate.canConfirmContract ? "Подтвердить договор и оплату"
    : c.gate.contractConfirmed && !c.gate.firstPaymentReceivedDate ? "Подтвердить оплату" : "Исключение по передаче";
  const stageTitle = c.strip?.stageTitle ?? input.stages.find((entry) => entry.key === sales.lead.stageKey)?.title ?? "Этап";

  return {
    name: profile.person,
    leadId: c.leadId,
    financeStop: profile.financeStop,
    actions: (
      <div className="flex flex-wrap items-center justify-end gap-2" data-testid="v3-lead-actions">
        {input.isTest === true ? <LeadTestBadge /> : null}
        {c.stepEditable && !c.stripClosed
          ? <LeadStageSelect lead={sales.lead} stages={input.stages} stageTitle={stageTitle} />
          : <div className="flex min-h-11 items-center">{c.stage}</div>}
        {c.primaryLink}
        <LeadMenu
          portal={portal}
          close={c.closable && !sales.handoff.handedOffAt ? { leadId: c.leadId, name: profile.person, expectedVersion: sales.lead.workflowVersion } : null}
          test={typeof input.isTest === "boolean" && c.canManage
            ? <LeadTestToggle leadId={c.leadId} initialIsTest={input.isTest} requestId={input.requestIds.testFlag} readOnly={false} /> : null}
        />
        {/* «Создать задачу» меню и Ctrl+K на этой странице — с тем же лидом или делом. */}
        {c.taskContext ? <TaskComposerContextMark value={c.taskContext} /> : null}
      </div>
    ),
    contact: (
      <LeadContact leadId={c.leadId} phone={profile.phone || null} email={profile.email || null}
        dial={input.dial?.status === "ready" && !c.preview ? { mapped: input.dial.mapped } : null}
        dialHint={c.dialHint} writeHref={input.chat ? null : c.writeHref} editable={c.canManage} />
    ),
    step: c.handedOff ? c.nextStep : (
      <LeadStepField lead={sales.lead} editable={c.stepEditable}
        dueLabel={c.dueDate ? leadDay(c.dueDate, c.today) : null} dueWord={c.dueWord}
        openTask={c.openTask ? { href: `/tasks?task=${encodeURIComponent(c.openTask.id)}`, title: c.openTask.title, more: c.openTaskCount - 1 } : null} />
    ),
    handoff: (
      <section aria-label="Передача" className="@container grid min-w-0 gap-2" data-testid="v3-lead-handoff">
        <h2 className="t-caption text-fg-2">Передача</h2>
        {c.handoffEmpty
          ? <p className="t-body-compact text-fg-2" data-testid="v3-handoff-empty">договор и первый платёж не подтверждены</p>
          : <HandoffStripBlock gate={c.gate} view={c.strip} className="space-y-3" summary={!c.handedOff} />}
      </section>
    ),
    conditions: c.conditions,
    conditionsReadOnly: c.conditionsReadOnly,
    today: c.toSell ? c.today : null,
    contractHref: c.conditions && !c.conditionsReadOnly ? `/profile/contract?id=${c.leadId}` : null,
    owner: (
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2" data-testid="v3-lead-owner-row">
        <span className="t-caption text-fg-2">Ведёт</span>
        <LeadOwnerField lead={sales.lead} options={c.stepEditable && staffHasPermission(actor, "lead.sales.owner.assign") ? input.ownerOptions : null} />
      </div>
    ),
    source: {
      label: sourceUnderLabel(profile.source) ?? "неизвестно",
      arrived: sales.leadCreatedAt && c.arrivedDay ? { iso: sales.leadCreatedAt, label: c.arrivedDay } : null,
      channel: input.channel ?? null,
    },
    facts: {
      lastContact: c.lastContact ? { at: c.lastContact.at, label: leadMoment(c.lastContact.at, input.now), what: c.lastContact.what } : null,
      conversations: c.conversations.map((conversation) => ({
        id: conversation.conversationId,
        subject: conversation.subject,
        href: buildV3InboxHref({ conversationId: conversation.conversationId, filters: { query: null, sort: "newest" } }),
      })),
      answer: c.answer,
    },
    hasInterest: Boolean(input.interest),
    portal,
    // У лида без дела вкладки «Договор и оплата» нет: подтверждение вручную живёт в панели рядом с «Договор».
    payment: !profile.student && c.gateForms ? (
      <LeadSheet trigger={paymentLabel} title="Подтверждение вручную" testId="v3-lead-payment">
        <p className="mb-3 t-body-compact text-fg-2">Для передачи в поступление нужны договор и первый платёж. Подтвердите их здесь, если их нет ни в деле, ни в отчёте продаж.</p>
        <HandoffGateForms actor={actor} gate={c.gate} requestIds={input.requestIds} bare />
      </LeadSheet>
    ) : c.handoffEdit ? (
      <Button asChild variant="ghost"><Link href={c.handoffEdit.href} data-testid="v3-handoff-edit">{c.handoffEdit.ariaLabel}</Link></Button>
    ) : null,
    feed: {
      callsUnavailable: c.callsUnavailable,
      composer: c.composer || task ? (
        <div className="grid gap-1" data-testid="v3-lead-composer">
          {c.composer}
          {task ? <div className="flex">{task}</div> : null}
        </div>
      ) : null,
      submissions: input.submissions,
      rows: c.feedRows,
      callsShown: input.calls?.status === "ready" && input.calls.hasMore ? input.calls.calls.length : null,
      olderHref: input.notesOlderHref,
      latestHref: input.notesLatestHref,
    },
    task,
    chat: input.chat ?? null,
  };
}
