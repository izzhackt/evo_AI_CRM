import { isStaffPreview } from "../../../../../lib/platform-access.ts";
import { resolvePlatformActor } from "../../../../../lib/platform-auth.ts";
import { b2bGmailOrigin, finishB2bGmailSignIn } from "../../../../../lib/server/b2b-gmail.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Возврат из Google после входа в ящик «Партнёров». Принимает только администратора не в просмотре; `state` одноразовый
 * и привязан к тому же администратору (база). Приложение не пишет код и токены ни в ответ, ни в свой журнал.
 */
export async function GET(request: Request): Promise<Response> {
  const host = request.headers.get("host");
  const to = (path: string) => Response.redirect(new URL(path, b2bGmailOrigin(host)), 303);
  const result = await resolvePlatformActor();
  if (result.status === "anonymous") return to("/login");
  if (result.status === "invalid") return to("/login?error=session_invalid");
  const { actor } = result;
  if (actor.systemRole !== "admin" || isStaffPreview(actor) || actor.viewOnly) return to("/access-denied?from=%2Fsettings");
  const query = new URL(request.url).searchParams;
  const notice = await finishB2bGmailSignIn(actor.organizationId, host, {
    code: query.get("code"), state: query.get("state"), error: query.get("error"),
  });
  return to(`/settings?section=integrations&gmail=${notice}`);
}
