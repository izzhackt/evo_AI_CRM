import Link from "next/link";
import { ChevronRightIcon } from "lucide-react";

/** Помощник Gemini в чате WhatsApp — не агент каталога, своя страница `/ai-agent`. */
const GEMINI_HREF = "/ai-agent";
const GEMINI = "Помощник в чате WhatsApp";

/**
 * Тихая шапка хаба v2 (холст владельца 27.11.2026): «ИИ-агенты» слева, справа одна строка итогов за 7 дней по агентам роли и
 * ссылка на помощника в чате WhatsApp. На телефоне строка итогов уходит под заголовок, а ссылка — под список агентов.
 * Разметка шапки — как у `PageHeader` (`main > div > div > h1.t-page-title`): на неё опираются отступ и правила оболочки.
 */
export function NextHubHeader({ week }: Readonly<{ week: string | null }>) {
  return (
    <div data-slot="page-header" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-0.5 @2xl:ps-[1.125rem] @2xl:pe-4">
      <div className="flex min-w-0 items-center">
        <h1 className="t-page-title text-fg">ИИ-агенты</h1>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4">
        {week ? <p className="t-meta text-fg-3 tabular-nums" data-testid="v3-aia-week-line">{week}</p> : null}
        <Link href={GEMINI_HREF} data-testid="v3-aia-gemini" className="hidden min-h-11 items-center t-caption text-fg underline underline-offset-4 @2xl:inline-flex">
          {GEMINI}
        </Link>
      </div>
    </div>
  );
}

/** Та же ссылка на телефоне: строка с шевроном под списком агентов. */
export function NextHubGeminiPhone() {
  return (
    <Link
      href={GEMINI_HREF}
      data-testid="v3-aia-gemini-phone"
      className="flex min-h-12 items-center justify-between gap-2 ps-1 pe-3 t-label text-fg-2 hover:text-fg @2xl:hidden"
    >
      {GEMINI}
      <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-fg-3" />
    </Link>
  );
}
