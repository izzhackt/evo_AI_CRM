import "server-only";
import { staffPresentationCan } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth";
import { createSupabaseServerClient } from "../supabase/server";
import { isTechnicalStudentEmail, studentCaseRefusal, studentSignInInstant, type StudentCaseCabinet } from "../student-account-contract";

/**
 * Дело лида, в котором живёт кабинет студента (ряд «Кабинет студента»): отдельное чтение для карточки лида. У лидов с
 * сайта и из WhatsApp своей анкеты платформы нет, поэтому `loadStudentApplicationForLead` для них всегда null; по этому
 * чтению карточка после перезагрузки показывает «Кабинет студента — в деле» со ссылкой на дело.
 */
export type LeadCabinetCase = Readonly<{
  studentCaseId: string;
  state: "pending" | "active" | "closed";
}>;

const CASE_STATES = ["pending", "active", "closed"] as const;

function isCaseState(value: unknown): value is LeadCabinetCase["state"] {
  return typeof value === "string" && (CASE_STATES as readonly string[]).includes(value);
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export async function readLeadCabinetCase(actor: ActivePlatformActor, leadId: string): Promise<LeadCabinetCase | null> {
  if (!staffPresentationCan(actor, "sales.read")) throw new Error("Lead cabinet case unavailable.");
  const { data, error } = await (await createSupabaseServerClient()).schema("platform").rpc("staff_lead_cabinet_case_v1", {
    p_organization_id: actor.organizationId, p_lead_id: leadId,
  });
  if (error) throw new Error("Lead cabinet case unavailable.");
  if (data === null) return null;
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Lead cabinet case unavailable.");
  const row = data as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== "state,student_case_id" || !isUuid(row.student_case_id) || !isCaseState(row.state)) {
    throw new Error("Lead cabinet case unavailable.");
  }
  return { studentCaseId: row.student_case_id, state: row.state };
}

/**
 * Кабинет у дела (343) для Admin и куратора этого дела (363): «open» — студент привязан и кабинет открыт (то же правило,
 * что у 328/329/338), «bound» — привязан приглашением и ждёт анкету, «none» — студента нет; refusal — почему кабинет
 * здесь не открыть. Права проверяет база; null — не прочитано, тогда в карточке ничего нового не показываем.
 * С 344 — ещё логин студента или его почта: видно, чем студент входит, рядом со «Сбросить пароль» (с 374 и у куратора).
 * С 388 — ещё `lastSignInAt`: когда студент последний раз входил (null — ни разу; поля нет — не прочитано, база без 388).
 */
export async function readStudentCaseCabinet(actor: ActivePlatformActor, studentCaseId: string): Promise<StudentCaseCabinet | null> {
  const client = await createSupabaseServerClient();
  const { data, error } = await client.schema("platform").rpc("staff_student_case_cabinet_v1", {
    p_organization_id: actor.organizationId, p_student_case_id: studentCaseId,
  });
  if (error || typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const { state, refusal, login, email, last_sign_in_at: lastSignIn } = data as Record<string, unknown>;
  if (state !== "open" && state !== "bound" && state !== "none") return null;
  const signedInAt = studentSignInInstant(lastSignIn);
  return {
    state, refusal: studentCaseRefusal(refusal), login: typeof login === "string" ? login : null,
    email: typeof email === "string" && !isTechnicalStudentEmail(email) ? email : null,
    ...(signedInAt === undefined ? {} : { lastSignInAt: signedInAt }),
  };
}
