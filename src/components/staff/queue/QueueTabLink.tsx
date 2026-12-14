"use client";

import { Loader2 } from "lucide-react";
import * as NextLink from "next/link";
import { useEffect, useRef, type ReactNode } from "react";

import { isRepeatTabClick } from "@/lib/tab-click";

const Link = NextLink.default;
const NOT_PENDING = Object.freeze({ pending: false });
// Статус перехода ссылки. Заглушки `next/link` в тестах отрисовки его не дают: тогда вкладка просто не показывает загрузку.
const useLinkStatus: () => Readonly<{ pending: boolean }> =
  typeof NextLink.useLinkStatus === "function" ? NextLink.useLinkStatus : () => NOT_PENDING;

/**
 * Ссылка вкладки-вида (`QueueViewTabs`): пока сервер отвечает, на ней крутится значок загрузки, а повторное нажатие (на
 * открывающуюся вкладку или на ту, где уже стоишь) нового запроса не шлёт. Нажатия с клавишами (новая вкладка браузера) —
 * как у обычной ссылки.
 */
export function QueueTabLink({ href, current, className, children }: Readonly<{
  href: string;
  current: boolean;
  className: string;
  children: ReactNode;
}>) {
  const pending = useRef(false);
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={current ? "page" : undefined}
      className={className}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (isRepeatTabClick({ pending: pending.current, href, here: window.location })) event.preventDefault();
      }}
    >
      {children}
      <TabPending onPending={(value) => { pending.current = value; }} />
    </Link>
  );
}

function TabPending({ onPending }: Readonly<{ onPending: (pending: boolean) => void }>) {
  const { pending } = useLinkStatus();
  useEffect(() => { onPending(pending); }, [pending, onPending]);
  if (!pending) return null;
  return (
    <>
      <Loader2 aria-hidden="true" size={14} className="shrink-0 text-fg-3 motion-safe:animate-spin" />
      <span className="sr-only">Открывается</span>
    </>
  );
}
