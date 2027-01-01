"use strict";

/**
 * Синтетические сцены «пакет фото в чате» (/inbox) для tests/e2e/chats-next-static-render.cjs и
 * tests/ui-next-chats.test.mjs. Пакет, фотографии, люди и сообщения ВЫДУМАНЫ: «фото» — нарисованные SVG в `data:`,
 * настоящих снимков, вузов и клиентов здесь нет.
 */

const PACK = "Кампус «Пример»";
const DESCRIPTION = "Кампус «Пример»: общежитие, аудитории и цены на следующий год — на фото и в файле ниже. Напишите, если есть вопросы.";

const SCENES = [
  ["#bcd7ea", "#6f9a63", "#c98b5a"], ["#f3ddb2", "#8aa0b8", "#9c5f4d"], ["#cfe3d4", "#b9906a", "#46607a"], ["#e6d3ee", "#7d9c8a", "#b5694a"],
  ["#c3e0e0", "#a3a86b", "#6a4f7c"], ["#f6cfc0", "#6d8f9b", "#54704a"], ["#d5def2", "#b07b62", "#3f6a66"], ["#eadfc8", "#5f8264", "#8a4b62"],
  ["#c9d9c0", "#8c7aa6", "#a8623f"], ["#f0e2b6", "#55788f", "#7a5c43"],
];
const picture = (index) => {
  const [sky, ground, wall] = SCENES[index % SCENES.length];
  const windows = [0, 1, 2, 3].flatMap((column) => [0, 1].map((line) => `<rect x="${96 + column * 56}" y="${118 + line * 52}" width="34" height="32" fill="#fff"/>`)).join("");
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect width="400" height="400" fill="${sky}"/><circle cx="${70 + index * 27}" cy="62" r="30" fill="#fff"/><rect x="72" y="96" width="256" height="190" fill="${wall}"/>${windows}<rect y="284" width="400" height="116" fill="${ground}"/><rect x="176" y="224" width="48" height="62" fill="#2d2a26"/></svg>`)}`;
};

module.exports = function albumScenarios({ waId, waMessage, waView, conversation }) {
  const at = (minute, second) => `2026-10-06T07:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;
  const caption = (name) => `📎 ${PACK} · ${name}`;
  const name = (index) => `photo_${String(index + 1).padStart(2, "0")}.jpeg`;
  const photoMedia = (index, extra = {}) => ({
    mediaId: waId(500 + index), kindLabel: "Изображение", fileName: `6bbfa566-${index}.jpeg`, mimeType: "image/jpeg", fileSizeLabel: "101.2 КБ",
    state: "available", stateLabel: "Вложение готово.", previewHref: picture(index), downloadHref: `${picture(index)}#download`, attachable: false, ...extra,
  });
  const pdfMedia = (extra = {}) => ({
    ...photoMedia(40), kindLabel: "PDF", fileName: "prices.pdf", mimeType: "application/pdf", fileSizeLabel: "240.5 КБ",
    previewHref: `/api/v3/communication-media/${waId(540)}`, downloadHref: `/api/v3/communication-media/${waId(540)}?download=1`, ...extra,
  });
  const mine = { origin: "crm", senderName: "Айгерим Синтетическая", senderIsViewer: true, ack: "DEVICE" };
  const question = waMessage(1, true, "2026-10-06T07:30:00.000Z", "Здравствуйте! Пришлите, пожалуйста, фото кампуса и цены.");
  const description = waMessage(2, false, at(41, 0), DESCRIPTION, mine);
  const file = (index, extra = {}) => waMessage(10 + index, false, at(41, 4 + index * 4), caption(name(index)), { ...mine, media: [photoMedia(index)], ...extra });
  const priceFile = (extra = {}) => waMessage(30, false, at(41, 48), caption("Цены.pdf"), { ...mine, media: [pdfMedia()], ...extra });
  const attempt = (n, status, fileName, fields = {}) => ({
    autoreply: false, attemptId: waId(700 + n), workItemId: waId(800 + n), requestId: waId(900 + n), status, reconciliationRequired: status === "unknown",
    text: caption(fileName), authorName: "Айгерим Синтетическая", authorIsViewer: true, at: at(42, n), claimedAt: at(42, n),
    sourceMessageId: question.id, failureCode: null, readback: null, readbackSettled: false, ...fields,
  });
  const scene = (chat, extra = {}) => ({
    search: { conversation },
    inbox: waView({ chat: { replyAccess: "allowed", events: [], latestInboundMessageId: question.id, ...chat }, ...extra }),
    leadPane: null,
  });
  const ten = Array.from({ length: 10 }, (_, index) => file(index));

  return {
    // Пакет дошёл: текст, десять фото и PDF.
    "chat-album": scene({ messages: [question, description, ...ten, priceFile()] }),
    // Эхо Wazzup ещё не пришло: сообщения есть, вложений нет. «Сейчас» — через 20 секунд после отправки.
    "chat-album-sending": scene({
      messages: [question, description, ...ten.slice(0, 3).map((message) => ({ ...message, ack: "SERVER" })),
        ...[3, 4].map((index) => file(index, { media: [], ack: "SERVER" }))],
      attempts: [attempt(1, "prepared", name(5), { at: at(41, 30), claimedAt: at(41, 30) })],
      readAt: at(41, 40),
    }),
    // Эхо так и не принесло файлы.
    "chat-album-no-echo": scene({
      messages: [question, description, ...[0, 1, 2].map((index) => file(index, { media: [], ack: "SERVER" })), priceFile({ media: [], ack: "SERVER" })],
    }),
    // Часть не ушла: не доставлено, вложение не загрузилось, WhatsApp отклонил, итог неизвестен.
    "chat-album-failed": scene({
      messages: [question, description, file(0), file(1, { ack: "ERROR" }),
        file(2, { media: [photoMedia(2, { state: "unavailable", stateLabel: "Не удалось загрузить вложение.", previewHref: null, downloadHref: null })] }), file(3)],
      attempts: [attempt(1, "rejected", name(4), { failureCode: "provider_rejected" }), attempt(2, "unknown", name(5))],
    }),
    // Один файл пакета.
    "chat-album-one": scene({ messages: [question, description, file(0)] }),
  };
};

module.exports.PACK = PACK;
module.exports.DESCRIPTION = DESCRIPTION;
