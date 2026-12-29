import { createPhoneCallsHandler } from "../../../../../lib/server/telephony-phone-route-handlers.ts";

// Последние звонки сотрудника. Только чтение.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createPhoneCallsHandler();
