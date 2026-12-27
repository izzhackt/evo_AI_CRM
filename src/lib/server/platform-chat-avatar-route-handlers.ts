import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { staffCan, staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import {
  getPlatformConversationAvatars,
  parsePlatformRouteUuid,
  type PlatformCommunicationsDependencies,
} from "../platform-communications.ts";
import { getPlatformSupabaseBackendConfig } from "./platform-supabase-backend-config.ts";
import { createPlatformSupabaseServiceClient } from "./platform-supabase-service-client.ts";
import { WAZZUP_AVATAR_MAX_BYTES } from "./platform-wazzup-avatar.ts";
import { WAZZUP_MEDIA_BUCKET } from "./platform-wazzup-media.ts";

/**
 * `GET /api/v3/inbox/conversations/<id>/avatar?v=<версия>` — фото профиля собеседника для списка чатов и шапки чата
 * (миграция 482). Браузер не получает ни ссылку Wazzup, ни имя объекта: сервер сам отдаёт байты своей копии.
 *
 * Кто: сотрудник с cookie-сессией, `messaging.read` и доступом к /inbox; сам чат обязан быть в ответе
 * `staff_conversation_avatars_v1` этого сотрудника (видимые ему чаты с сохранённой копией) - иначе 404.
 * Кэш: только в браузере и только для текущей версии (`private, max-age=86400`); без `v` или со старой версией -
 * `private, no-store`. Прокси этот заголовок не переписывает (src/proxy.ts). Ошибки - `no-store` JSON без подробностей.
 */

const VERSION = /^[0-9a-f]{16}$/u;
const OBJECT_NAME = /^[0-9a-f]{2}\/[0-9a-f]{62}$/u;
const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/gif", "image/jpeg", "image/png", "image/webp"]);
const ERROR_HEADERS = Object.freeze({
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
});

type Authorization =
  | Readonly<{ status: "authorized"; actor: ActivePlatformActor }>
  | Readonly<{ status: "anonymous" | "forbidden" | "unavailable"; actor: null }>;

export type PlatformChatAvatarRouteDependencies = Readonly<{
  authorize(): Promise<Authorization>;
  /** Сессия сотрудника: что он видит, решает база. */
  createUserClient(): Promise<NonNullable<PlatformCommunicationsDependencies["client"]>>;
  /** Только после проверки видимости: имя объекта и сами байты. */
  createServiceClient(): SupabaseClient;
}>;

type AvatarRouteContext = Readonly<{
  params: Promise<Readonly<{ conversationId: string }>>;
}>;

type StoredAvatar = Readonly<{ objectName: string; mimeType: string; version: string }>;

function failure(status: number, code: string): Response {
  return Response.json({ error: code }, { status, headers: ERROR_HEADERS });
}

function refusal(status: Exclude<Authorization["status"], "authorized">): Response {
  if (status === "anonymous") return failure(401, "authentication_required");
  if (status === "forbidden") return failure(403, "forbidden");
  return failure(503, "unavailable");
}

function storedAvatar(value: unknown): StoredAvatar | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { objectName, mimeType, version } = value as Record<string, unknown>;
  if (
    typeof objectName !== "string" || !OBJECT_NAME.test(objectName) || typeof mimeType !== "string"
    || !IMAGE_TYPES.has(mimeType) || typeof version !== "string" || !VERSION.test(version)
  ) return null;
  return { objectName, mimeType, version };
}

async function defaultAuthorize(): Promise<Authorization> {
  const { resolvePlatformActor } = await import("../platform-auth.ts");
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") return { status: "anonymous", actor: null };
  if (result.status === "invalid") return { status: "unavailable", actor: null };
  if (!staffCan(result.actor, "messaging.read") || !staffCanAccessRoute(result.actor, "/inbox")) {
    return { status: "forbidden", actor: null };
  }
  return { status: "authorized", actor: result.actor };
}

const defaultDependencies: PlatformChatAvatarRouteDependencies = {
  authorize: defaultAuthorize,
  createUserClient: async () => {
    const { createSupabaseServerClient } = await import("../supabase/server.ts");
    return (await createSupabaseServerClient()) as unknown as NonNullable<PlatformCommunicationsDependencies["client"]>;
  },
  createServiceClient: () => createPlatformSupabaseServiceClient(getPlatformSupabaseBackendConfig()),
};

export function createPlatformChatAvatarHandler(
  dependencies: PlatformChatAvatarRouteDependencies = defaultDependencies,
) {
  return async function GET(request: Request, context: AvatarRouteContext): Promise<Response> {
    try {
      const authorization = await dependencies.authorize();
      if (authorization.status !== "authorized") return refusal(authorization.status);
      const conversationId = parsePlatformRouteUuid((await context.params).conversationId);
      const params = new URL(request.url).searchParams;
      const keys = [...params.keys()];
      const version = params.get("v");
      if (conversationId === null || keys.length > 1 || (keys.length === 1 && (version === null || !VERSION.test(version)))) {
        return failure(400, "invalid_request");
      }

      // Чужой чат и чат без копии неразличимы.
      const visible = await getPlatformConversationAvatars(authorization.actor, [conversationId], {
        client: await dependencies.createUserClient(),
      });
      if (!visible.has(conversationId)) return failure(404, "not_found");

      const service = dependencies.createServiceClient();
      const found = await service.schema("platform").rpc("wazzup_avatar_object_v1", {
        p_organization_id: authorization.actor.organizationId,
        p_conversation_id: conversationId,
      });
      if (found.error) return failure(503, "unavailable");
      if (found.data === null) return failure(404, "not_found");
      const stored = storedAvatar(found.data);
      if (stored === null) return failure(503, "unavailable");
      const file = await service.storage.from(WAZZUP_MEDIA_BUCKET).download(stored.objectName);
      if (file.error || file.data.size < 1 || file.data.size > WAZZUP_AVATAR_MAX_BYTES) return failure(503, "unavailable");

      return new Response(await file.data.arrayBuffer(), {
        status: 200,
        headers: {
          "Content-Type": stored.mimeType,
          "Cache-Control": version === stored.version ? "private, max-age=86400" : "private, no-store",
          "Content-Disposition": "inline",
          "Content-Security-Policy": "default-src 'none'",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
        },
      });
    } catch {
      return failure(503, "unavailable");
    }
  };
}
