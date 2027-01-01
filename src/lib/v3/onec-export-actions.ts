"use server";

import { revalidatePath } from "next/cache";

import type { OnecDelivery, OnecResult } from "../integrations/onec/index.ts";
import { requirePlatformStaffActor } from "../platform-guards";
import { onecForActor } from "./onec-export-source";

/** Ответ кнопки: готовый файл (base64) или словами, почему его нет. */
export type OnecExportAnswer =
  | Readonly<{ status: "file"; filename: string; base64: string; count: number }>
  | Readonly<{ status: "empty" | "denied" | "invalid" | "unavailable" }>;

const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** Ссылка записи из списка проверки: вид и номер (`row:…`, `case:…`, `sale:…`, `extra:…`, `event:…`). */
const REF = /^(row|case|sale|extra|event):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function answer(result: OnecResult<OnecDelivery>): OnecExportAnswer {
  if (result.status !== "ok") return { status: result.status };
  const delivery = result.value;
  if (delivery.status !== "file") return { status: "unavailable" };
  return { status: "file", filename: delivery.filename, base64: Buffer.from(delivery.bytes).toString("base64"), count: delivery.count };
}

/** Выгрузить всё новое и изменённое по `to`. `requestId` — один на попытку: повтор после обрыва отдаёт тот же файл. */
export async function exportOnecAction(from: string, to: string, requestId: string): Promise<OnecExportAnswer> {
  const actor = await requirePlatformStaffActor();
  if (!DAY.test(from) || !DAY.test(to) || from > to || !ID.test(requestId)) return { status: "invalid" };
  const adapter = await onecForActor(actor);
  if (!adapter) return { status: "denied" };
  const result = await adapter.export(from, to, requestId);
  if (result.status === "ok") revalidatePath("/finance");
  return answer(result);
}

/** Тот же файл ещё раз. */
export async function downloadOnecAction(batchId: string): Promise<OnecExportAnswer> {
  const actor = await requirePlatformStaffActor();
  if (!ID.test(batchId)) return { status: "invalid" };
  const adapter = await onecForActor(actor);
  return adapter ? answer(await adapter.download(batchId)) : { status: "denied" };
}

/** «Это разное» в списке «Проверьте связь»: решение запоминается, в следующем файле идёт и то, что ждало. */
export async function releaseOnecPairAction(held: string, other: string): Promise<Readonly<{ status: "ok" | "denied" | "invalid" | "unavailable" }>> {
  const actor = await requirePlatformStaffActor();
  if (!REF.test(held) || !REF.test(other) || held === other) return { status: "invalid" };
  const adapter = await onecForActor(actor);
  if (!adapter) return { status: "denied" };
  const result = await adapter.release(held, other);
  if (result.status !== "ok") return { status: result.status === "empty" ? "unavailable" : result.status };
  revalidatePath("/finance");
  return { status: "ok" };
}
