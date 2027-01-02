"use client";

import { usePathname } from "next/navigation";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { usePhone } from "./PhoneProvider";

/** Кнопка, у которой встанет панель: сама строка, а в рейке — значок отдела, ведь список со строкой сразу закроется. */
function anchorOf(row: HTMLElement): HTMLElement {
  const list = row.closest("[popover]");
  return list ? document.querySelector<HTMLElement>(`[popovertarget="${CSS.escape(list.id)}"]`) ?? row : row;
}

/** «Телефон» — строка отдела «Продажи» (владелец 02.01.2027). Открывает набор и последние звонки (`PhonePanel`) сбоку от меню. */
export function PhoneButton({ className, labelClassName, icon, hint, onOpen }: Readonly<{
  className: string; labelClassName?: string; /** Значок с числом пропущенных. */ icon: ReactNode;
  hint?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur">;
  /** Закрыть всплывающий список рейки, из которого нажали. */
  onOpen?: () => void;
}>) {
  const context = usePhone();
  const pathname = usePathname();
  if (!context) return null;
  const { phone, panel, setPanel, dialer } = context;
  const live = phone.dial !== null || phone.calls.some((call) => call.phase !== "ended");
  const open = panel.open && panel.pathname === pathname;
  return (
    <button type="button" className={className} data-testid="v3-phone-trigger" aria-haspopup="dialog" aria-expanded={open} {...hint}
      aria-label={`Телефон${live ? ", идёт звонок" : ""}${phone.missed ? `, без перезвона: ${phone.missed}` : ""}`}
      onClick={(event) => {
        const anchor = anchorOf(event.currentTarget);
        onOpen?.();
        dialer.clear();
        setPanel({ open: !open, anchor, pathname });
      }}>
      {icon}
      <span className={labelClassName}>{live ? "Идёт звонок" : "Телефон"}</span>
    </button>
  );
}
