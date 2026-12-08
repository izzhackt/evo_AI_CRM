import type { ReactNode } from "react";

import { KeyFacts, type KeyFact } from "@/components/kit/KeyFacts";

import { CaseCabinetCard } from "../CaseCabinetCard";
import { CaseTaskList } from "../CaseTaskList";
import { caseFactValues, type CaseOverviewInput } from "../CaseOverview";
import { CASE_FACTS_ID } from "../case-work-view";
import { CaseTags } from "../CaseTags";
import { shortPersonName } from "../../queue/person-name";
import { CaseProgressCard } from "./CaseProgressCard";
import { NamedCard } from "./NamedCard";

type Values = ReturnType<typeof caseFactValues>;
type Props = Readonly<{ input: CaseOverviewInput; values: Values }>;

/**
 * «Задачи»: открытые задачи дела строками «Задач» (выполнение на месте, перенос, передача) - те же команды и права.
 * Один исполнитель у всех задач (обычно куратор) назван один раз над списком, а не в каждой строке (08.12.2026).
 */
function TasksCard({ input }: Readonly<{ input: CaseOverviewInput }>) {
  const { work } = input;
  const tasks = work.tasks.kind === "ready" ? work.tasks.tasks : [];
  const assignee = tasks.length > 0 && tasks.every((task) => task.assigneeMembershipId === tasks[0].assigneeMembershipId)
    ? tasks[0].assigneeDisplayName : null;
  return (
    <NamedCard
      title="Задачи"
      id="case-tasks"
      titleId="case-tasks-title"
      testId="v3-case-tasks-part"
      count={work.tasks.kind === "ready" ? work.tasks.tasks.length : null}
      actions={assignee ? (
        <span className="t-body-compact text-fg-2" title={assignee} data-testid="v3-case-tasks-assignee">
          {tasks.length > 1 ? "все у " : "у "}{shortPersonName(assignee)}
        </span>
      ) : undefined}
    >
      {work.tasks.kind === "forbidden" ? (
        <p className="t-body-compact text-fg-2" data-testid="v3-case-tasks-forbidden">Нет доступа к задачам этого дела.</p>
      ) : work.tasks.kind === "unavailable" ? (
        <p role="alert" className="t-body-compact text-danger">Не удалось загрузить задачи. Обновите страницу, чтобы повторить.</p>
      ) : work.tasks.tasks.length === 0 ? (
        <p className="t-body-compact text-fg-3">Открытых задач нет.</p>
      ) : (
        <CaseTaskList tasks={work.tasks.tasks} permissions={input.taskPermissions} nowIso={work.nowIso} showAssignee={assignee === null} />
      )}
    </NamedCard>
  );
}

/**
 * «Сведения» справа: люди и студент - куратор и направление (со сменой - прежние действия), кто передал, продажа, приём дела,
 * контакты, ИИ-помощники, теги. Документы, заявки, оплата и переписка с 08.12.2026 - в «Ходе дела» слева, под задачами.
 * Кабинет студента — своя карточка над «Сведениями».
 */
function FactsCard({ input, values }: Props) {
  const facts: KeyFact[] = [
    { label: "Куратор", value: values.curator },
    { label: "Направление", value: values.direction },
    { label: "Передал", value: values.handedOff },
    { label: "Менеджер продаж", value: values.sales },
    { label: "Приём дела", value: values.reception },
    { label: "Контакты", value: values.contacts },
    { label: "ИИ-помощники", value: values.aiConsent },
    ...(input.tags ? [{ label: "Теги", value: <CaseTags input={input.tags} requestIds={input.tags.requestIds} /> }] : []),
  ];
  return (
    <NamedCard title="Сведения" id={CASE_FACTS_ID} testId="v3-case-facts">
      <KeyFacts facts={facts} columns={1} className="gap-y-4" />
    </NamedCard>
  );
}

/**
 * «Обзор» дела в «Новом виде». От 1280 px слева работа - «Задачи», «Ход дела» (08.12.2026) и свёрнутая «Анкета» (`footer`,
 * её собирает `Profile`); справа карточка «Кабинет студента» (03.12.2026) и «Сведения». На телефоне - тем же порядком.
 * Заметки и события дела - во вкладке «История» (решение владельца 03.12.2026: «Ленты» на «Обзоре» нет).
 */
export function CaseNextOverview({ input, values, footer = null }: Props & Readonly<{ footer?: ReactNode }>) {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] xl:grid-rows-[auto_1fr]" data-testid="v3-case-overview">
      <div className="grid min-w-0 grid-cols-1 content-start gap-4 xl:col-start-1 xl:row-start-1">
        <TasksCard input={input} />
        <CaseProgressCard input={input} documents={values.documents} payment={values.payment} chat={values.chat} />
        {footer}
      </div>
      <div className="grid min-w-0 grid-cols-1 content-start gap-4 xl:col-start-2 xl:row-span-2 xl:row-start-1">
        {input.cabinet ? <CaseCabinetCard view={input.cabinet.view} action={input.cabinet.action} /> : null}
        <FactsCard input={input} values={values} />
      </div>
    </div>
  );
}
