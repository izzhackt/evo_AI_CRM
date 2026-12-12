import { PLATFORM_ORGANIZATION_TIMEZONE } from "@/lib/platform-organization-time";
import { chatTime } from "@/lib/v3/whatsapp-chat";
import type { LeadPaneFile } from "@/lib/v3/inbox-lead-pane";

const LINK = "inline-flex min-h-11 items-center t-label text-fg underline decoration-fg-3 underline-offset-2 hover:decoration-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const SHORT_DAY = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", timeZone: PLATFORM_ORGANIZATION_TIMEZONE });

function fileMeta(file: LeadPaneFile): string {
  const date = Number.isFinite(Date.parse(file.at)) ? `${SHORT_DAY.format(new Date(file.at))} ${chatTime(file.at)}` : null;
  return [file.kind, file.sizeLabel, date].filter(Boolean).join(" · ");
}

/**
 * Файлы этой переписки (решение владельца 11.12.2026: «Сделка + файлы чата»): список из уже загруженных сообщений,
 * новые сверху, сворачивается. Имя открывает просмотр, «Скачать» — файл; строка — имя и одна строка сведений.
 */
export function LeadPaneFiles({ files }: Readonly<{ files: readonly LeadPaneFile[] }>) {
  if (files.length === 0) return null;
  return (
    <details className="group border-t border-border" data-testid="v3-lead-pane-files">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 t-section text-fg [&::-webkit-details-marker]:hidden">
        <span>Файлы чата</span>
        <span className="t-meta text-fg-2">{files.length}</span>
      </summary>
      <ul className="divide-y divide-border pb-2" aria-label="Файлы этой переписки">
        {files.map((file) => (
          <li key={file.key} className="min-w-0 py-1.5">
            <p className="min-w-0 break-words t-body-compact text-fg" title={file.title}>
              {file.previewHref ? <a href={file.previewHref} target="_blank" rel="noreferrer" className={LINK}>{file.title}</a> : file.title}
            </p>
            <p className="t-meta text-fg-2">{fileMeta(file)}</p>
            {file.downloadHref ? <a href={file.downloadHref} className={LINK}>Скачать</a> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
