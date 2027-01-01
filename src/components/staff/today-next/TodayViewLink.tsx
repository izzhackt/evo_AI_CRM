"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { openAddressHash } from "../queue/useAddressHash";

/**
 * Ссылка на другой вид той же страницы «Сегодня»: всё уже на экране, поэтому меняется только адрес. Остаётся обычной ссылкой:
 * в новой вкладке открывается как всякая.
 */
export function TodayViewLink({ href, className, children }: Readonly<{ href: string; className?: string; children: ReactNode }>) {
  return (
    <Link
      href={href}
      prefetch={false}
      scroll={false}
      className={className}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openAddressHash(href);
      }}
    >
      {children}
    </Link>
  );
}
