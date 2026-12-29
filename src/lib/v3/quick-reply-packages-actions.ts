"use server";

import { revalidatePath } from "next/cache";

import { requirePlatformMutationCapability } from "@/lib/platform-guards";
import { getPlatformSupabaseBackendConfig } from "@/lib/server/platform-supabase-backend-config";
import { createPlatformSupabaseServiceClient } from "@/lib/server/platform-supabase-service-client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { QUICK_REPLIES_ROUTE, quickReplyFailure, type QuickReplyFailure } from "./quick-replies-editor.ts";
import type { QuickReplyMime } from "./quick-reply-packages.ts";

/**
 * Сохранение и удаление пакета (миграция 506). Что это за пакет, чей он и что с ним можно, решает база: сотрудника берём из
 * сессии, а новые файлы называет маршрут загрузки. Повтор того же requestId возвращает тот же ответ.
 */
export type QuickReplyPackageSave = Readonly<{
  id?: string;
  expectedVersion?: number;
  title: string;
  body: string;
  /** По порядку: прежний файл по id или только что загруженный. */
  files: readonly (Readonly<{ id: string }> | Readonly<{ blobId: string; name: string; mime: QuickReplyMime }>)[];
}>;

export async function saveQuickReplyPackageAction(requestId: string, command: QuickReplyPackageSave): Promise<QuickReplyFailure | null> {
  const actor = await requirePlatformMutationCapability("sales.write", QUICK_REPLIES_ROUTE);
  const service = createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig());
  const { error } = await service.schema("platform").rpc("quick_reply_package_save_v1", {
    p_organization_id: actor.organizationId, p_membership_id: actor.membershipId, p_request_id: requestId, p_command: command,
  });
  if (error) return quickReplyFailure(error.code);
  revalidatePath(QUICK_REPLIES_ROUTE);
  return null;
}

export async function quickReplyPackageCommandAction(
  requestId: string,
  command: Readonly<{ op: "remove" | "restore"; id: string; expectedVersion: number }>,
): Promise<QuickReplyFailure | null> {
  const actor = await requirePlatformMutationCapability("sales.write", QUICK_REPLIES_ROUTE);
  const client = await createSupabaseServerClient();
  const { error } = await client.schema("platform").rpc("quick_reply_package_command_v1", {
    p_organization_id: actor.organizationId, p_request_id: requestId, p_command: command,
  });
  if (error) return quickReplyFailure(error.code);
  revalidatePath(QUICK_REPLIES_ROUTE);
  return null;
}
