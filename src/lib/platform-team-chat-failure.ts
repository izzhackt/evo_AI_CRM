import type { TeamChatFailure } from "./platform-team-chat.ts";

/** Ошибка чтения «Командного чата» с названным исходом. Здесь, а не в репозитории, чтобы чистые части и тесты не тянули клиент Supabase. */
export class TeamChatReadError extends Error {
  readonly status: TeamChatFailure;
  constructor(status: TeamChatFailure) { super(status); this.status = status; }
}
export function teamChatErrorStatus(error: { code?: string }): TeamChatFailure {
  if (error.code === "42501" || error.code === "PGRST301") return "forbidden";
  if (error.code === "40001") return "conflict";
  if (error.code === "P0002") return "not_found";
  if (error.code?.startsWith("22")) return "invalid";
  return "unavailable";
}
