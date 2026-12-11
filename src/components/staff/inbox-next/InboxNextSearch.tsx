import { ArrowDownUpIcon, SearchIcon } from "lucide-react";

import { Input } from "@/components/ui/input";
import { SORT_OPTIONS, type InboxView } from "@/components/staff/Inbox";
import { ChatLinkMenu } from "@/components/staff/chats-next/ChatLinkMenu";

/**
 * Поиск и «Сортировка» (кнопка-значок) в одной строке над списком диалогов. Поиск — обычная форма GET на тот же адрес (без JavaScript работает так же;
 * порядок «Неотвеченные» едет скрытым полем); лупа в поле и есть «Найти». Порядок — не фильтр: меняет порядок, а не состав.
 */
export function InboxNextSearch({ view }: Readonly<{ view: InboxView }>) {
  return (
    <div className="flex items-center gap-2 border-b border-border p-3">
      <form action="/inbox" method="get" role="search" className="min-w-0 flex-1">
        {view.tab !== "all" ? <input type="hidden" name="tab" value={view.tab} /> : null}
        {view.sort === "unanswered" ? <input type="hidden" name="sort" value="unanswered" /> : null}
        <label htmlFor="v3-inbox-search" className="sr-only">Найти диалог</label>
        <div className="relative">
          <button
            type="submit"
            aria-label="Найти"
            className="absolute inset-y-0 start-0 inline-flex w-11 items-center justify-center rounded-ctl text-fg-3 hover:text-fg focus-visible:-outline-offset-2"
          >
            <SearchIcon aria-hidden="true" className="size-[18px]" />
          </button>
          <Input
            id="v3-inbox-search"
            name="q"
            type="search"
            enterKeyHint="search"
            maxLength={200}
            defaultValue={view.searchQuery ?? ""}
            placeholder="Имя, телефон или текст"
            className="ps-11"
          />
        </div>
      </form>
      <div className="flex shrink-0" data-testid="v3-inbox-sort">
        <ChatLinkMenu
          label="Сортировка"
          triggerIcon={ArrowDownUpIcon}
          valueLabel={SORT_OPTIONS.find((option) => option.sort === view.sort)?.valueLabel ?? null}
          options={SORT_OPTIONS.map((option) => ({ key: option.sort, label: option.label, href: view.sortHrefs[option.sort], selected: option.sort === view.sort }))}
        />
      </div>
    </div>
  );
}
