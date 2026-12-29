import { createQuickReplyLinkHandler } from "@/lib/server/quick-reply-link-route-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = createQuickReplyLinkHandler();

/** Ссылка клиента на большой файл из быстрых ответов. HEAD Next отдаёт этим же обработчиком. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  return handle(request, (await params).code);
}
