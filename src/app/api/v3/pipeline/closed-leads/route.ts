import { createClosedLeadsHandler } from "../../../../../lib/server/closed-leads-route-handlers.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createClosedLeadsHandler();
