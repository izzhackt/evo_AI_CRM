// Управление отправкой в чате «Продажи → WhatsApp» (решение владельца
// 06.10.2026): поле ответа отправляет одно сообщение на клик через серверное
// действие, без ИИ-черновика и без подтверждения «одной отправки»; результат
// каждой отправки виден в её пузыре; неизвестный итог проверяется без новой
// отправки именно для своей попытки.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// Одно сообщение на клик, ответ только на последнее сообщение клиента и без получателя из браузера проверяет поведением
// настоящий чат в Chromium: tests/v3-quick-replies-send.test.mjs.
const chat = read("src/components/staff/inbox/InboxChat.tsx");
const composer = read("src/components/staff/inbox/InboxComposer.tsx");
const page = read("src/app/(staff)/inbox/page.tsx");
const inboxSource = read("src/lib/v3/inbox-source.ts");
// W3 (Wazzup): порядок причин «нельзя ответить» - чистое правило `replyAccessFor`, его же проверяют тесты Wazzup по значениям.
const replyRules = read("src/lib/v3/whatsapp-chat.ts");

test("an unknown result is checked for THAT attempt without a resend", () => {
  assert.match(chat, /reconcilePlatformWhatsAppSendAction\(\{\s*conversationId,\s*attemptId,\s*requestId: crypto\.randomUUID\(\),\s*\}\)/u);
  assert.match(chat, /aria-label=\{`Проверить результат сообщения от \$\{time\}`\}/u);
  assert.match(chat, /В WhatsApp не найдено\. Повторно не отправлялось/u);
  assert.match(chat, /Не отправлено: WhatsApp отклонил сообщение/u);
  assert.match(chat, /Вернуть текст в поле/u);
});

test("Enter sends with a mouse, Shift+Enter and touch Enter make a new line, IME never sends", () => {
  assert.match(composer, /native\.isComposing \|\| composing\.current \|\| event\.keyCode === 229/u);
  assert.match(composer, /event\.key !== "Enter" \|\| event\.shiftKey/u);
  assert.match(composer, /\(pointer: coarse\)/u);
});

test("the page offers the composer only to a member who may answer this chat", () => {
  assert.match(inboxSource, /function replyAccessOf\(/u);
  assert.match(inboxSource, /hasClientMessage: state\.latestInboundMessageId !== null/u);
  assert.match(inboxSource, /sessionName: conversation\.wahaSessionName/u);
  assert.match(replyRules, /if \(!input\.hasClientMessage\) return "no_client_message";/u);
  assert.match(replyRules, /if \(input\.sessionName !== "crm_primary"\) return "old_session";/u);
  assert.doesNotMatch(`${page}\n${inboxSource}`, /service[_-]?role|EVO_PLATFORM_SUPABASE_SECRET_KEY|recipient|rawChat|fallback/iu);
});
