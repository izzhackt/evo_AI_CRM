"use client";

import { usePathname } from "next/navigation";
import { useMemo, useRef } from "react";

import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DIAL_COPY } from "@/lib/v3/telephony-dial";

import { PhoneLive } from "./PhoneLive";
import { PhonePad } from "./PhonePad";
import { usePhone } from "./PhoneProvider";
import { PhoneRecent } from "./PhoneRecent";

/**
 * Набор и последние звонки. Панель одна на оболочку и стоит у кнопки, которой её открыли: строка «Телефон» живёт внутри отдела, а в рейке —
 * внутри списка, который при нажатии закрывается. Само окно звонка — `PhoneWindow`, от этой панели не зависит.
 */
export function PhonePanel() {
  const context = usePhone();
  const pathname = usePathname();
  const anchor = context?.panel.anchor ?? null;
  const anchorRef = useMemo(() => ({ current: anchor }), [anchor]);
  // Щёлкнули мимо — фокус остаётся там, куда щёлкнули; закрыли иначе — возвращается на кнопку.
  const left = useRef(false);
  if (!context || !anchor) return null;
  const { phone, panel, setPanel, dialer } = context;
  const close = () => { setPanel({ ...panel, open: false }); dialer.clear(); };
  return (
    // Перешли на другую страницу — кнопка в меню уже другая, и панель закрыта.
    <Popover open={panel.open && panel.pathname === pathname} onOpenChange={(next) => { if (!next) close(); }}>
      {/* У пары «якорь — ref» в Radix тип без null; пустой якорь отсечён выше. */}
      <PopoverAnchor virtualRef={anchorRef as { current: HTMLElement }} />
      <PopoverContent side="right" align="start" sideOffset={12} aria-label="Телефон" className="w-80 gap-3" data-testid="v3-phone-panel"
        onOpenAutoFocus={(event) => {
          left.current = false;
          // Курсор сразу в поле номера: номер или имя печатают без лишнего нажатия. Поля нет (логин ВАТС не связан) — фокус обычный.
          const field = (event.currentTarget as HTMLElement).querySelector("input");
          if (field) { event.preventDefault(); field.focus({ preventScroll: true }); }
        }}
        onInteractOutside={(event) => {
          // Вторым нажатием панель закрывает сама кнопка.
          if (anchor.contains(event.target as Node)) event.preventDefault();
          else left.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!left.current) anchor.focus({ preventScroll: true });
        }}>
        <PhoneLive onShow={close} />
        {!phone.mapped ? <p className="text-fg-2">{DIAL_COPY.notMapped}</p> : (
          <Tabs defaultValue="pad">
            <TabsList aria-label="Телефон">
              <TabsTrigger value="pad">Набор</TabsTrigger>
              <TabsTrigger value="recent">Звонки{phone.missed ? <span className="tabular-nums">{phone.missed}</span> : null}</TabsTrigger>
            </TabsList>
            <TabsContent value="pad"><PhonePad onDialed={close} /></TabsContent>
            <TabsContent value="recent"><PhoneRecent onDialed={close} onNavigate={close} /></TabsContent>
          </Tabs>
        )}
      </PopoverContent>
    </Popover>
  );
}
