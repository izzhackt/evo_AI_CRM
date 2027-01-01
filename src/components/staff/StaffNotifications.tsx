"use client";
import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { mayLeave } from "@/components/staff/ai-agents/useDirtyGuard";
import { placeMenu } from "@/components/staff/board/menu-position";
import { loadStaffNotificationsAction, markAllStaffNotificationsReadAction, markStaffNotificationReadAction } from "@/lib/v3/staff-notification-actions";
import type { StaffNotification, StaffNotificationCursor, StaffNotificationPage } from "@/lib/platform-staff-notifications-contract";
import { CASE_CHAT_READ_EVENT } from "@/lib/platform-case-chat-contract";
import { dayInOrganizationTimezone, projectPlatformTaskDeadline } from "@/lib/platform-task-deadline";
import { caseMessageNotificationCopy } from "@/components/staff/staff-notification-copy";
import { STALE_DEPLOYMENT_LABEL } from "@/components/staff/StaleDeploymentNotice";
import { createLightPoller, fetchLightPoll } from "@/lib/light-poll";
import { isStaleDeployment, noteServerRelease, noteStaleDeployment, reloadForNewDeployment } from "@/lib/stale-deployment";
import { useInlineStalePrompt, useStaleDeployment } from "@/lib/use-stale-deployment";

// «ДД.ММ ЧЧ:ММ» по Бишкеку — как даты строк очередей во всём CRM, а не «26 сент., 11:10».
const STAMP = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Bishkek" });
const EXACT_TIME = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bishkek" });
const STAFF_NOTIFICATIONS_STATE_URL = "/api/v3/notifications/state";
const DATE_ONLY = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "Asia/Bishkek" });
const CONTROL = "min-h-11 rounded-ctl border border-control-edge px-3 t-label text-fg-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
/** Тихое текстовое действие панели: «Прочитать всё», «Повторить», «Обновить страницу» (как `QUEUE_QUIET_LINK`). */
const QUIET = "inline-flex min-h-11 shrink-0 items-center rounded-ctl px-1 t-label text-fg-2 underline underline-offset-4 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:no-underline disabled:opacity-60";
/**
 * Колокольчик (Э1.2) — квадратная кнопка в боковом меню и в листе «Ещё»,
 * число — на ней; панель живёт в верхнем слое (popover), поэтому ни меню, ни
 * лист её не обрезают.
 */
const MENU_TRIGGER = "v3-raised relative flex size-11 shrink-0 items-center justify-center rounded-ctl border border-control-edge bg-surface text-fg-2 hover:bg-surface-2 hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const PHONE_MEDIA = "(width < 48rem)";

function stamp(iso: string): string {
  const parts = Object.fromEntries(STAMP.formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return `${parts.day}.${parts.month} ${parts.hour}:${parts.minute}`;
}

function addDaysToIsoDate(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10);
}

/** task_due row label, computed from the row's own subjectDueOn/subjectDueAt
 * against now in the org timezone (Asia/Bishkek) via the shared deadline
 * projection -- never a hardcoded "Завтра" regardless of the actual due. */
function taskDueLabel(item: StaffNotification, now: Date): string {
  const projection = projectPlatformTaskDeadline(item.subjectDueOn, item.subjectDueAt, now);
  if (projection.day === null) return "Срок задачи";
  const today = dayInOrganizationTimezone(now);
  const tomorrow = addDaysToIsoDate(today, 1);
  const date = DATE_ONLY.format(new Date(`${projection.day}T00:00:00Z`));
  const time = item.subjectDueAt ? ` в ${EXACT_TIME.format(new Date(item.subjectDueAt))}` : "";
  if (projection.overdue) return `Срок задачи прошёл (${date}${time})`;
  if (projection.day === tomorrow) return `Срок задачи завтра${time}`;
  if (projection.day === today) return `Срок задачи сегодня${time}`;
  return `Срок задачи ${date}${time}`;
}

/** Row copy is built from kind + read-time enrichment; a fixed phrase is the
 * fallback only when the actor or subject could not be resolved. */
function rowCopy(item: StaffNotification): string {
  switch (item.kind) {
    case "task_assigned":
      return item.actorDisplayName && item.subjectTitle
        ? `Задача от ${item.actorDisplayName}: «${item.subjectTitle}»`
        : "Вам назначили задачу";
    case "task_updated":
      return item.actorDisplayName && item.subjectTitle
        ? `Изменена ваша задача «${item.subjectTitle}» — ${item.actorDisplayName}`
        : "Изменилась ваша задача";
    case "case_task_assigned":
      return item.actorDisplayName && item.subjectTitle
        ? `Задача от ${item.actorDisplayName}: «${item.subjectTitle}»${item.studentDisplayName ? ` · ${item.studentDisplayName}` : ""}`
        : "Вам назначили задачу по делу студента";
    case "task_due": {
      const prefix = taskDueLabel(item, new Date());
      return item.subjectTitle ? `${prefix} «${item.subjectTitle}»` : prefix;
    }
    case "chat_mention":
      return item.actorDisplayName ? `${item.actorDisplayName}: упоминание в чате` : "Вас упомянули в чате";
    case "case_help":
      return item.studentDisplayName ? `Новое обращение по делу студента · ${item.studentDisplayName}` : "Новое обращение по делу студента";
    case "case_message":
      return caseMessageNotificationCopy(item.actorDisplayName, item.studentDisplayName);
    case "student_receipt":
      if (item.receiptProof) return item.studentDisplayName ? `Студент приложил чек к оплате · ${item.studentDisplayName}` : "Студент приложил чек к оплате";
      return item.studentDisplayName ? `Студент приложил чек · ${item.studentDisplayName}` : "Студент приложил чек";
    case "student_document": {
      const what = item.subjectTitle ? `Студент загрузил «${item.subjectTitle}»` : "Студент загрузил документ";
      return item.studentDisplayName ? `${what} · ${item.studentDisplayName}` : what;
    }
    case "ai_notice":
      return item.aiTitle ? `ИИ: ${item.aiTitle}` : "Сообщение от ИИ";
    default:
      return "Событие";
  }
}

export function StaffNotifications({ initialPage, onCountChange, onChatUnreadChange, triggerProps }: {
  initialPage: StaffNotificationPage | null;
  /** Число непрочитанных для «Ещё» нижней панели телефона. */
  onCountChange: (count: string | undefined) => void;
  /** Непрочитанные сообщения студентов для значка «Переписка»: приходят тем же опросом. */
  onChatUnreadChange: (count: number) => void;
  /** Подпись рейки при наведении и фокусе. */
  triggerProps: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur">;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<StaffNotificationPage | null>(initialPage);
  const [error, setError] = useState<string | null>(initialPage ? null : "Уведомления пока недоступны.");
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const toggle = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // Shared in-flight guard for both mutations below (mark-all and the
  // single-item mark-read in openItem): while either is pending, the polling
  // refresh must not fetch a stale snapshot that could overwrite that
  // mutation's own optimistic local state change.
  const mutationsInFlight = useRef(0);
  const invalidate = useCallback(() => { serial.current++; }, []);
  // Вкладка пережила выпуск: action этой сборки сервер уже не знает. Повтор
  // не поможет — опрос стоит, панель просит обновить страницу.
  const stale = useStaleDeployment();
  useInlineStalePrompt(open && stale);

  const load = useCallback(async (cursor: StaffNotificationCursor | null = null) => {
    if (isStaleDeployment()) { setBusy(false); return; }
    const request = ++serial.current;
    try {
      const result = await loadStaffNotificationsAction(cursor);
      if (serial.current !== request) return;
      if (!result.ok) { setError(result.message); setPage(null); return; }
      setError(null);
      setPage((previous) => cursor && previous ? {
        ...result.page,
        items: [...previous.items, ...result.page.items.filter((item) => !previous.items.some((old) => old.id === item.id))],
      } : result.page);
    } catch (cause) {
      if (noteStaleDeployment(cause)) { if (serial.current === request) setError(null); return; }
      if (serial.current === request) { setError("Нет связи. Повторите загрузку уведомлений."); setPage(null); }
    } finally { if (serial.current === request) setBusy(false); }
  }, []);

  // Лёгкий опрос (A4, docs/PLAN_CHANGES.md 19.10.2026): раз в минуту один RPC
  // отдаёт число непрочитанных и версию страницы уведомлений. Саму страницу
  // (до 51 строки с обогащением) читает прежний action, но только когда
  // версия изменилась, при открытии панели и по «Повторить». Тот RPC
  // сохраняет побочный эффект миграции 188 (напоминания о сроках).
  // Изменение, пришедшее посреди команды «прочитано», откладывается до её конца,
  // чтобы фоновое чтение не перебило её локальный результат.
  const pageRef = useRef<StaffNotificationPage | null>(initialPage);
  useEffect(() => { pageRef.current = page; }, [page]);
  const owedReload = useRef(false);
  const polled = useRef(false);
  useEffect(() => {
    if (stale) return;
    const reload = () => {
      if (mutationsInFlight.current !== 0) { owedReload.current = true; return; }
      owedReload.current = false;
      void load();
    };
    const poller = createLightPoller({
      now: () => Date.now(),
      setTimer: (callback, delay) => window.setTimeout(callback, delay),
      clearTimer: (handle) => window.clearTimeout(handle as number),
      isVisible: () => document.visibilityState === "visible",
      isStale: isStaleDeployment,
      fetchState: (signal) => fetchLightPoll(STAFF_NOTIFICATIONS_STATE_URL, signal),
      onRelease: (release) => { noteServerRelease(release); },
      onState: (state) => {
        if (state.chatUnread !== undefined) onChatUnreadChange(state.chatUnread);
        // Первый ответ: страница могла измениться между отрисовкой и опросом;
        // страницы нет вовсе (сбой чтения) — пробуем прочитать снова.
        const current = pageRef.current;
        const first = !polled.current;
        polled.current = true;
        if (current === null || (first && String(state.unread) !== current.unreadCount)) reload();
        else setError(null);
      },
      onChange: reload,
      // Сбой лёгкого опроса не стирает уже прочитанную страницу: она исправна,
      // сказать нужно только о том, что свежих данных нет.
      onFailure: (kind) => {
        setError(kind === "denied" ? "Не удалось загрузить уведомления. Повторите или войдите снова." : "Нет связи. Повторите загрузку уведомлений.");
      },
    });
    const resume = () => poller.resume();
    const online = () => poller.online();
    // Переписку дочитали — число у значка не ждёт следующего опроса.
    const chatRead = () => poller.retry();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", online);
    window.addEventListener(CASE_CHAT_READ_EVENT, chatRead);
    poller.start({ immediate: true });
    return () => {
      poller.stop();
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", online);
      window.removeEventListener(CASE_CHAT_READ_EVENT, chatRead);
    };
  }, [load, stale, onChatUnreadChange]);
  useEffect(() => () => invalidate(), [invalidate]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  /** Конец команды: чтение, отложенное опросом посреди неё, выполняется теперь. */
  function endMutation() {
    mutationsInFlight.current--;
    setBusy(false);
    if (owedReload.current && mutationsInFlight.current === 0) { owedReload.current = false; void load(); }
  }
  async function openItem(item: StaffNotification) {
    // Несохранённые поля на странице: спрашиваем до того, как отметить уведомление прочитанным.
    if (!mayLeave()) return;
    setBusy(true); mutationsInFlight.current++;
    try {
      const result = await markStaffNotificationReadAction(item.id);
      if (!result.ok) { setError(result.message ?? "Уведомление недоступно."); return; }
      setPage((previous) => previous && !previous.items.some((row) => row.id === item.id) ? previous : previous ? {
        ...previous, items: previous.items.map((row) => row.id === item.id ? { ...row, readAt: row.readAt ?? new Date().toISOString() } : row),
      } : previous);
      setOpen(false); router.push(item.href);
    } catch (cause) { if (!noteStaleDeployment(cause)) setError("Не удалось открыть уведомление. Повторите."); }
    finally { endMutation(); }
  }
  async function markAll() {
    mutationsInFlight.current++; setBusy(true);
    try {
      const result = await markAllStaffNotificationsReadAction();
      if (!result.ok) { setError(result.message ?? "Не удалось отметить уведомления прочитанными."); return; }
      await load();
    } catch (cause) { if (!noteStaleDeployment(cause)) setError("Не удалось отметить уведомления прочитанными. Повторите."); }
    finally { endMutation(); }
  }
  const count = page?.unreadCount;
  const failed = error !== null && !stale;
  const locked = busy || stale;
  useEffect(() => { onCountChange(count); }, [count, onCountChange]);
  // Панель в верхнем слое у своей кнопки — справа от бокового меню, на
  // телефоне — под кнопкой в листе «Ещё».
  const panel = useRef<HTMLElement | null>(null);
  const placePanel = useCallback(() => {
    const trigger = toggle.current;
    const element = panel.current;
    if (!trigger || !element) return;
    const box = trigger.getBoundingClientRect();
    const phone = window.matchMedia(PHONE_MEDIA).matches;
    // На компьютере — справа от самого меню, а не от кнопки: панель не наезжает на его край.
    const edge = phone ? null : trigger.closest("nav")?.getBoundingClientRect().right ?? null;
    const position = placeMenu(
      { top: box.top, bottom: box.bottom, left: box.left, right: edge === null ? box.right : Math.max(box.right, edge) },
      { width: element.offsetWidth, height: element.scrollHeight },
      { width: window.innerWidth, height: window.innerHeight },
      phone ? "bottom-end" : "right-start",
    );
    element.style.top = `${position.top}px`;
    element.style.left = `${position.left}px`;
    element.style.maxHeight = `${Math.min(position.maxHeight, window.innerHeight * 0.7)}px`;
  }, []);
  const panelRef = useCallback((element: HTMLElement | null) => {
    panel.current = element;
    if (!element || typeof element.showPopover !== "function" || element.matches(":popover-open")) return;
    element.showPopover();
    placePanel();
  }, [placePanel]);
  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", placePanel, true);
    return () => {
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", placePanel, true);
    };
  }, [open, placePanel]);
  return (
    <div ref={root} className="relative" onKeyDown={(event) => {
      if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); toggle.current?.focus(); }
    }}>
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={id}
        aria-label={count && count !== "0" ? `Уведомления: ${count} непрочитанных` : "Уведомления"}
        className={MENU_TRIGGER} onClick={() => { if (!open) { setBusy(true); void load(); } setOpen((value) => !value); }}
        {...triggerProps}>
        <Icon name="bell" size={20} />
        {count && count !== "0" ? <span className="t-caption absolute -end-2 -top-2 min-w-5 rounded-full bg-fg px-1 text-center tabular-nums text-surface">{BigInt(count) > BigInt(99) ? "99+" : count}</span> : null}
      </button>
      {open ? <section id={id} aria-label="Уведомления сотрудников" aria-busy={busy}
        ref={panelRef} popover="manual"
        className="inset-auto m-0 w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-card border border-border bg-surface p-4 text-fg shadow-evo-lg">
        <div className="flex items-center justify-between gap-3">
          <h2 className="t-section text-fg">Уведомления</h2>
          {count && count !== "0" ? <button type="button" disabled={locked} onClick={() => void markAll()} className={QUIET}>Прочитать всё</button> : null}
        </div>
        {stale ? <div className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-border bg-surface-2 px-3 py-1 t-body-compact text-fg" data-testid="v3-notifications-stale">
          <span>{STALE_DEPLOYMENT_LABEL}</span>
          <button type="button" onClick={reloadForNewDeployment} className={QUIET}>Обновить страницу</button>
        </div> : null}
        {failed ? <div role="alert" className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-danger/30 bg-danger-weak px-3 py-1 t-body-compact text-danger">
          <span>{error}</span>
          <button type="button" disabled={busy} onClick={() => { setBusy(true); void load(); }} className={QUIET}>Повторить</button>
        </div> : null}
        {busy && !page ? <p role="status" className="py-6 t-body-compact text-fg-2">Загружаем…</p> : null}
        {page?.items.length === 0 ? <p className="py-6 t-body-compact text-fg-2">Новых событий пока нет.</p> : null}
        <ul className="mt-3 divide-y divide-border">{page?.items.map((item) => <li key={item.id}>
          <button type="button" disabled={locked} onClick={() => void openItem(item)}
            className="min-h-11 w-full rounded-nav py-3 text-start focus-visible:outline-2 focus-visible:outline-focus-ring">
            <span title={rowCopy(item)} className={`line-clamp-3 break-words ${item.readAt ? "t-body-compact text-fg-2" : "t-item text-fg"}`}>{rowCopy(item)}</span>
            {item.kind === "ai_notice" && item.aiBody ? <span className="mt-1 block whitespace-pre-line t-body-compact text-fg-2">{item.aiBody}</span> : null}
            <span className="mt-1 block t-meta text-fg-3"><time dateTime={item.createdAt} className="font-mono tabular-nums">{stamp(item.createdAt)}</time>{item.readAt ? "" : " · Не прочитано"}</span>
          </button>
        </li>)}</ul>
        {page?.nextCursor ? <button type="button" disabled={locked} className={`${CONTROL} mt-3 w-full`} onClick={() => { setBusy(true); void load(page.nextCursor); }}>Показать ещё</button> : null}
      </section> : null}
    </div>
  );
}
