import { DocumentPreviewButton, PREVIEW_LINK } from "../../DocumentPreviewButton";
import type { CaseHistoryRemoved as Removed } from "../../case-history-view";
import { caseMomentLabel } from "../../case-work-view";

/**
 * Под строкой «Удалён пункт „…“» в «Истории»: причина и файлы убранного пункта с «Просмотреть» и «Скачать» — те же действия,
 * адреса и права, что были у «Истории удалённых пунктов» на «Документах» (сервер повторяет проверку на каждом скачивании).
 */
export function CaseHistoryRemoved({ removed, today }: Readonly<{ removed: Removed; today: string }>) {
  return (
    <div className="mt-1" data-testid="v3-history-removed">
      <p className="break-words t-meta text-fg-2">Причина: {removed.reason}</p>
      {removed.versions.length === 0 ? (
        <p className="mt-1 t-meta text-fg-2">Файлы к пункту не загружались.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border border-t border-border">
          {removed.versions.map((version) => (
            <li key={version.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2" data-testid="v3-removed-document-version">
              <div className="min-w-0 flex-1 max-sm:basis-full">
                <p className="truncate t-body-compact text-fg">{version.filename} · версия {version.versionNumber}</p>
                <p className="t-meta text-fg-2">
                  {version.submittedBy} · <time dateTime={version.submittedAt} className="font-mono tabular-nums">{caseMomentLabel(version.submittedAt, today)}</time>
                </p>
              </div>
              {version.downloadReady ? (
                <div className="flex flex-wrap items-center gap-2">
                  <DocumentPreviewButton versionId={version.id} filename={version.filename} versionNumber={version.versionNumber} />
                  <a href={`/api/v2/document-versions/${version.id}/download`} className={PREVIEW_LINK} data-testid="v3-removed-document-download">Скачать</a>
                </div>
              ) : (
                <span className="t-meta text-fg-2">Скачивание недоступно</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
