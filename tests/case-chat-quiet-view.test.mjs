// «Переписка» (`/messages`): тихий вид сообщений и вложения-документы в окне просмотра (решение владельца 11.12.2026).
// Разметку даёт НАСТОЯЩАЯ страница с синтетическими данными (tests/e2e/chats-next-static-render.cjs --page-json): «сейчас» —
// воскресенье 27.09.2026, лента с сообщениями за позавчера, вчера и сегодня. Окно, загрузку файла и вёрстку на деле меряет
// тот же стенд в Chromium (--screenshots); здесь — что видит и что может сделать сотрудник в готовой ленте.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { caseChatDocumentTarget } from "../src/lib/platform-case-chat-document.ts";

const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/chats-next-static-render.cjs", import.meta.url)), "--page-json"],
  { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
)).map((page) => [page.name, page.html]));
const page = (scenario) => {
  const html = pages.get(`messages:${scenario}:admin-cookie`);
  assert.ok(html, scenario);
  return html;
};
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** Лента: от подписи «История переписки» до поля ответа. */
const feed = (html) => html.slice(html.indexOf('aria-label="История переписки"'));
/** Сообщение ленты по его номеру в фикстуре (последние цифры id). */
const message = (html, n) => {
  const start = html.indexOf(`id="case-message-cccccccc-9999-4999-8999-${String(n).padStart(12, "0")}"`);
  assert.ok(start > 0, `сообщение ${n}`);
  const next = html.indexOf('id="case-message-', start + 10);
  return html.slice(start, next < 0 ? undefined : next);
};

test("дни ленты: вчерашние сообщения подписаны «Вчера», сегодняшние — «Сегодня», старше — датой", () => {
  const days = [...feed(page("thread-quiet")).matchAll(/<span class="[^"]*t-meta[^"]*">([^<]+)<\/span><\/div><div class="group/gu)].map((match) => match[1]);
  assert.deepEqual(days, ["25 сентября", "Вчера", "Сегодня"]);
});

test("сообщение: время стоит в конце текста, автор — коротким именем с полным в подсказке", () => {
  const html = message(page("thread-quiet"), 31);
  assert.match(html, /<p[^>]*title="Нурай Образцова"[^>]*>Нурай О\.<\/p>/u);
  // Время — внутри абзаца текста, сразу после последнего слова, а не отдельной строкой под ним.
  assert.match(html, /визы\?<span[^>]*><time dateTime="2026-09-25T08:00:00\.000Z"/u);
  // Своё сообщение без автора на экране, для читалки — «Вы».
  const own = message(page("thread-quiet"), 32);
  assert.match(own, /sr-only[^>]*>Вы\. </u);
  assert.doesNotMatch(own, /Администратор/u);
});

test("вложение-документ: кнопка, открывающая окно просмотра, а не ссылка на вкладку «Документы»", () => {
  const html = message(page("thread-quiet"), 32);
  const button = html.match(/<button[^>]*aria-label="Открыть Паспорт"[^>]*>/u)?.[0];
  assert.ok(button, "есть кнопка открытия");
  assert.match(button, /aria-haspopup="dialog"/u);
  assert.doesNotMatch(html, /tab=documents/u, "ссылки на вкладку нет, пока файл не отказал");
});

test("вложение-задача остаётся ссылкой на задачу дела", () => {
  const html = message(page("thread-quiet"), 33);
  assert.match(html, /<a [^>]*href="\/tasks\?task=99999999-3333-4333-8333-000000000002&amp;kind=case&amp;case=dddddddd-2222-4222-8222-000000000001"/u);
  assert.doesNotMatch(html, /aria-haspopup="dialog"/u);
  // Сообщение без текста: время стоит под вложением своей строкой.
  assert.match(html, /<time dateTime="2026-09-26T05:05:00\.000Z"/u);
});

test("дело без куратора: документ называется, но не открывается, объясняется причина", () => {
  const html = message(page("thread-await-curator"), 32);
  assert.match(html, /data-testid="case-chat-attachment-await"/u);
  assert.match(text(html), /Паспорт/u);
  assert.doesNotMatch(html, /aria-label="Открыть Паспорт"|aria-haspopup="dialog"|tab=documents/u);
});

test("в ленте нет голоса и отправки файлов: вложения только ссылки дела", () => {
  const html = feed(page("thread-quiet"));
  assert.doesNotMatch(html, /голосов|type="file"|data-attachment-kind="voice"/iu);
});

const SLOT = "99999999-3333-4333-8333-000000000001";
const VERSION = "88888888-4444-4444-8444-000000000001";
const slotWith = (version, current = VERSION) => ({
  slots: [{ documentSlotId: SLOT, currentVersionId: current, versions: version ? [version] : [] }],
});
const version = (patch = {}) => ({ documentVersionId: VERSION, originalFilename: "passport.pdf", declaredMimeType: "application/pdf", downloadReady: true, ...patch });

test("файл дела для окна: готовая текущая версия PDF или фото открывается, остальное — нет", () => {
  assert.deepEqual(caseChatDocumentTarget(slotWith(version()), SLOT), { versionId: VERSION, fileName: "passport.pdf", kind: "pdf" });
  assert.equal(caseChatDocumentTarget(slotWith(version({ declaredMimeType: "image/jpeg" })), SLOT)?.kind, "image");
  assert.equal(caseChatDocumentTarget(slotWith(version({ downloadReady: false })), SLOT), null, "файл ещё проверяется");
  assert.equal(caseChatDocumentTarget(slotWith(version({ declaredMimeType: "application/msword" })), SLOT), null, "не PDF и не фото");
  assert.equal(caseChatDocumentTarget(slotWith(version(), null), SLOT), null, "версии у места ещё нет");
  assert.equal(caseChatDocumentTarget(slotWith(null), SLOT), null);
  assert.equal(caseChatDocumentTarget(slotWith(version()), "99999999-3333-4333-8333-0000000000ff"), null, "чужое место");
});
