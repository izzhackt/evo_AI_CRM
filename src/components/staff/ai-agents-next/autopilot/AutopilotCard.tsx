import Link from "next/link";

import { DetailSheet, KeyFacts, WidgetCard } from "@/components/kit";
import { Button } from "@/components/ui/button";
import type { AiAgentAutopilotKey, AutopilotView } from "@/lib/ai-agents/autopilot";
import { aiAgentHref } from "@/lib/v3/ai-agents-view";

import { AutopilotMode } from "./AutopilotMode";
import { AutopilotRows } from "./AutopilotRows";

const SHOWN = 5;
const NOTE = {
  off: "Выключен: сам ничего не делает.",
  dry_run: "Вхолостую: раз в день записывает, что сделал бы, и ничего не меняет.",
  on: "Включён: раз в день с 10:00 до 19:00, кроме воскресенья.",
} as const;
const NEXT_TITLE = { off: "Что сделал бы сейчас", dry_run: "Что сделал бы сейчас", on: "На очереди" } as const;
// Цифры дня: во «вхолостую» это то, что сделал бы.
const DONE_LABELS = ["Напоминаний за сутки", "Задач за сутки", "Предложений за сутки"] as const;
const DRY_LABELS = ["Напоминаний вхолостую", "Задач вхолостую", "Предложений вхолостую"] as const;
const HELP = "Напоминает студентам о документах, ставит задачи кураторам и предлагает следующий этап. Подачу в вуз, оплату, визу и отмену делают только люди.";

/** Карточка «Авторежим» на «Обзоре» куратора: что делает сам, что ждёт человека, что сделал за сутки и что сделает сейчас. */
export function AutopilotCard({ agentKey, view, canEdit, agentEnabled }: Readonly<{ agentKey: AiAgentAutopilotKey; view: AutopilotView; canEdit: boolean; agentEnabled: boolean }>) {
  const { today, waiting, next, log } = view;
  const waits = [
    waiting.drafts > 0 ? <Link key="d" href={aiAgentHref(agentKey, { tab: "drafts" })} className="underline underline-offset-4">черновики: {waiting.drafts}</Link> : null,
    waiting.proposals > 0 ? <span key="p">предложения в делах: {waiting.proposals}</span> : null,
    waiting.tasks > 0 ? <Link key="t" href="/tasks" className="underline underline-offset-4">задачи: {waiting.tasks}</Link> : null,
  ].filter(Boolean);
  const sheets = next.length > SHOWN || log.length > 0;
  const [reminders, tasks, proposals] = view.mode === "dry_run" ? DRY_LABELS : DONE_LABELS;
  return (
    <div data-testid="v3-aia-autopilot">
      <WidgetCard title="Авторежим" help={HELP} actions={<AutopilotMode agentKey={agentKey} mode={view.mode} canEdit={canEdit} />}
        footer={sheets ? (
          <div className="flex flex-wrap gap-2">
            {next.length > SHOWN ? <DetailSheet title={NEXT_TITLE[view.mode]} trigger={<Button variant="outline">Все дела <span className="tabular-nums text-fg-3">{next.length}</span></Button>}><AutopilotRows rows={next} /></DetailSheet> : null}
            {log.length > 0 ? <DetailSheet title="Журнал за сутки" trigger={<Button variant="outline">Журнал <span className="tabular-nums text-fg-3">{log.length}</span></Button>}><AutopilotRows rows={log} journal /></DetailSheet> : null}
          </div>
        ) : undefined}>
        <div className="grid gap-3">
          <p className="t-body-compact text-fg-2" data-testid="v3-aia-autopilot-note">{NOTE[view.mode]}</p>
          {view.mode !== "off" && !agentEnabled ? <p className="t-meta text-warn">Агент выключен — авторежим не работает.</p> : null}
          <KeyFacts facts={[
            { label: reminders, value: today.messages },
            { label: tasks, value: today.tasks },
            { label: proposals, value: today.proposals },
            { label: "Пропущено", value: today.skipped },
          ]} />
          {waits.length > 0 ? <p className="t-body-compact text-fg" data-testid="v3-aia-autopilot-waiting">Ждёт человека: {waits.map((item, index) => <span key={index}>{index > 0 ? " · " : ""}{item}</span>)}</p> : null}
          <div>
            <h3 className="t-caption text-fg-3">{NEXT_TITLE[view.mode]}</h3>
            {next.length > 0 ? <AutopilotRows rows={next.slice(0, SHOWN)} /> : <p className="t-body-compact text-fg-2">Сейчас делать нечего.</p>}
          </div>
        </div>
      </WidgetCard>
    </div>
  );
}
