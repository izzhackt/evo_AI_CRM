import { StickyNoteIcon } from "lucide-react";

import { FeedNoteBody } from "@/components/staff/profile/FeedNoteBody";
import { shortPersonName } from "@/components/staff/queue/person-name";
import type { InboxNote } from "@/lib/v3/inbox-notes";
import { chatTime } from "@/lib/v3/whatsapp-chat";

/** Заметка по лиду в ленте чата (владелец 26.12.2026: «как в amoCRM»): карточка в рамке, не похожая на сообщение. */
export function InboxNoteCard({ note }: Readonly<{ note: InboxNote }>) {
  return (
    <li className="flex gap-2 rounded-ctl border border-border bg-surface-2 px-3 py-2" data-testid="v3-inbox-note">
      <StickyNoteIcon className="mt-0.5 size-4 shrink-0 text-fg-3" aria-hidden="true" />
      <div className="min-w-0">
        <p className="t-meta text-fg-3">
          Заметка · <span title={note.author}>{shortPersonName(note.author)}</span>
          {" · "}
          <time dateTime={note.at} className="tabular-nums">{chatTime(note.at)}</time>
        </p>
        <FeedNoteBody body={note.body} compact />
      </div>
    </li>
  );
}
