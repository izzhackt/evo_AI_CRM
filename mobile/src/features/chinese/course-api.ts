// Курсы китайского: чтение и запись через RPC схемы `platform`. Тот же разбор, что у веба (`@web/lib/portal/chinese-course`).
import { parseChineseCourseList, type ChineseCourseList } from "@web/lib/portal/chinese-course";

import { PortalDecodeError } from "@/domain/portal-source";
import { createWrite, rpcRead, rpcWrite, type RpcTransport } from "@/lib/rpc";

export async function readChineseCourses(transport: RpcTransport): Promise<ChineseCourseList> {
  const list = parseChineseCourseList(await rpcRead(transport, "portal_chinese_courses_v1"));
  if (!list) throw new PortalDecodeError();
  return list;
}

export type ChineseCourseWriteKind = "sign_up" | "cancel";

/** Запись на курс или отмена; повтор по паре «курс, студент» идемпотентен. Ответ базы — свежий список. */
export async function writeChineseCourse(transport: RpcTransport, kind: ChineseCourseWriteKind, courseId: string): Promise<ChineseCourseList> {
  const name = kind === "sign_up" ? "portal_chinese_course_sign_up_v1" : "portal_chinese_course_cancel_v1";
  const list = parseChineseCourseList(await rpcWrite(transport, createWrite(name, { p_course_id: courseId })));
  if (!list) throw new PortalDecodeError();
  return list;
}
