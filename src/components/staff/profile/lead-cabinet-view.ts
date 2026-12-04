/**
 * Блок «Кабинет студента» в карточке лида (срез 3 ряда, решение владельца 03.12.2026, docs/PLAN_CHANGES.md): тот же словарь,
 * что у карточки дела. У лида кабинета как такового нет: есть регистрация студента по личной ссылке и дело, в котором кабинет
 * живёт; кабинет с паролем из лида не открывается, его открывают в деле. Состояние считается здесь из уже прочитанного,
 * браузер его не угадывает; новых чтений и команд здесь нет.
 */
import type { StudentApplication } from "../../../lib/student-application-contract.ts";
import { cabinetWords } from "../../../lib/v3/cabinet-wording.ts";

/** Якорь группы «Кабинет студента» у лида (был `portal-access`). */
export const LEAD_CABINET_ID = "lead-cabinet";

export type LeadCabinetState = "none" | "pending" | "rejected" | "approved" | "inCase" | "closed";

export type LeadCabinetInput = Readonly<{
  /** Регистрация студента, связанная с лидом; null — нет или не читается. */
  application: Pick<StudentApplication, "status" | "decisionReason" | "studentCaseId"> | null;
  /** Дело лида: кабинет живёт в нём; null — дела ещё нет. */
  leadCase: Readonly<{ studentCaseId: string; state: "pending" | "active" | "closed" }> | null;
  /** Просмотр роли: решать регистрацию и создавать ссылку нельзя. */
  readOnly: boolean;
  /** Лид, для которого создаётся ссылка регистрации; null — ссылку создать нельзя. */
  leadId: string | null;
}>;

/** Что предложить сотруднику: создать ссылку регистрации, решить регистрацию или ничего. */
export type LeadCabinetAction = "link" | "decide" | null;

export type LeadCabinetView = Readonly<{
  state: LeadCabinetState;
  /** Слово состояния: чип карточки и строка группы «Данные лида». */
  word: string;
  tone: "neutral" | "ok" | "warn";
  /** Строки под словом по порядку. */
  lines: readonly string[];
  action: LeadCabinetAction;
  /** Дело, на карточку кабинета которого ведёт «Открыть дело»; null — ссылки нет. */
  caseId: string | null;
}>;

function view(
  state: LeadCabinetState,
  word: string,
  tone: LeadCabinetView["tone"],
  lines: readonly (string | null)[],
  action: LeadCabinetAction,
  caseId: string | null,
): LeadCabinetView {
  return Object.freeze({
    state, word, tone, lines: Object.freeze(lines.filter((line): line is string => line !== null)), action, caseId,
  });
}

/**
 * Шесть состояний (порядок важен: регистрация, которая ждёт решения, главнее дела):
 *
 * - «Ждёт решения» — студент сам прислал регистрацию: «Одобрить» и «Отклонить» (в режиме просмотра без кнопок);
 * - «Регистрацию отклонили» — причина видна, действий нет;
 * - «Регистрация одобрена» — кабинет студенту открыт, дальше всё в деле;
 * - «Дело создано» и «Дело закрыто» — дело есть без регистрации (прямой студент или передача): кабинет открывают и смотрят в деле;
 * - «Кабинета нет» — ни регистрации, ни дела: «Ссылка для регистрации».
 */
export function leadCabinetView(input: LeadCabinetInput): LeadCabinetView {
  const { application, leadCase, readOnly, leadId } = input;
  const words = cabinetWords.lead;
  if (application?.status === "pending") {
    return view("pending", cabinetWords.state.pending, "warn",
      [readOnly ? words.lines.pendingReadOnly : cabinetWords.lines.pending], readOnly ? null : "decide", null);
  }
  if (application?.status === "rejected") {
    const reason = application.decisionReason?.trim();
    return view("rejected", words.rejected, "neutral", [reason ? words.lines.reason(reason) : null], null, null);
  }
  if (application?.status === "approved") {
    return view("approved", words.approved, "ok", [words.lines.approved], null, application.studentCaseId ?? leadCase?.studentCaseId ?? null);
  }
  if (leadCase) {
    return leadCase.state === "closed"
      ? view("closed", words.closed, "neutral", [words.lines.closed], null, leadCase.studentCaseId)
      : view("inCase", words.inCase, "neutral", [words.lines.inCase], null, leadCase.studentCaseId);
  }
  const canLink = !readOnly && leadId !== null;
  return view("none", cabinetWords.state.none, "neutral", [canLink ? words.lines.none : words.lines.noneReadOnly],
    canLink ? "link" : null, null);
}
