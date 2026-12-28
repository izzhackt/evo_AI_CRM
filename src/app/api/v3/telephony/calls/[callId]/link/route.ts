import { createPhoneLinkHandler } from "../../../../../../../lib/server/telephony-phone-route-handlers.ts";

// Привязать звонок к лиду, созданному по нему: клиента и лида выбирает база.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = createPhoneLinkHandler();
