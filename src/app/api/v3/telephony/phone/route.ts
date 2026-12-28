import { createPhoneStateHandler } from "../../../../../lib/server/telephony-phone-route-handlers.ts";

// Телефон сотрудника: что происходит сейчас. Только чтение.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createPhoneStateHandler();
