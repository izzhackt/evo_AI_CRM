"use server";

import { revalidatePath } from "next/cache";

import { isStaffPreview, staffHasPermission } from "./platform-access.ts";
import { requirePlatformStaffActor } from "./platform-guards";
import { parseAdmissionsDirectPayload, type AdmissionsDirectResult } from "./admissions-direct-student-contract";
import {
  ADMISSIONS_LEAD_QUERY_MAX,
  ADMISSIONS_LEAD_QUERY_MIN,
  parseAdmissionsFromLeadPayload,
  type AdmissionsFromLeadResult,
  type AdmissionsLeadSearch,
} from "./admissions-from-lead-contract";
import {
  createAdmissionsCaseFromLead,
  createAdmissionsStudentCase,
  searchAdmissionsLeads,
} from "./v3/admissions-direct-student-source";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * «Добавить студента» в «Воронке поступления» (миграция 281). Подсказка права
 * (`case.create.direct`) и просмотр роли отсекают вызов заранее; область
 * куратора, деньги и идемпотентность проверяет команда базы. Повтор с тем же
 * `requestId` и теми же данными возвращает то же дело.
 */
export async function createAdmissionsStudentAction(input: unknown): Promise<AdmissionsDirectResult> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor) || !staffHasPermission(actor, "case.create.direct")) return { status: "forbidden" };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { status: "invalid", field: null };
  const { requestId, payload } = input as Record<string, unknown>;
  if (typeof requestId !== "string" || !UUID_PATTERN.test(requestId) || Object.keys(input).length !== 2) {
    return { status: "invalid", field: null };
  }
  const parsed = parseAdmissionsDirectPayload(payload);
  if (!parsed) return { status: "invalid", field: null };
  try {
    const result = await createAdmissionsStudentCase(actor, requestId, parsed);
    if (result.status === "saved") {
      revalidatePath("/admissions-pipeline");
      revalidatePath("/profile");
    }
    return result;
  } catch {
    return { status: "unavailable" };
  }
}

/** «Из лидов» (миграция 412): поиск лида. Короткий запрос — пустой список без обращения к базе. */
export async function searchAdmissionsLeadsAction(query: unknown): Promise<AdmissionsLeadSearch> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor) || !staffHasPermission(actor, "case.create.direct")) return { status: "forbidden" };
  if (typeof query !== "string") return { status: "unavailable" };
  const trimmed = query.trim();
  if (trimmed.length < ADMISSIONS_LEAD_QUERY_MIN) return { status: "ready", leads: [] };
  if (trimmed.length > ADMISSIONS_LEAD_QUERY_MAX) return { status: "unavailable" };
  try {
    return await searchAdmissionsLeads(actor, trimmed);
  } catch {
    return { status: "unavailable" };
  }
}

/** «Из лидов» (миграция 412): дело на выбранном лиде. Повтор с тем же `requestId` безопасен. */
export async function createAdmissionsCaseFromLeadAction(input: unknown): Promise<AdmissionsFromLeadResult> {
  const actor = await requirePlatformStaffActor();
  if (isStaffPreview(actor) || !staffHasPermission(actor, "case.create.direct")) return { status: "forbidden" };
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { status: "invalid" };
  const { requestId, leadId, payload } = input as Record<string, unknown>;
  if (typeof requestId !== "string" || !UUID_PATTERN.test(requestId) || typeof leadId !== "string"
    || !UUID_PATTERN.test(leadId.toLowerCase()) || Object.keys(input).length !== 3) {
    return { status: "invalid" };
  }
  const parsed = parseAdmissionsFromLeadPayload(payload);
  if (!parsed) return { status: "invalid" };
  try {
    const result = await createAdmissionsCaseFromLead(actor, requestId, leadId.toLowerCase(), parsed);
    if (result.status === "saved") {
      revalidatePath("/admissions-pipeline");
      revalidatePath("/profile");
    }
    return result;
  } catch {
    return { status: "unavailable" };
  }
}
