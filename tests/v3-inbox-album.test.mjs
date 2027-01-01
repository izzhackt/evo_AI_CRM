// Пакет фото в чате /inbox как один альбом (владелец 01.01.2027): подпись файла, сборка в альбом, состояние каждого
// файла, порядок в ленте и строка в списке чатов. Всё это только показ — тексты сообщений и отправка прежние.
// Данные синтетические. Вид и поведение на экране меряют tests/ui-next-chats.test.mjs и
// tests/e2e/chats-next-album-checks.cjs.
import assert from "node:assert/strict";
import test from "node:test";

import { ALBUM_ECHO_MS, albumAck, albumFileState, albumNote, albumRefreshDelay } from "../src/components/staff/inbox/album-state.ts";
import { groupAlbums } from "../src/components/staff/inbox/feed-albums.ts";
import { feedEntries } from "../src/components/staff/inbox/feed-entries.ts";
import { parseQuickReplyFileCaption, quickReplyFileCaption } from "../src/lib/v3/quick-replies.ts";
import { inboxPreviewLine, outgoingBubbles } from "../src/lib/v3/whatsapp-chat.ts";

const PACK = "Кампус «Пример»";
const at = (second) => new Date(Date.UTC(2026, 9, 6, 7, 0, second)).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const photo = (extra = {}) => ({
  mediaId: id(900), kindLabel: "Изображение", fileName: "a.jpeg", mimeType: "image/jpeg", fileSizeLabel: "1 КБ",
  state: "available", stateLabel: "Вложение готово.", previewHref: "data:,x", downloadHref: "data:,x", attachable: false, ...extra,
});
const message = (n, second, body, extra = {}) => ({
  id: id(n), inbound: false, body, createdAt: at(second), origin: "crm", senderName: "Айгерим Синтетическая",
  senderIsViewer: true, ack: "DEVICE", media: [], ...extra,
});
const file = (n, second, name = `photo_${n}.jpeg`, extra = {}) =>
  message(n, second, quickReplyFileCaption(name, PACK), { media: [photo()], ...extra });
const bubble = (key, second, name, extra = {}) => ({
  key, autoreply: false, text: quickReplyFileCaption(name, PACK), at: at(second), authorName: null, authorIsViewer: true,
  state: "queued", attemptId: null, readback: null, readbackSettled: false, refusal: null, isFile: true,
  localRequestId: key, resend: null, ...extra,
});
const feed = (messages, bubbles = []) => groupAlbums(feedEntries(messages, bubbles, [], false));
const shape = (rows) => rows.filter((row) => row.kind !== "day")
  .map((row) => row.kind === "album" ? `album:${row.files.length}` : row.kind);

test("подпись пакетного файла разбирается обратно; набранный текст и метка Wazzup остаются текстом", () => {
  assert.deepEqual({ ...parseQuickReplyFileCaption(quickReplyFileCaption("photo_01.jpeg", PACK)) }, { pack: PACK, name: "photo_01.jpeg", kind: "photo" });
  assert.deepEqual({ ...parseQuickReplyFileCaption(quickReplyFileCaption("Цены.pdf", PACK)) }, { pack: PACK, name: "Цены.pdf", kind: "document" });
  assert.equal(parseQuickReplyFileCaption(quickReplyFileCaption("Тур.mp4", "A · B")).pack, "A · B");
  // Имя начинается с названия пакета — подпись называет только имя (506).
  assert.deepEqual({ ...parseQuickReplyFileCaption(quickReplyFileCaption(`${PACK} 2.png`, PACK)) }, { pack: null, name: `${PACK} 2.png`, kind: "photo" });
  for (const typed of ["📎 Возьмите с собой паспорт", "📎 Фото — откройте в WhatsApp продаж", "📎 список.pdf\nи ещё фото паспорта", "Смотрите photo_01.jpeg", "📎 "]) {
    assert.equal(parseQuickReplyFileCaption(typed), null, typed);
  }
});

test("описание и десять фото с PDF — один текст и один альбом; порядок файлов сохраняется", () => {
  const files = [...Array.from({ length: 10 }, (_, index) => file(index + 2, 10 + index * 4)), file(12, 52, "Цены.pdf", { media: [photo({ mimeType: "application/pdf" })] })];
  const rows = feed([message(1, 0, "Вот кампус"), ...files]);
  assert.deepEqual(shape(rows), ["message", "album:11"]);
  const album = rows.at(-1);
  assert.equal(album.pack, PACK);
  assert.deepEqual(album.files.map((item) => item.kind), [...Array(10).fill("photo"), "document"]);
  assert.deepEqual(album.files.map((item) => item.name).slice(0, 3), ["photo_2.jpeg", "photo_3.jpeg", "photo_4.jpeg"]);
});

test("текст между файлами, другой пакет, другой автор или минута паузы начинают новый альбом", () => {
  assert.deepEqual(shape(feed([file(1, 0), message(2, 4, "Это общежитие"), file(3, 8)])), ["album:1", "message", "album:1"]);
  assert.deepEqual(shape(feed([file(1, 0), message(2, 4, quickReplyFileCaption("x.jpeg", "Другой"), { media: [photo()] })])), ["album:1", "album:1"]);
  assert.deepEqual(shape(feed([file(1, 0), file(2, 4, "b.jpeg", { senderIsViewer: false, senderName: "Бермет С." })])), ["album:1", "album:1"]);
  assert.deepEqual(shape(feed([file(1, 0), file(2, 60)])), ["album:1", "album:1"]);
  assert.deepEqual(shape(feed([file(1, 0), file(2, 59)])), ["album:2"]);
});

test("фото клиента, фото без пакета и набранный текст выглядят как раньше", () => {
  const incoming = message(1, 0, "📎 Фото — откройте в WhatsApp продаж", { inbound: true, origin: "client", media: [photo()] });
  assert.deepEqual(shape(feed([incoming, { ...incoming, id: id(2) }])), ["message", "message"]);
  // Наши фото не из пакета (с телефона, из amoCRM) остаются обычными сообщениями.
  assert.deepEqual(shape(feed([message(1, 0, "", { origin: "phone", media: [photo()] })])), ["message"]);
  // Набранный и не ушедший текст, похожий на подпись, не превращается в плитку: браузер знает, что это не файл.
  const typed = bubble("t", 5, "x.png", { text: "📎 скиньте скрин в формате .png", isFile: false, state: "rejected" });
  assert.deepEqual(shape(feed([], [typed])), ["outgoing"]);
  // Сервер отказал ему как файлу без вложения: слова всё равно остаются на экране.
  assert.deepEqual(shape(feed([], [{ ...typed, isFile: true, failureCode: "file_unavailable", localRequestId: null }])), ["outgoing"]);
  // Записанная сервером отправка без пометки: пока уходит — файл по подписи, отказ или неизвестный итог — обычный текст.
  const server = (state) => bubble("s", 5, "a.jpeg", { isFile: false, localRequestId: null, state });
  assert.deepEqual(shape(feed([], [server("sending")])), ["album:1"]);
  for (const state of ["rejected", "unknown", "stalled"]) assert.deepEqual(shape(feed([], [server(state)])), ["outgoing"], state);
});

test("«Повторить» с другого устройства: файл пакета остаётся файлом и остаётся в альбоме", () => {
  const resent = {
    requestId: "r", text: quickReplyFileCaption("photo_01.jpeg", PACK), sourceMessageId: id(1), createdAt: at(0), state: "sending",
    messageId: null, attemptId: id(2), refusal: null, queuedAnswers: 0, dispatched: true, resent: true,
  };
  const [own] = outgoingBubbles([], [resent], new Set(), new Set(["r"]), Date.parse(at(1)));
  assert.equal(own.isFile, true);
  assert.deepEqual(shape(feed([], [own])), ["album:1"]);
});

test("тот же пакет, отправленный заново через час, — новый альбом", () => {
  assert.deepEqual(shape(feed([file(1, 0)], [bubble("b", 3600, "photo_1.jpeg")])), ["album:1", "album:1"]);
});

test("очередь браузера не обгоняет файл, который уходит сейчас", () => {
  const sending = bubble("w", 20, "photo_01.jpeg", { localRequestId: "a" });
  const rows = feed([], [bubble("b", 0, "photo_02.jpeg"), bubble("c", 0, "photo_03.jpeg"), sending]);
  assert.deepEqual(rows.at(-1).files.map((item) => item.name), ["photo_01.jpeg", "photo_02.jpeg", "photo_03.jpeg"]);
});

test("отказ и неизвестный итог не переезжают под новые сообщения и не попадают в новый альбом", () => {
  for (const state of ["unknown", "lost", "rejected", "refused", "stuck", "stalled"]) {
    // Старый файл нажат в 00:00, потом ушёл текст и заново — пакет.
    const rows = feed([message(1, 100, "Ещё раз"), file(2, 104, "photo_01.jpeg")], [bubble("old", 0, "photo_02.jpeg", { state })]);
    assert.deepEqual(shape(rows), ["album:1", "message", "album:1"], state);
    assert.equal(rows.filter((row) => row.kind === "album")[0].files[0].name, "photo_02.jpeg", state);
  }
});

test("два разных пакета не склеиваются, когда у первого подпись без названия", () => {
  const short = (n, second, name) => message(n, second, quickReplyFileCaption(name, PACK), { media: [photo()] });
  const other = message(3, 8, quickReplyFileCaption("x.jpeg", "Общежитие"), { media: [photo()] });
  // «Кампус 1.jpeg» — имя с названия другого пакета: подпись его не повторяет.
  const first = message(1, 0, "📎 Корпус 1.jpeg", { media: [photo()] });
  assert.deepEqual(shape(feed([first, other])), ["album:1", "album:1"]);
  assert.deepEqual(shape(feed([short(1, 0, `${PACK} 1.jpeg`), short(2, 4, "photo_2.jpeg")])), ["album:2"]);
  assert.deepEqual(shape(feed([short(1, 0, `${PACK} 1.jpeg`), message(2, 4, "📎 Корпус 2.jpeg", { media: [photo()] }), other])), ["album:2", "album:1"]);
});

test("пока эхо приходит по одному и файлы ждут очереди, альбом один, с тем же ключом и в прежнем порядке", () => {
  const text = message(1, 30, "Вот кампус");
  const sent = file(2, 34, "photo_01.jpeg", { media: [] });
  // Очередь браузера помнит время нажатия (00:00) — раньше уже отправленных сообщений.
  const waiting = [bubble("b", 0, "photo_02.jpeg"), bubble("c", 0, "photo_03.jpeg")];
  const before = feed([text, sent], waiting);
  assert.deepEqual(shape(before), ["message", "album:3"]);
  assert.deepEqual(before.at(-1).files.map((item) => item.name), ["photo_01.jpeg", "photo_02.jpeg", "photo_03.jpeg"]);
  const after = feed([text, sent, file(3, 70, "photo_02.jpeg"), file(4, 75, "photo_03.jpeg")]);
  assert.deepEqual(shape(after), ["message", "album:3"]);
  assert.equal(after.at(-1).key, before.at(-1).key);
});

test("неизвестный итог — не «не ушло»; повторяемая загрузка — «загружается»", () => {
  const rows = feed(
    [file(1, 0, "a.jpeg", { media: [photo({ state: "unavailable", previewHref: null, retrying: true })] }),
      file(2, 4, "b.jpeg", { media: [photo({ state: "unavailable", previewHref: null })] })],
    [bubble("u", 8, "c.jpeg", { state: "unknown", localRequestId: null }), bubble("l", 9, "d.jpeg", { state: "lost" })],
  );
  assert.deepEqual(rows.at(-1).files.map((item) => albumFileState(item, Date.parse(at(20)))), ["loading", "broken", "unknown", "unknown"]);
});

test("у альбома одно расписание перечитывания: не больше девяти раз, сколько бы файлов ни ждало", () => {
  const [, album] = feed(Array.from({ length: 10 }, (_, index) => file(index + 1, index * 4, "a.jpeg", { media: [], ack: "SERVER" })));
  let now = Date.parse(at(36));
  let count = 0;
  for (let delay = albumRefreshDelay(album.files, now); delay !== null; delay = albumRefreshDelay(album.files, now)) {
    now += delay;
    count += 1;
    assert.ok(count <= 9, "расписание не должно расти с числом файлов");
  }
  assert.equal(count, 9);
});

test("неушедший файл остаётся в альбоме со своим состоянием; недоставленный назван ошибкой, а не галочкой", () => {
  const rows = feed([file(1, 0), file(2, 4, "b.jpeg", { ack: "ERROR" })], [bubble("r", 8, "c.jpeg", { state: "rejected", localRequestId: null })]);
  const [album] = rows.filter((row) => row.kind === "album");
  assert.deepEqual(album.files.map((item) => albumFileState(item, Date.parse(at(20)))), ["ready", "undelivered", "failed"]);
  assert.equal(albumAck(album.files), null);
});

test("без эха «отправляется» держится десять минут, потом строка говорит правду; вложение ждут перечитыванием", () => {
  const [, album] = feed([file(1, 0, "a.jpeg", { media: [], ack: "SERVER" }), file(2, 4, "b.jpeg", { media: [], ack: "SERVER" })]);
  const soon = Date.parse(at(20));
  assert.equal(albumNote(album.files, album.pack, soon), `Фото отправляется… · ${PACK}`);
  assert.equal(albumRefreshDelay(album.files, soon), 14_000);
  const late = Date.parse(at(4)) + ALBUM_ECHO_MS;
  assert.equal(albumNote(album.files, album.pack, late), `Отправлено, но фото в CRM не появилось · ${PACK}`);
  assert.equal(albumRefreshDelay(album.files, late), null);
  const [, arrived] = feed([file(1, 0), file(2, 4)]);
  assert.equal(albumNote(arrived.files, arrived.pack, soon), null);
  assert.equal(albumRefreshDelay(arrived.files, soon), null);
  assert.equal(albumAck(arrived.files), "DEVICE");
});

test("в списке чатов наша подпись файла — вид и пакет, имя только у документа; слова клиента не трогаются", () => {
  const line = (text, mine = true) => inboxPreviewLine({ mine, text, media: null });
  assert.equal(line(quickReplyFileCaption("photo_10.jpeg", PACK)), `Вы: Фото · ${PACK}`);
  assert.equal(line(quickReplyFileCaption("Цены.pdf", PACK)), "Вы: Файл · Цены.pdf");
  // База обрезает начало текста до 120 знаков — расширения не видно.
  const long = Array.from(quickReplyFileCaption(`${"очень длинное имя ".repeat(8)}.jpeg`, PACK)).slice(0, 120).join("");
  assert.equal(line(long), `Вы: Файл · ${PACK}`);
  assert.equal(line("📎 Возьмите паспорт"), "Вы: 📎 Возьмите паспорт");
  assert.equal(line(quickReplyFileCaption("a.jpeg", PACK), false), quickReplyFileCaption("a.jpeg", PACK));
});
