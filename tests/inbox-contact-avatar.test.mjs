// Фото собеседника в «WhatsApp» (просьба владельца 27.12.2026): кругом в строке списка и в шапке открытого чата, со значком
// канала; без фото или если картинка не загрузилась — значок человека, кругов с инициалами нет. Настоящие строка и шапка на
// выдуманных данных; движок чата подменён пустышкой. Как это выглядит в браузере, снимает стенд чатов
// (tests/e2e/chats-next-static-render.cjs --screenshots: есть строка с адресом без картинки).
//
//   node --test tests/inbox-contact-avatar.test.mjs
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const PHOTO = "/api/v3/inbox/conversations/ffffffff-6666-4666-8666-000000000001/avatar?v=0123456789abcdef";
const LINK_SHIM = `const React = require("react");
function Link(props) { const { href, prefetch, scroll, replace, children, ...rest } = props; return React.createElement("a", { ...rest, href: String(href) }, children); }
module.exports = Link; module.exports.default = Link; module.exports.__esModule = true;`;

const ENTRY = `
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ContactAvatar } from "@/components/staff/inbox-next/ContactAvatar";
import { InboxNextRow } from "@/components/staff/inbox-next/InboxNextRow";
import { InboxNextThread } from "@/components/staff/inbox-next/InboxNextThread";

const render = (Component, props) => renderToStaticMarkup(createElement(Component, props));
const conversation = (patch = {}) => ({ id: "c1", person: "Аружан Примерова", phone: "+996 ••• 12 46 64", queue: "sales", status: "open", updatedAt: "06.10 13:40",
  listTime: "13:40", lastMessage: { mine: false, text: "Спасибо! Жду.", media: null }, waitingSince: null, waitingSinceIso: null, awaitingReplyFor: null, href: "/inbox?conversation=c1", ...patch });
const instagram = { channel: "instagram", phone: "Instagram @aruzhan.example" };
const row = (patch) => render(InboxNextRow, { conversation: conversation(patch), active: false });
const find = (node, type) => Array.isArray(node) ? node.map((child) => find(child, type)).find(Boolean)
  : !node || typeof node !== "object" ? undefined : node.type === type ? node : find(node.props.children, type);
// Что делает картинка с настоящим элементом: при монтировании (ref) и по событию ошибки.
const image = find(ContactAvatar({ src: ${JSON.stringify(PHOTO)} }), "img");
const dropped = (complete, naturalWidth) => { const element = { complete, naturalWidth, hidden: false }; image.props.ref(element); return element.hidden; };
const errored = { hidden: false };
image.props.onError({ currentTarget: errored });
const thread = (patch, props = {}) => render(InboxNextThread, {
  view: {
    selected: { ...conversation(patch), channelState: "ready", canonicalContext: { leadId: null, clientId: null, studentCaseId: null }, chat: { replyAccess: "allowed", stage: null, messages: [] } },
    queueCurrentHref: "/inbox",
  },
  profileHref: null, profileLabel: "Карточка лида", storageScope: "o:u", mediaAttachmentContext: null, assistant: null, dial: null, ...props,
});

process.stdout.write(JSON.stringify({
  plain: render(ContactAvatar, {}), photo: render(ContactAvatar, { src: ${JSON.stringify(PHOTO)} }), instagram: render(ContactAvatar, { channel: "instagram" }),
  rowPlain: row({}), rowPhoto: row({ avatarUrl: ${JSON.stringify(PHOTO)} }), rowInstagram: row(instagram),
  threadPhoto: thread({ avatarUrl: ${JSON.stringify(PHOTO)} }), threadInstagram: thread(instagram),
  threadLeadNote: thread({}, { leadNote: "Лид у другого менеджера" }),
  dropped: { failedBeforeMount: dropped(true, 0), loading: dropped(false, 0), loaded: dropped(true, 96), errored: errored.hidden },
}));
`;

let rendered = null;
/** Собирает настоящие компоненты и рисует их в отдельном процессе, как tests/sales-view-details.test.mjs. */
async function load() {
  if (rendered) return rendered;
  const dir = mkdtempSync(root(".contact-avatar-"));
  try {
    writeFileSync(join(dir, "entry.tsx"), ENTRY);
    const outfile = join(dir, "out.cjs");
    await build({
      entryPoints: [join(dir, "entry.tsx")], outfile, bundle: true, platform: "node", format: "cjs", jsx: "automatic",
      tsconfig: root("tsconfig.json"), absWorkingDir: root(""), nodePaths: [root("node_modules")], logLevel: "silent",
      external: ["react", "react-dom", "react-dom/server", "react/jsx-runtime", "next", "next/*", "@opentelemetry/api"],
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [{
        name: "contact-avatar-test",
        setup(b) {
          b.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
          b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "", loader: "js" }));
          b.onResolve({ filter: /^next\/link$/ }, () => ({ path: "next-link", namespace: "link" }));
          b.onLoad({ filter: /.*/, namespace: "link" }, () => ({ contents: LINK_SHIM, resolveDir: root(""), loader: "js" }));
          b.onResolve({ filter: /\/inbox\/InboxChat$/ }, () => ({ path: "inbox-chat", namespace: "chat" }));
          b.onLoad({ filter: /.*/, namespace: "chat" }, () => ({ contents: "export function InboxChat() { return null; }", loader: "js" }));
          b.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
        },
      }],
    });
    const run = spawnSync(process.execPath, [outfile], { encoding: "utf8", cwd: root(""), maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NODE_OPTIONS: "" } });
    assert.equal(run.status, 0, run.stderr);
    rendered = JSON.parse(run.stdout);
    return rendered;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const avatars = (html) => html.match(/data-testid="v3-contact-avatar"/gu)?.length ?? 0;
const images = (html) => [...html.matchAll(/<img [^>]*>/gu)].map((match) => match[0]);

test("без фото — значок человека и значок WhatsApp; ни картинки, ни инициалов, ни лишних слов", async () => {
  const { plain } = await load();
  assert.match(plain, /lucide-user-round/u);
  assert.match(plain, /data-channel="whatsapp"/u);
  assert.match(plain, /lucide-message-circle/u);
  assert.equal(images(plain).length, 0);
  assert.equal(text(plain), "", "в круге и рядом нет ни букв, ни подписи");
});

test("с фото — картинка с нашего адреса лежит поверх значка человека: не загрузится — значок виден; имя картинка не повторяет", async () => {
  const { photo } = await load();
  const [image, ...rest] = images(photo);
  assert.equal(rest.length, 0);
  assert.ok(image.includes(`src="${PHOTO}"`), image);
  assert.match(image, / alt=""/u, "читалке имя называет строка, а не картинка");
  assert.match(image, / loading="lazy"/u);
  assert.match(image, / decoding="async"/u);
  assert.ok(photo.indexOf("lucide-user-round") >= 0 && photo.indexOf("lucide-user-round") < photo.indexOf("<img"), "значок под картинкой");
});

test("незагрузившаяся картинка убирается — значок человека остаётся один; загруженная и ещё грузящаяся на месте", async () => {
  const { dropped } = await load();
  assert.deepEqual(dropped, { failedBeforeMount: true, loading: false, loaded: false, errored: true });
});

test("Instagram — свой значок и слово «Instagram» для читалки; WhatsApp словом не называется", async () => {
  const { instagram, plain } = await load();
  assert.match(instagram, /data-channel="instagram"/u);
  assert.doesNotMatch(instagram, /lucide-message-circle/u);
  assert.equal(text(instagram), "Instagram");
  assert.doesNotMatch(text(plain), /WhatsApp/u);
});

test("строка списка: фото стоит в ссылке перед именем, текст строки прежний; у Instagram прежнего значка источника нет", async () => {
  const { rowPlain, rowPhoto, rowInstagram } = await load();
  for (const html of [rowPlain, rowPhoto, rowInstagram]) {
    assert.match(html, /^<li [^>]*><a [^>]*href="\/inbox\?conversation=c1"/u, "вся строка — по-прежнему ссылка");
    assert.equal(avatars(html), 1);
    assert.ok(html.indexOf("v3-contact-avatar") < html.indexOf("Аружан Примерова"));
  }
  assert.equal(text(rowPlain), "Аружан Примерова 13:40 Спасибо! Жду.");
  assert.equal(text(rowPhoto), "Аружан Примерова 13:40 Спасибо! Жду.");
  assert.ok(images(rowPhoto)[0].includes(`src="${PHOTO}"`));
  assert.equal(images(rowPlain).length, 0);
  assert.equal(text(rowInstagram), "Instagram Аружан Примерова 13:40 Спасибо! Жду.");
  assert.doesNotMatch(rowInstagram, /v3-pipeline-source|Источник:/u);
});

test("шапка открытого чата: фото между «Назад» и именем; у Instagram — значок у фото вместо прежнего значка у имени", async () => {
  const { threadPhoto, threadInstagram } = await load();
  for (const html of [threadPhoto, threadInstagram]) {
    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/u)?.[0] ?? "";
    assert.equal(avatars(header), 1);
    const back = header.indexOf("Назад к списку диалогов");
    const avatar = header.indexOf("v3-contact-avatar");
    assert.ok(back >= 0 && back < avatar && avatar < header.indexOf("<h2"), "«Назад», фото, имя");
    assert.doesNotMatch(header, /v3-pipeline-source|Источник:/u);
  }
  assert.ok(images(threadPhoto)[0].includes(`src="${PHOTO}"`));
  assert.match(threadInstagram, /data-channel="instagram"/u);
  assert.equal(images(threadInstagram).length, 0);
});

test("лид у другого менеджера: в шапке сказано почему, ни кнопки «Карточка лида», ни ссылки на имени (№17)", async () => {
  const { threadLeadNote } = await load();
  assert.match(text(threadLeadNote), /Лид у другого менеджера/u);
  assert.doesNotMatch(threadLeadNote, /v3-inbox-profile-link|v3-inbox-lead-name/u);
  assert.doesNotMatch(text(threadLeadNote), /Карточка лида/u);
});
