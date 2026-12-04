import "server-only";

import {
  ADMISSIONS_BOARD_FACTS_MAX,
  CASE_TAG_RPC,
  parseAdmissionsBoardFacts,
  parseCaseTagOptions,
  parseCaseTagWrite,
  type AdmissionsBoardFacts,
  type CaseTag,
  type CaseTagOption,
  type CaseTagWriteStatus,
} from "../case-tags-contract.ts";
import { isStaffPreview, staffHasPermission } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { createSupabaseServerClient } from "../supabase/server.ts";

/**
 * Теги дела и сведения доски (миграция 397) от имени сотрудника: решает база (права дела, `case.read.full`). Здесь — вызов и
 * разбор. Чтения терпимы: отказ, сбой или база до 397 — пусто (тегов нет, фильтры по ним не предлагаются).
 */
async function rpc(name: string, args: Record<string, unknown>) {
  return (await createSupabaseServerClient()).schema("platform").rpc(name, args);
}

/** Теги организации для меню фильтра и выбора в деле. */
export async function readCaseTagOptions(actor: ActivePlatformActor): Promise<readonly CaseTagOption[]> {
  if (!staffHasPermission(actor, "case.read.full")) return [];
  try {
    const { data, error } = await rpc(CASE_TAG_RPC.list, { p_organization_id: actor.organizationId });
    return error ? [] : parseCaseTagOptions(data);
  } catch {
    return [];
  }
}

/** Теги, открытые задачи и кабинет для дел доски (до 400 за раз); null — не прочиталось (отказ, сбой или база до 397). */
export async function readAdmissionsBoardFacts(actor: ActivePlatformActor, studentCaseIds: readonly string[]): Promise<ReadonlyMap<string, AdmissionsBoardFacts> | null> {
  const ids = [...new Set(studentCaseIds)].slice(0, ADMISSIONS_BOARD_FACTS_MAX);
  if (ids.length === 0) return new Map();
  if (!staffHasPermission(actor, "case.read.full")) return null;
  try {
    const { data, error } = await rpc(CASE_TAG_RPC.boardFacts, { p_organization_id: actor.organizationId, p_student_case_ids: ids });
    return error ? null : parseAdmissionsBoardFacts(data);
  } catch {
    return null;
  }
}

/** Теги одного дела и список организации для «Сведений» дела; null — не прочиталось (раздела нет). */
export async function readCaseTagsForCase(actor: ActivePlatformActor, studentCaseId: string): Promise<Readonly<{
  tags: readonly CaseTag[]; options: readonly CaseTagOption[];
}> | null> {
  const [facts, options] = await Promise.all([readAdmissionsBoardFacts(actor, [studentCaseId]), readCaseTagOptions(actor)]);
  const row = facts?.get(studentCaseId.toLowerCase());
  return row ? { tags: row.tags, options } : null;
}

export type CaseTagWriteInput = Readonly<{ studentCaseId: string; tagId: string | null; newName: string | null; requestId: string }>;

function statusOf(code: string | undefined): CaseTagWriteStatus {
  if (code === "42501") return "forbidden";
  if (code === "P0002") return "not_found";
  if (code === "22023") return "invalid";
  return "unavailable";
}

/** Поставить тег (существующий по id или новое имя) или снять его. Просмотр роли не пишет. */
export async function writeCaseTag(actor: ActivePlatformActor, operation: "add" | "remove", input: CaseTagWriteInput): Promise<Readonly<{
  status: CaseTagWriteStatus; tag: CaseTag | null;
}>> {
  if (isStaffPreview(actor)) return { status: "preview", tag: null };
  try {
    const { data, error } = operation === "add"
      ? await rpc(CASE_TAG_RPC.add, {
        p_organization_id: actor.organizationId, p_student_case_id: input.studentCaseId, p_tag_id: input.tagId,
        p_new_name: input.newName, p_request_id: input.requestId,
      })
      : await rpc(CASE_TAG_RPC.remove, {
        p_organization_id: actor.organizationId, p_student_case_id: input.studentCaseId, p_tag_id: input.tagId,
        p_request_id: input.requestId,
      });
    if (error) return { status: error.message?.includes("case_tag_request_conflict") ? "request_conflict" : statusOf(error.code), tag: null };
    const receipt = parseCaseTagWrite(data);
    return receipt ? { status: receipt.changed ? "saved" : "unchanged", tag: receipt.tag } : { status: "unavailable", tag: null };
  } catch {
    return { status: "unavailable", tag: null };
  }
}
