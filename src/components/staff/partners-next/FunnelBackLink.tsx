"use client";

import Link from "next/link";
import { useState } from "react";

import { Icon } from "@/components/icons";

/**
 * «← Воронка продаж»: назад на доску с теми же фильтрами и к той же карточке партнёра. Адрес возврата стоит только в ссылке с
 * доски, а переход к другому партнёру его не несёт — поэтому он запоминается, пока открыт экран.
 */
export function FunnelBackLink({ href }: Readonly<{ href: string | null }>) {
  const [kept, setKept] = useState(href);
  if (href !== null && href !== kept) setKept(href);
  return kept === null ? null : (
    <Link href={kept} prefetch={false} className="inline-flex min-h-11 w-fit items-center gap-1.5 t-label text-fg-2 hover:text-fg hover:underline hover:underline-offset-4">
      <Icon name="arrow-left" size={16} />
      Воронка продаж
    </Link>
  );
}
