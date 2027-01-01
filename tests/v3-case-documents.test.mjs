import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import * as view from "../src/components/staff/profile/documents-view.ts";

// Вкладка «Документы» дела (Э8.1). Разметка — настоящие компоненты вкладки,
// отрисованные статическим рендером с синтетическими данными
// (tests/e2e/case-documents-static-render.cjs --json), до гидратации.
const rendered = new Map(JSON.parse(execFileSync(process.execPath,
  [new URL("./e2e/case-documents-static-render.cjs", import.meta.url).pathname, "--json"],
  { encoding: "utf8", maxBuffer: 1 << 26 })).map(({ name, html }) => [name, html]));

test("there is no state filter: no chips, no doc_state address, one list", () => {
  for (const name of ["DOCUMENT_STATE_FILTERS", "documentStateTabs", "filterDocumentGroups", "parseDocumentStateFilter", "documentMovedText"]) {
    assert.equal(name in view, false, `${name} is gone`);
  }
  for (const html of rendered.values()) {
    assert.doesNotMatch(html, /Документы по состоянию|queue-view-tabs|doc_state|v3-document-moved/u);
  }
});

test("one state word per row from the shared slot-status dictionary, never red", () => {
  assert.deepEqual(view.documentStatusChip("approved"), { label: "Принят", tone: "ok" });
  assert.deepEqual(view.documentStatusChip("submitted"), { label: "На проверке", tone: "info" });
  assert.deepEqual(view.documentStatusChip("correction_required"), { label: "Нужно исправить", tone: "warn" });
  assert.deepEqual(view.documentStatusChip("rejected"), { label: "Отклонён", tone: "warn" });
  assert.deepEqual(view.documentStatusChip("required"), { label: "Не загружен", tone: "neutral" });
  assert.equal(view.documentStatusChip("draft"), null, "an unknown key is not shown raw");
});

test("the tab shows «N из M принято», no filter chips and one chip per row", () => {
  const html = rendered.get("all");
  assert.match(html, /data-progress="2\/9"><span class="t-body-compact text-fg">2 из 9 принято<\/span>/u);
  assert.doesNotMatch(html, /tabular-nums text-fg-3">\d+<\/span><\/a>/u, "no filter chips with counts");
  const rows = html.split('data-testid="v3-document-item"').slice(1);
  assert.equal(rows.length, 9);
  for (const row of rows) {
    const chips = row.slice(0, row.indexOf("</li>")).match(/class="v3-chip t-caption"/gu) ?? [];
    assert.equal(chips.length, 1, "exactly one state word per row");
  }
  // Rows keep their anchors for links from the feed.
  assert.match(html, /<li id="document-88888888-5555-4555-8555-000000000001"/u);
  // Dates: the current version's upload moment, Bishkek time, mono; the year only when it is not this year.
  assert.match(html, /<time dateTime="2026-09-18T10:58:00.000Z" class="font-mono tabular-nums">18\.09 16:58<\/time>/u);
  assert.match(html, /<time dateTime="2025-12-03T08:00:00.000Z" class="font-mono tabular-nums">03\.12\.25 14:00<\/time>/u);
  assert.doesNotMatch(html, /сент\.|UTC|Принятый файл доступен для скачивания/u);
  // The reason the student sees stays on the returned row.
  assert.match(html, /Причина для студента: <span class="text-fg">Нужен светлый фон, без очков\.<\/span>/u);
  // The tab has no «Извлечение» and no «Распознавание»: the recognition was never switched on and is gone from the card.
  assert.doesNotMatch(html, /звлеч|Распознавание/u);
});

test("the decision is in the row: dark «Принять» and «Вернуть…»; no solid red on the tab", () => {
  const html = rendered.get("all");
  const approve = html.match(/<button type="button" class="([^"]+)"[^>]*data-testid="v3-document-approve"/u);
  assert.ok(approve, "«Принять» is in the row");
  assert.match(approve[1], /\bbg-fg\b/u, "dark neutral confirmation");
  assert.equal((html.match(/data-testid="v3-document-approve"/gu) ?? []).length, 2, "only the two submitted rows can be decided");
  assert.equal((html.match(/data-testid="v3-document-return"/gu) ?? []).length, 2);
  assert.doesNotMatch(html, /\bbg-accent\b/u, "the one solid red of the page is the header's «Принять дело», not on the tab");
  assert.doesNotMatch(html, /Сохранить решение|Проверить документ/u);
});

test("«Принять» and «Вернуть…» keep their place while «Просмотреть» waits for the file check", () => {
  const html = rendered.get("all");
  const rowOf = (n) => {
    const start = html.indexOf(`<li id="document-88888888-5555-4555-8555-${String(n).padStart(12, "0")}"`);
    return html.slice(start, html.indexOf("</li>", start));
  };
  assert.match(rowOf(3), /<span aria-hidden="true" class="invisible hidden @min-\[52rem\]\/documents:inline-flex" data-testid="v3-document-preview-slot">/u);
  assert.doesNotMatch(rowOf(2), /v3-document-preview-slot/u, "a ready file shows the real «Просмотреть»");
  assert.doesNotMatch(rowOf(1), /v3-document-preview-slot/u, "no slot without a decision");
});

test("the tab has no case recognition history", () => {
  for (const [name, html] of rendered) assert.doesNotMatch(html, /data-testid="document-recognition"/u, `${name}: no recognition history`);
});

test("upload: a hidden field under a visible «Загрузить файл», the hint, no separate «Сохранить»", () => {
  const html = rendered.get("all");
  const forms = html.split('data-testid="v3-document-upload-form"').slice(1).map((part) => part.slice(0, part.indexOf("</form>")));
  assert.ok(forms.length >= 3);
  for (const form of forms) {
    assert.doesNotMatch(form, /type="submit"|Сохранить/u);
    assert.match(form, /<input type="hidden" name="request_id" value="12000000-/u);
    // Before hydration the choice would be lost: the field is unavailable until then.
    const field = form.match(/<input[^>]*type="file"[^>]*>/u)?.[0] ?? "";
    assert.match(field, /name="file"/u);
    assert.match(field, /disabled=""/u);
  }
  const visible = forms.filter((form) => form.includes("Загрузить файл"));
  assert.equal(visible.length, 3, "the three missing documents");
  for (const form of visible) {
    assert.match(form, /class="sr-only"/u);
    assert.ok(form.includes('accept="application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx"'), "the picker offers PDF, JPEG, PNG and Word .docx");
    assert.doesNotMatch(form, /PDF, JPEG, PNG, Word · до 25 МБ/u, "the formats are said once for the list, not beside every button");
  }
  assert.equal((html.match(/PDF, JPEG, PNG, Word · до 25 МБ/gu) ?? []).length, 1);
  assert.match(html, /<p class="t-meta text-fg-2" data-testid="v3-document-upload-hint">Загрузка: PDF, JPEG, PNG, Word · до 25 МБ<\/p>/u);
});

test("rare actions sit in the row's «⋯»; «+ Документ» is quiet and reveals the forms", () => {
  const html = rendered.get("all");
  assert.match(html, /aria-label="Ещё по документу: Аттестат"/u);
  const menu = html.slice(html.indexOf('aria-label="Ещё по документу: Аттестат"'));
  const items = [...menu.slice(0, menu.indexOf("</div>")).matchAll(/>(Скачать|Заменить файл|Изменить пункт|Связи|Убрать в архив…)</gu)].map((match) => match[1]);
  assert.deepEqual(items, ["Скачать", "Заменить файл", "Изменить пункт", "Убрать в архив…"]);
  const toggle = html.match(/<button type="button" class="([^"]+)" aria-expanded="false" aria-controls="case-documents-add"[^>]*data-testid="v3-document-add-toggle"/u);
  assert.ok(toggle, "«+ Документ» controls the add region");
  assert.doesNotMatch(toggle[1], /bg-accent|bg-fg\b/u, "quiet, not a solid button");
  assert.match(html, /<div id="case-documents-add" hidden="" /u, "the forms are closed while the checklist has items");
});

test("one empty state: an empty checklist", () => {
  const empty = rendered.get("empty");
  assert.doesNotMatch(empty, /из \d+ принято|data-testid="queue-view-tabs"/u, "no read numbers without a checklist");
  assert.equal((empty.match(/data-testid="v3-document-empty"/gu) ?? []).length, 1);
  assert.match(empty, /Чек-лист пока пуст\. Нажмите «Применить базовый чек-лист» или добавьте документы вручную — формы выше\./u);
  assert.doesNotMatch(empty, /v3-document-add-toggle|Шаблонов чек-листа/u, "the open forms need no toggle and no second empty sentence");
  assert.match(empty, /<div id="case-documents-add" class=/u, "an empty checklist opens the forms");
  assert.match(empty, /Применить базовый чек-лист/u);
  for (const html of rendered.values()) {
    assert.ok((html.match(/data-testid="v3-document-empty"/gu) ?? []).length <= 1);
    assert.doesNotMatch(html, /Требований нет|ещё не назначены/u);
  }
});

test("before the Portal opens an empty case with a country list says the list will assemble, and does not open the forms by itself", () => {
  const html = rendered.get("portal-closed");
  assert.match(html, />Список соберётся сам после открытия Портала\.<\/p>/u);
  assert.doesNotMatch(html, /Чек-лист пока пуст|Чек-лист пуст/u, "no «add them by hand» advice: a hand-added item would cancel the list");
  assert.match(html, /<div id="case-documents-add" hidden="" /u, "the forms wait behind «+ Документ»");
  assert.match(html, /data-testid="v3-document-add-toggle"/u);
  assert.match(html, /Если добавить пункт сейчас, готовый список не соберётся\./u, "the risk is said inside the forms");
  // Пункт уже был (убран в архив) — база список не соберёт: прежняя подсказка и открытые формы.
  const removed = rendered.get("portal-closed-removed");
  assert.doesNotMatch(removed, /Список соберётся сам|готовый список не соберётся/u);
  assert.match(removed, /<div id="case-documents-add" class=/u);
});

test("role preview stays read-only: no upload, no decision, no checklist change", () => {
  const html = rendered.get("preview");
  assert.match(html, /В режиме этой роли документы доступны только для просмотра\./u);
  assert.doesNotMatch(html, /v3-document-upload-form|v3-document-approve|v3-document-return|v3-document-add-toggle|v3-document-checklist-create/u);
  assert.doesNotMatch(html, />(?:Заменить файл|Изменить пункт|Убрать в архив…)</u);
  assert.match(html, /data-testid="v3-document-download"/u, "download stays for a readable file");
});

test("«Новый документ» is a choice: the country documents the case lacks first, other kinds next, «Другое…» last; the group is a choice too", () => {
  const form = (name) => {
    const html = rendered.get(name);
    const start = html.indexOf('data-testid="v3-document-checklist-create"');
    return html.slice(start, html.indexOf("</form>", start));
  };
  const options = (html, field) => {
    const select = html.slice(html.indexOf(`name="${field}"`), html.indexOf("</select>", html.indexOf(`name="${field}"`)));
    return [...select.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)<\/option>/gu)].map(([, value, label]) => [value, label]);
  };
  const html = form("all");
  assert.doesNotMatch(html, /name="group_label"|Например, справка из банка/u, "no free name, no free group");
  const country = html.slice(html.indexOf('<optgroup label="Документы страны">'), html.indexOf("</optgroup>"));
  // The China list without the kinds the case already has by code (passport, police, medical, motivation); the case has one
  // attestat, so the list offers its second item of that kind («Диплом», 455) as the attestat choice; items
  // without a code («Фото 3×4», «Выписка из банка») do not hide a kind.
  assert.deepEqual([...country.matchAll(/<option value="([^"]+)"/gu)].map(([, value]) => value),
    ["photo", "attestat", "transcript", "language_certificate", "csca_result", "bank_statement", "recommendation_letter",
      "parents_documents", "study_certificate", "parental_consent", "birth_certificate"]);
  const kinds = options(html, "kind");
  assert.deepEqual(kinds[0], ["", "Выберите документ"]);
  assert.deepEqual(kinds.at(-1), ["other", "Другое…"]);
  assert.ok(kinds.some(([value]) => value === "passport"), "a kind the case has stays among the other kinds");
  assert.equal(new Set(kinds.map(([value]) => value)).size, kinds.length, "each kind is offered once");
  const groups = options(html, "group");
  assert.deepEqual(groups.map(([value]) => value), ["core", "admission", "visa", "after_arrival", "contracts_payments", "other"],
    "the six stage groups; a new item starts in «Другое» until a kind is chosen");
  assert.ok(!groups.some(([value]) => value === "import_unsorted"), "the import review group is not a choice");
  // An empty case of a direction with a list offers its whole list first.
  const empty = form("empty");
  assert.equal((empty.slice(empty.indexOf('<optgroup label="Документы страны">'), empty.indexOf("</optgroup>")).match(/<option /gu) ?? []).length, 15,
    "17 items, one choice per kind: the diploma and the second letter wait behind the attestat and the first letter");
});
