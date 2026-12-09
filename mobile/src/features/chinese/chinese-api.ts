// «Китайский» (миграция 417): чтение карточки и запись на урок через RPC схемы `platform`. Тот же разбор, что у веба
// (`@web/lib/portal/chinese-lesson`): лишние ключи терпимо, форма строго, ссылка на урок только записавшемуся.
import { parseChineseLessonCard, type ChineseLessonCard } from "@web/lib/portal/chinese-lesson";

import { PortalDecodeError } from "@/domain/portal-source";
import { createWrite, rpcRead, rpcWrite, type RpcTransport } from "@/lib/rpc";

export async function readChineseLesson(transport: RpcTransport): Promise<ChineseLessonCard> {
  const card = parseChineseLessonCard(await rpcRead(transport, "portal_chinese_lesson_v1"));
  if (!card) throw new PortalDecodeError();
  return card;
}

export type ChineseLessonWriteKind = "sign_up" | "cancel";

/**
 * Запись или отмена записи. Запись несёт клиентский `p_request_id` слоя RPC; повтор по паре «урок, студент» идемпотентен.
 * Ответ база отдаёт карточкой: разобрать её нужно так же строго, как чтение.
 */
export async function writeChineseLesson(transport: RpcTransport, kind: ChineseLessonWriteKind, lessonId: string): Promise<ChineseLessonCard> {
  const name = kind === "sign_up" ? "portal_chinese_lesson_sign_up_v1" : "portal_chinese_lesson_cancel_v1";
  const card = parseChineseLessonCard(await rpcWrite(transport, createWrite(name, { p_lesson_id: lessonId })));
  if (!card) throw new PortalDecodeError();
  return card;
}
