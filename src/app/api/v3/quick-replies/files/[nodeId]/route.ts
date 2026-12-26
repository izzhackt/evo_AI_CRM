import { createQuickReplyFileViewHandler } from "../../../../../../lib/server/quick-replies-route-handlers.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createQuickReplyFileViewHandler();
