"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { phoneDialText, phoneStateText, phoneTitle } from "@/lib/v3/phone";

import { QUEUE_SECONDARY } from "../queue/queue-buttons";
import { PhoneCallCard } from "./PhoneCallCard";
import { PhoneContactBlock } from "./PhoneContactBlock";
import { usePhone } from "./PhoneProvider";

/**
 * Окно звонка в правом нижнем углу любой страницы, в верхнем слое: его видно и поверх открытой панели. Фокус не забирает
 * (сотрудник может печатать), о звонке говорит читалке одной фразой. Кнопок «ответить», «сбросить», «удержать» здесь нет:
 * ВАТС Beeline не даёт CRM таких команд, трубку берут на телефоне.
 */
export function PhoneWindow() {
  const context = usePhone();
  const layer = useRef<HTMLDivElement>(null);
  const dial = context?.phone.dial ?? null;
  const calls = context?.shown ?? [];
  const open = context?.open ?? [];
  const visible = dial !== null || calls.length > 0;
  useEffect(() => {
    const element = layer.current;
    if (visible && element && typeof element.showPopover === "function" && !element.matches(":popover-open")) element.showPopover();
  }, [visible]);
  // Radix-панель закрывается от нажатия вне её: нажатие в окне звонка до неё не доходит, открытая форма не пропадёт.
  useEffect(() => {
    const element = layer.current;
    if (!visible || !element) return;
    const keep = (event: Event) => event.stopPropagation();
    element.addEventListener("pointerdown", keep);
    return () => element.removeEventListener("pointerdown", keep);
  }, [visible]);
  // Открытое окно или панель держат фокус внутри себя и отбирали бы его у заметки: текст пропадал, а пробел нажимал кнопку под ними. Слушатели
  // стоят с загрузки страницы, раньше любого из них: React о фокусе узнаёт, они — нет. Esc в заметке — только выйти из поля: иначе закрылось бы
  // окно под ней, а панель (`sheetEscape`) спрятала бы и сам звонок вместе с набранным.
  useEffect(() => {
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(layer.current?.contains(target));
    const keep = (event: FocusEvent) => { if (inside(event.type === "focusin" ? event.target : event.relatedTarget)) event.stopImmediatePropagation(); };
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !inside(event.target)) return;
      event.stopImmediatePropagation();
      (event.target as HTMLElement).blur();
    };
    document.addEventListener("focusin", keep);
    document.addEventListener("focusout", keep);
    document.addEventListener("keydown", leave, true);
    return () => {
      document.removeEventListener("focusin", keep);
      document.removeEventListener("focusout", keep);
      document.removeEventListener("keydown", leave, true);
    };
  }, []);
  if (!context || !visible) return null;
  const announced = calls.find((call) => call.phase === "ringing");
  return (
    <>
      <span role="status" className="sr-only">{announced ? `${phoneStateText(announced)}: ${phoneTitle(announced)}` : ""}</span>
      <div ref={layer} popover="manual" role="region" aria-label="Звонок" data-testid="v3-phone-window"
        className="pointer-events-auto inset-auto end-4 bottom-4 m-0 max-h-[calc(100dvh-2rem)] w-88 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto bg-transparent p-0 text-fg [&:popover-open]:flex">
        {dial ? (
          <section className="rounded-card border border-border bg-surface p-4 shadow-evo-lg" aria-label="Набор">
            <PhoneContactBlock title={phoneTitle(dial)} phone={dial.phone} contact={dial.contact} state={<span className="t-label text-fg">Звоним</span>} />
            <p className="mt-2 t-body-compact text-fg-2">{phoneDialText(dial.status)}</p>
            {dial.contact.leadId ? <Link href={`/profile?id=${dial.contact.leadId}`} className={`mt-3 ${QUEUE_SECONDARY}`}>Открыть карточку</Link> : null}
          </section>
        ) : null}
        {open.map((call) => <div key={call.callId} hidden={!calls.includes(call)}><PhoneCallCard call={call} /></div>)}
      </div>
    </>
  );
}
