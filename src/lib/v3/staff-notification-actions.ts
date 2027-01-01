"use server";
import {
  isStaffNotificationCursor, isStaffNotificationId,
  type StaffNotificationCursor, type StaffNotificationPage,
} from "@/lib/platform-staff-notifications-contract";
import { markAllStaffNotificationsRead, markStaffNotificationRead, readStaffNotifications } from "@/lib/v3/staff-notification-source";
import { quietViewAs, viewAsCurrent } from "@/lib/view-as";

export async function loadStaffNotificationsAction(cursor: StaffNotificationCursor | null = null): Promise<
  { ok: true; page: StaffNotificationPage } | { ok: false; message: string }
> {
  if (cursor !== null && !isStaffNotificationCursor(cursor)) return { ok: false, message: "Обновите список уведомлений." };
  try { return { ok: true, page: await readStaffNotifications(cursor) }; }
  catch { return { ok: false, message: "Не удалось загрузить уведомления. Повторите или войдите снова." }; }
}
export async function markStaffNotificationReadAction(id: string): Promise<{ ok: boolean; message?: string }> {
  if (!isStaffNotificationId(id)) return { ok: false, message: "Уведомление недоступно." };
  // Отметка — не то, о чём просит человек: он открывает уведомление. Под чужими глазами она не сохраняется, переход идёт.
  try { await quietViewAs(() => markStaffNotificationRead(id)); return { ok: true }; }
  catch {
    return await viewAsCurrent() ? { ok: true } : { ok: false, message: "Уведомление больше недоступно. Обновите список." };
  }
}
export async function markAllStaffNotificationsReadAction(): Promise<{ ok: boolean; message?: string }> {
  try { await markAllStaffNotificationsRead(); return { ok: true }; }
  catch { return { ok: false, message: "Не удалось отметить уведомления прочитанными. Повторите." }; }
}
