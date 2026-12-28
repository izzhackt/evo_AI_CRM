import { createSalesReceiptDownloadHandler } from "../../../../../../../lib/server/sales-receipt-route-handlers.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = createSalesReceiptDownloadHandler();
