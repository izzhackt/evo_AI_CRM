import type { ReactNode } from "react";

import type { SalesHandoffAcknowledgement } from "@/lib/platform-handoff-acknowledgement";
import type { PlatformLeadAdmissionsGateSnapshot } from "@/lib/platform-student-handoff";

import type { TaskComposerPageContext } from "../../tasks/task-composer-context";
import type { DueWordView } from "../../queue/due-bucket";
import type { HandoffStripView } from "../handoff-strip-view";
import type { LeadCabinetView } from "../lead-cabinet-view";
import type { ProfileDraft } from "../types";

/**
 * То, из чего собирается карточка лида (26.12.2026, «simple as possible»): слева то, что заполняет менеджер, справа то,
 * что происходило, с одним полем ввода. Готовые узлы и данные из тех же чтений и тех же прав, что и прежний вид.
 */
export type LeadNextSource = Readonly<{
  name: string;
  leadId: string;
  financeStop: string | null;
  /** У заголовка: «Тест», этап, одно действие по состоянию (продажа или дело), «⋯». */
  actions: ReactNode;
  contact: ReactNode;
  /** «Следующий шаг»; после передачи — строка передачи. */
  step: ReactNode;
  handoff: ReactNode;
  /** null — условия продажи не прочитаны. */
  conditions: ProfileDraft["saleConditions"];
  conditionsReadOnly: boolean;
  /** «Сегодня» у даты продажи, пока лид ещё не продан. */
  today: string | null;
  contractHref: string | null;
  owner: ReactNode;
  source: Readonly<{ label: string; arrived: Readonly<{ iso: string; label: string }> | null; channel: ReactNode }>;
  /** Под «Ещё поля»: то, что читается, а не заполняется. */
  facts: Readonly<{
    lastContact: Readonly<{ at: string; label: string; what: string }> | null;
    conversations: readonly Readonly<{ id: string; subject: string; href: string }>[];
    answer: Readonly<{ current: SalesHandoffAcknowledgement["current"] | null; href: string | null }> | null;
  }>;
  /** «Интересует» читается отдельно (`LeadInterestFact`); false — строки нет. */
  hasInterest: boolean;
  /** «Портал студента» (под «⋯», 26.12.2026): слово состояния и блок для боковой панели; «warn» — ждёт решения, кнопка на виду. */
  portal: Readonly<{ word: string; tone: LeadCabinetView["tone"]; content: ReactNode }>;
  /** «Подтвердить оплату» (панель) или ссылка на вкладку «Договор и оплата» у лида с делом. */
  payment: ReactNode;
  feed: Readonly<{
    callsUnavailable: ReactNode;
    composer: ReactNode;
    submissions: ReactNode;
    rows: readonly ReactNode[];
    callsShown: number | null;
    olderHref: string | null;
    latestHref: string | null;
  }>;
  /** Кнопка «Задача» для переключателя под перепиской. */
  task: ReactNode;
  /** Лента с перепиской вместо обычной, когда у лида есть чат; обычная — запасной вид. */
  chat: ((fallback: ReactNode, task: ReactNode) => ReactNode) | null;
}>;

/** Что `leadWorkParts` уже посчитал из прочитанного и что нужно карточке. */
export type LeadCardComputed = Readonly<{
  today: string;
  preview: boolean;
  leadId: string;
  handedOff: boolean;
  canManage: boolean;
  stepEditable: boolean;
  closable: boolean;
  /** «Оформить продажу» или «Открыть дело»; иначе null. */
  primaryLink: ReactNode;
  dialHint: string | null;
  writeHref: string | null;
  taskContext: TaskComposerPageContext | null;
  taskCaseId: string | null;
  leadTaskAllowed: boolean;
  taskLabel: string;
  strip: HandoffStripView | null;
  stripClosed: boolean;
  stage: ReactNode;
  /** Первый этап без ответственного: вместо выбора этапа — «Неразобранное». */
  unsorted: boolean;
  nextStep: ReactNode;
  dueDate: string | null;
  dueWord: DueWordView | null;
  openTask: Readonly<{ id: string; title: string }> | null;
  openTaskCount: number;
  handoffEmpty: boolean;
  gate: PlatformLeadAdmissionsGateSnapshot;
  gateForms: boolean;
  handoffEdit: Readonly<{ href: string; label: string; ariaLabel: string }> | null;
  cabinet: LeadCabinetView;
  conditions: ProfileDraft["saleConditions"];
  conditionsReadOnly: boolean;
  toSell: boolean;
  lastContact: Readonly<{ at: string; what: string }> | null;
  conversations: readonly Readonly<{ conversationId: string; subject: string }>[];
  answer: LeadNextSource["facts"]["answer"];
  arrivedDay: string | null;
  composer: ReactNode;
  feedRows: readonly ReactNode[];
  callsUnavailable: ReactNode;
}>;
