"use client";

import { useState, type ButtonHTMLAttributes } from "react";

import { Icon } from "@/components/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DIAL_COPY } from "@/lib/v3/telephony-dial";

import { PhoneLive } from "./PhoneLive";
import { PhonePad } from "./PhonePad";
import { usePhone } from "./PhoneProvider";
import { PhoneRecent } from "./PhoneRecent";

/**
 * «Телефон» — строка меню под «Поиском», на каждой странице. Число — пропущенные, которым не перезвонили за сутки.
 * Открывает набор и последние звонки сбоку от меню; само окно звонка — `PhoneWindow`, от этой панели не зависит.
 */
export function PhoneButton({ className, labelClassName, badgeClassName, hint }: Readonly<{
  className: string; labelClassName: string; badgeClassName: string;
  hint: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur">;
}>) {
  const context = usePhone();
  const [open, setOpen] = useState(false);
  if (!context) return null;
  const { phone } = context;
  const live = phone.dial !== null || phone.calls.some((call) => call.phase !== "ended");
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); context.dialer.clear(); }}>
      <PopoverTrigger asChild>
        <button type="button" className={className} data-testid="v3-phone-trigger" {...hint}
          aria-label={`Телефон${live ? ", идёт звонок" : ""}${phone.missed ? `, без перезвона: ${phone.missed}` : ""}`}>
          <Icon name="phone" size={18} className="shrink-0" />
          <span className={labelClassName}>{live ? "Идёт звонок" : "Телефон"}</span>
          {phone.missed ? <span aria-hidden="true" className={badgeClassName}>{phone.missed > 99 ? "99+" : phone.missed}</span> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" sideOffset={12} aria-label="Телефон" className="w-80 gap-3" data-testid="v3-phone-panel"
        onOpenAutoFocus={(event) => {
          // Курсор сразу в поле номера: номер или имя печатают без лишнего нажатия. Поля нет (логин ВАТС не связан) — фокус обычный.
          const field = (event.currentTarget as HTMLElement).querySelector("input");
          if (field) { event.preventDefault(); field.focus({ preventScroll: true }); }
        }}>
        <PhoneLive onShow={() => setOpen(false)} />
        {!phone.mapped ? <p className="text-fg-2">{DIAL_COPY.notMapped}</p> : (
          <Tabs defaultValue="pad">
            <TabsList aria-label="Телефон">
              <TabsTrigger value="pad">Набор</TabsTrigger>
              <TabsTrigger value="recent">Звонки{phone.missed ? <span className="tabular-nums">{phone.missed}</span> : null}</TabsTrigger>
            </TabsList>
            <TabsContent value="pad"><PhonePad onDialed={() => setOpen(false)} /></TabsContent>
            <TabsContent value="recent"><PhoneRecent onDialed={() => setOpen(false)} onNavigate={() => setOpen(false)} /></TabsContent>
          </Tabs>
        )}
      </PopoverContent>
    </Popover>
  );
}
