import "server-only";

import { staffCanAccessRoute } from "../platform-access.ts";
import type { ActivePlatformActor } from "../platform-auth.ts";
import { parseClosedLeadsCursor, type ClosedLeadsPage } from "../platform-closure-contract.ts";
import type { ClosedLeadsColumnPage } from "../v3/closed-leads-column.ts";
import type { FunnelPhotos } from "../v3/lead-photos-source.ts";

/**
 * `GET /api/v3/pipeline/closed-leads?cursor=…` — одна страница колонки «Проваленные» на «Воронке продаж» (28.12.2026). То же чтение, что у
 * списка «Закрытые» (`staff_closed_leads_v1`, миграция 246): кого сотрудник видит, решает база. Закрытых тысячи, поэтому колонка берёт их
 * страницами и отдельно от доски. Только чтение, `no-store`.
 */
const HEADERS = Object.freeze({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });

export type ClosedLeadsRouteDependencies = Readonly<{
  /** Сотрудник, которому открыта «Воронка продаж»; иначе код отказа. */
  authorize(): Promise<ActivePlatformActor | 401 | 403 | 503>;
  read(actor: ActivePlatformActor, options: Readonly<{ cursor: string | null }>): Promise<ClosedLeadsPage>;
  /** Фото лидов этой страницы; `null` — не положены или не прочитались, карточки без фото. */
  photos(actor: ActivePlatformActor, leadIds: readonly string[]): Promise<FunnelPhotos | null>;
}>;

const defaultDependencies: ClosedLeadsRouteDependencies = {
  authorize: async () => {
    const { resolvePlatformActor } = await import("../platform-auth.ts");
    const result = await resolvePlatformActor();
    if (result.status === "anonymous") return 401;
    if (result.status === "invalid") return 503;
    return staffCanAccessRoute(result.actor, "/pipeline") ? result.actor : 403;
  },
  read: async (actor, options) => (await import("../platform-closure.ts")).readClosedLeads(actor, options),
  photos: async (actor, leadIds) => (await import("../v3/lead-photos-source.ts")).readFunnelPhotos(actor, leadIds, []),
};

const json = (status: number, body: unknown) => Response.json(body, { status, headers: HEADERS });

export function createClosedLeadsHandler(dependencies: ClosedLeadsRouteDependencies = defaultDependencies) {
  return async function GET(request: Request): Promise<Response> {
    try {
      const actor = await dependencies.authorize();
      if (typeof actor === "number") return json(actor, { error: "refused" });
      const params = [...new URL(request.url).searchParams];
      const cursor = params.length === 1 && params[0]![0] === "cursor" ? parseClosedLeadsCursor(params[0]![1]) : null;
      if (params.length > 0 && cursor === null) return json(400, { error: "invalid_request" });
      const page = await dependencies.read(actor, { cursor });
      const photos = await dependencies.photos(actor, page.rows.map((row) => row.leadId));
      const body: ClosedLeadsColumnPage = {
        rows: page.rows.map(({ leadId, name, ownerName, closedAt, reason, note }) => ({ leadId, name, ownerName, closedAt, reason, note,
          ...(photos ? { photoUrl: photos.byLead.get(leadId) ?? null } : {}) })),
        nextCursor: page.nextCursor,
      };
      return json(200, body);
    } catch {
      return json(503, { error: "unavailable" });
    }
  };
}
