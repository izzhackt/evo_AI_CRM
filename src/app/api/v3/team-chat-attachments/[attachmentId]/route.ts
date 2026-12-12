import { createTeamChatAttachmentDownloadHandler } from "../../../../../lib/server/platform-team-chat-attachment-route-handlers.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createTeamChatAttachmentDownloadHandler();
