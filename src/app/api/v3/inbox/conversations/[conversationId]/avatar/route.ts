import { createPlatformChatAvatarHandler } from "../../../../../../../lib/server/platform-chat-avatar-route-handlers.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createPlatformChatAvatarHandler();
