/**
 * «Добавить студента» → «Из лидов» (миграция 412, решения владельца 08.12.2026): контракт без сервера и React.
 *
 * Поиск (`admissions_lead_pick_v1`) отдаёт открытые лиды; строка разбирается терпимо: лишние ключи не мешают,
 * строка без обязательного поля пропускается. Команда (`create_admissions_case_from_lead_v1`) принимает только
 * страну, куратора и этап: имя, телефон и продажник берутся у лида в базе.
 */
import { PLATFORM_APPLICATION_COUNTRIES } from "./platform-application-contract.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Длина запроса поиска: короче — список пуст, длиннее — база откажет. */
export const ADMISSIONS_LEAD_QUERY_MIN = 2;
export const ADMISSIONS_LEAD_QUERY_MAX = 100;

export type AdmissionsLeadPick = Readonly<{
  leadId: string;
  name: string;
  /** Телефон, как его записали продажи. */
  phone: string | null;
  /** Направление интереса лида (`CN`, `MY`, `EU`, …) или ничего. */
  direction: string | null;
  salesOwnerName: string | null;
  /** Договор подтверждён, первая оплата получена или продажа есть в «Отчёте продаж». */
  saleRecorded: boolean;
  /** Дело в работе на этом лиде или у этого человека: вместо «Создать дело» — «Открыть дело». */
  studentCaseId: string | null;
}>;

export type AdmissionsLeadSearch =
  | Readonly<{ status: "ready"; leads: readonly AdmissionsLeadPick[] }>
  | Readonly<{ status: "forbidden" | "unavailable" }>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

/** Ответ поиска → строки. Чужая организация или не тот вид ответа — `null`. */
export function parseAdmissionsLeadPicks(data: unknown, organizationId: string): readonly AdmissionsLeadPick[] | null {
  if (!record(data) || data.organization_id !== organizationId || !Array.isArray(data.leads)) return null;
  const leads: AdmissionsLeadPick[] = [];
  for (const row of data.leads) {
    if (!record(row) || typeof row.lead_id !== "string" || !UUID.test(row.lead_id) || text(row.display_name) === null) continue;
    const caseId = typeof row.student_case_id === "string" && UUID.test(row.student_case_id) ? row.student_case_id.toLowerCase() : null;
    leads.push(Object.freeze({
      leadId: row.lead_id.toLowerCase(),
      name: (row.display_name as string).trim(),
      phone: text(row.phone),
      direction: text(row.direction),
      salesOwnerName: text(row.sales_owner_name),
      saleRecorded: row.sale_recorded === true,
      studentCaseId: caseId,
    }));
  }
  return Object.freeze(leads);
}

/** Страна формы по направлению лида: одна страна — она; Европа или ничего — выбрать в форме. */
export function admissionsLeadCountry(direction: string | null): string {
  return direction !== null && direction !== "EU" && (PLATFORM_APPLICATION_COUNTRIES as readonly string[]).includes(direction)
    ? direction : "";
}

export type AdmissionsFromLeadPayload = Readonly<{ country?: string; curatorMembershipId?: string; pipelineStage?: string }>;

/** Строгая запись: только эти три ключа, страна из списка, куратор — uuid, этап — ключ. Иначе `null`. */
export function parseAdmissionsFromLeadPayload(input: unknown): AdmissionsFromLeadPayload | null {
  if (!record(input)) return null;
  const allowed = new Set(["country", "curatorMembershipId", "pipelineStage"]);
  if (Object.keys(input).some((key) => !allowed.has(key))) return null;
  const { country, curatorMembershipId, pipelineStage } = input;
  if (country !== undefined && (typeof country !== "string" || !(PLATFORM_APPLICATION_COUNTRIES as readonly string[]).includes(country))) return null;
  if (curatorMembershipId !== undefined && (typeof curatorMembershipId !== "string" || !UUID.test(curatorMembershipId))) return null;
  if (pipelineStage !== undefined && (typeof pipelineStage !== "string" || !/^[a-z][a-z_]{1,39}$/u.test(pipelineStage))) return null;
  return Object.freeze({
    ...(country !== undefined ? { country } : {}),
    ...(curatorMembershipId !== undefined ? { curatorMembershipId: curatorMembershipId.toLowerCase() } : {}),
    ...(pipelineStage !== undefined ? { pipelineStage } : {}),
  });
}

export type AdmissionsFromLeadResult =
  | Readonly<{ status: "saved"; studentCaseId: string; state: "active" | "pending" }>
  | Readonly<{ status: "case_exists"; studentCaseId: string | null }>
  | Readonly<{ status: "lead_unavailable" | "forbidden" | "curator_forbidden" | "invalid" | "request_conflict" | "unavailable" }>;

/** Слова ответа команды. Без кодов; что делать дальше — в самой фразе. */
export function admissionsFromLeadMessage(result: AdmissionsFromLeadResult): string {
  switch (result.status) {
    case "saved": return result.state === "active" ? "Дело создано. Открываем его." : "Дело создано и ждёт куратора. Открываем «Ждут куратора».";
    case "case_exists": return "У этого человека уже есть дело.";
    case "lead_unavailable": return "Лид закрыт или удалён. Обновите поиск.";
    case "forbidden": return "Нет права добавлять студентов. Если оно должно быть, попросите администратора проверить вашу роль.";
    case "curator_forbidden": return "Этого куратора вы назначить не можете. Выберите другого.";
    case "invalid": return "Проверьте страну и куратора и повторите.";
    case "request_conflict": return "Этот запрос уже использован с другими данными. Закройте панель и выберите лид снова.";
    case "unavailable": return "Создание не подтверждено. Безопасно повторите.";
  }
}
