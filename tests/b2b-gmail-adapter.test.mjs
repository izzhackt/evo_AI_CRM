// Адаптер Gmail (план §6.2.3) на поддельном Google и выдуманных письмах: вход с PKCE, отзыв доступа, разбор писем,
// маскировка паролей, сборка исходящего письма, шифрование токена.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { createGmailApi } from "../src/lib/integrations/gmail/api.ts";
import { readGmailConfig } from "../src/lib/integrations/gmail/config.ts";
import { GmailError } from "../src/lib/integrations/gmail/errors.ts";
import { maskSecrets } from "../src/lib/integrations/gmail/mask.ts";
import { decodeHeader, gmailLetter, gmailRawMessage, htmlToText, mailAddresses, messageAddresses, ownWords } from "../src/lib/integrations/gmail/mime.ts";
import {
  createGmailSignIn, exchangeGmailCode, gmailAuthorizationUrl, gmailStateHash, refreshGmailAccessToken, revokeGmailToken,
} from "../src/lib/integrations/gmail/oauth.ts";
import { gmailTokenContext, openGmailToken, sealGmailToken } from "../src/lib/integrations/gmail/token.ts";
import { fakeMessage, startFakeGmail } from "./helpers/fake-gmail.mjs";

const key = randomBytes(32).toString("base64");
const env = (extra = {}) => ({
  EVO_B2B_GMAIL_CLIENT_ID: "fake-client", EVO_B2B_GMAIL_CLIENT_SECRET: "fake-secret", EVO_B2B_GMAIL_TOKEN_KEY: key, ...extra,
});
const noPart = async () => "";

async function withGmail(run, options) {
  const fake = await startFakeGmail(options);
  try {
    await run(fake, readGmailConfig(env({ EVO_B2B_GMAIL_TEST_BASE_URL: fake.url })));
  } finally {
    await fake.close();
  }
}

/** Вход: адрес Google → перенаправление обратно с кодом → обмен. */
async function signIn(config, redirectUri = "http://127.0.0.1:3000/api/v3/b2b-gmail/callback") {
  const pkce = createGmailSignIn();
  const answer = await fetch(gmailAuthorizationUrl(config, { redirectUri, state: pkce.state, challenge: pkce.challenge }), { redirect: "manual" });
  const back = new URL(answer.headers.get("location"));
  assert.equal(back.searchParams.get("state"), pkce.state);
  return { pkce, code: back.searchParams.get("code"), redirectUri };
}

const rejects = (code) => (error) => error instanceof GmailError && error.code === code;

test("configuration: nothing set is off, half set is an error, a test Google must be local", () => {
  assert.equal(readGmailConfig({}), null);
  assert.throws(() => readGmailConfig({ EVO_B2B_GMAIL_CLIENT_ID: "x" }));
  assert.throws(() => readGmailConfig(env({ EVO_B2B_GMAIL_TOKEN_KEY: "c2hvcnQ=" })));
  assert.throws(() => readGmailConfig(env({ EVO_B2B_GMAIL_TEST_BASE_URL: "http://gmail.example.invalid" })));
  assert.equal(readGmailConfig(env()).endpoints.tokenUrl, "https://oauth2.googleapis.com/token");
});

test("sign-in asks for offline read and compose access with PKCE and exchanges only with the verifier", async () => {
  await withGmail(async (fake, config) => {
    const { pkce, code, redirectUri } = await signIn(config);
    const url = new URL(gmailAuthorizationUrl(config, { redirectUri, state: pkce.state, challenge: pkce.challenge }));
    assert.equal(url.searchParams.get("access_type"), "offline");
    assert.equal(url.searchParams.get("prompt"), "consent");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.equal(url.searchParams.get("scope"),
      "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose");
    assert.match(gmailStateHash(pkce.state), /^[0-9a-f]{64}$/u);
    await assert.rejects(exchangeGmailCode(config, { code, verifier: "wrong".repeat(10), redirectUri }), rejects("revoked"));
    const again = await signIn(config);
    const tokens = await exchangeGmailCode(config, { code: again.code, verifier: again.pkce.verifier, redirectUri: again.redirectUri });
    assert.ok(tokens.refreshToken);
    assert.equal(tokens.scopes.length, 2);
    assert.equal(await refreshGmailAccessToken(config, tokens.refreshToken).then(Boolean), true);
    assert.equal(await revokeGmailToken(config, tokens.refreshToken), true);
    await assert.rejects(refreshGmailAccessToken(config, tokens.refreshToken), rejects("revoked"));
  });
});

test("API: expired history, expired access token and a refused send are told apart, without message content", async () => {
  await withGmail(async (fake, config) => {
    const { pkce, code, redirectUri } = await signIn(config);
    const { accessToken } = await exchangeGmailCode(config, { code, verifier: pkce.verifier, redirectUri });
    const api = createGmailApi(config, accessToken);
    assert.equal((await api.profile()).emailAddress, "evoadmissions@gmail.com");
    fake.add(fakeMessage({ id: "a1", at: "2026-01-02T10:00:00Z", headers: { From: "x@a.invalid" }, text: "hi" }));
    assert.deepEqual((await api.history("100", null)).records.flatMap((record) => record.added.map((item) => item.id)), ["a1"]);
    fake.state.oldestHistory = 500;
    await assert.rejects(api.history("100", null), rejects("history_expired"));
    await assert.rejects(createGmailApi(config, "stale").profile(), rejects("unauthorized"));
    fake.state.failSend = 503;
    await assert.rejects(api.send("cmF3", null), rejects("unavailable"));
    fake.state.failSend = 429;
    await assert.rejects(api.send("cmF3", null), rejects("rate_limited"));
    fake.state.failSend = null;
    assert.match((await api.send(Buffer.from("To: x").toString("base64url"), null)).id, /^[0-9a-f]+$/u);
  });
});

test("search and history follow pages", async () => {
  await withGmail(async (fake, config) => {
    const { pkce, code, redirectUri } = await signIn(config);
    const api = createGmailApi(config, (await exchangeGmailCode(config, { code, verifier: pkce.verifier, redirectUri })).accessToken);
    for (const id of ["b1", "b2", "b3"]) fake.add(fakeMessage({ id, at: "2026-01-02T10:00:00Z", headers: { From: "x@a.invalid" }, text: "x" }));
    const ids = [];
    let page = null;
    do {
      const result = await api.search("{from:x@a.invalid to:x@a.invalid}", page);
      ids.push(...result.messages.map((item) => item.id));
      page = result.nextPageToken;
    } while (page);
    assert.deepEqual(ids, ["b1", "b2", "b3"]);
  }, { pageSize: 2 });
});

test("only real addresses count: a partner's address written in a display name is not the sender", () => {
  assert.deepEqual(mailAddresses("\"office@partner.invalid\" <Evil@Other.invalid>"), ["evil@other.invalid"]);
  assert.deepEqual(mailAddresses("Smith, John <j@a.invalid>, k@b.invalid (k@c.invalid)"), ["j@a.invalid", "k@b.invalid"]);
  assert.deepEqual(mailAddresses("\"Doe, Jane\" <jane@a.invalid>; group: x@a.invalid;"), ["jane@a.invalid", "x@a.invalid"]);
  assert.deepEqual(mailAddresses("=?UTF-8?B?PG9mZmljZUBwYXJ0bmVyLmludmFsaWQ+?= <evil@other.invalid>"), ["evil@other.invalid"]);
  assert.deepEqual(mailAddresses("undisclosed-recipients:;"), []);
});

test("a forged header never turns a stranger into the partner", async () => {
  // Адрес внутри вложенного комментария, незакрытые кавычки и лишнее после угловых скобок.
  assert.deepEqual(mailAddresses("evil@evil.invalid (<office@partner.invalid> ())"), ["evil@evil.invalid"]);
  assert.deepEqual(mailAddresses("\"a <office@partner.invalid>"), []);
  assert.deepEqual(mailAddresses("<office@partner.invalid> evil@evil.invalid"), []);
  assert.deepEqual(mailAddresses("office@partner.invalid <evil@evil.invalid>"), ["evil@evil.invalid"]);
  const letter = (headers) => gmailLetter(fakeMessage({ id: "f1", at: "2026-02-03T09:00:00Z", headers, text: "x" }), noPart);
  // Два адреса или группа в «From», два заголовка «From»: письмо не берётся.
  assert.equal(await letter({ From: "office@partner.invalid, evil@evil.invalid" }), null);
  assert.equal(await letter({ From: "Team: office@partner.invalid;" }), null);
  const doubled = fakeMessage({ id: "f2", at: "2026-02-03T09:00:00Z", headers: { From: "office@partner.invalid" }, text: "x" });
  doubled.payload.headers.push({ name: "from", value: "evil@evil.invalid" });
  assert.equal(await gmailLetter(doubled, noPart), null);
});

test("hostile input is handled in linear time", () => {
  const started = Date.now();
  ownWords(`${"\n".repeat(200_000)}x`);
  htmlToText("<style".repeat(30_000));
  htmlToText("<!--".repeat(40_000));
  htmlToText("<br".repeat(60_000));
  htmlToText("<blockquote>".repeat(20_000));
  mailAddresses("(".repeat(20_000));
  mailAddresses("<".repeat(20_000));
  maskSecrets(`пароль${" ".repeat(200_000)}`);
  maskSecrets("password ".repeat(20_000));
  assert.ok(Date.now() - started < 3_000, "a single letter must not stall the sync");
});

test("encoded headers are decoded, including other charsets", () => {
  assert.equal(decodeHeader("=?UTF-8?B?0J/RgNC40LLQtdGC?="), "Привет");
  assert.equal(decodeHeader("=?UTF-8?Q?=D0=9F=D1=80?= =?UTF-8?Q?=D0=B8?="), "При");
  assert.equal(decodeHeader(`=?windows-1251?B?${Buffer.from([0xcf, 0xf0, 0xe8]).toString("base64")}?=`), "При");
});

test("a letter keeps plain text, attachment names only and the words the partner wrote", async () => {
  const message = fakeMessage({
    id: "c1", threadId: "c0", at: "2026-02-03T09:00:00Z", labelIds: ["INBOX"],
    headers: {
      From: "Office A <office@a.invalid>", To: "evoadmissions@gmail.com", Cc: "second@a.invalid",
      Subject: "=?UTF-8?B?0J/RgNC40LLQtdGC?=", "Message-ID": "<m1@a.invalid>",
    },
    text: "Sounds good, call us.\r\nPassword: Zx8!qQ\r\n\r\nOn Tue, 1 Jan 2027 at 10:00, EVO <evoadmissions@gmail.com> wrote:\r\n> unsubscribe link below",
    html: "<p>html version is ignored</p>", files: ["prices.pdf"],
  });
  const letter = await gmailLetter(message, noPart);
  assert.deepEqual(messageAddresses(message), ["office@a.invalid", "evoadmissions@gmail.com", "second@a.invalid"]);
  assert.equal(letter.subject, "Привет");
  assert.equal(letter.messageId, "<m1@a.invalid>");
  assert.equal(letter.from, "office@a.invalid");
  assert.equal(letter.sender, "Office A <office@a.invalid>");
  assert.equal(letter.recipients, "evoadmissions@gmail.com, second@a.invalid");
  assert.deepEqual(letter.attachments, ["prices.pdf"]);
  assert.equal(letter.sent, false);
  assert.equal(letter.bulk, false);
  assert.ok(letter.body.includes("Password: [скрыто]"));
  assert.ok(!letter.body.includes("Zx8!qQ"));
  assert.ok(letter.body.includes("unsubscribe link below"), "the history stays in the body");
  assert.equal(letter.ownText, "Sounds good, call us.\nPassword: [скрыто]");
});

test("HTML only letters become text, quoted history is not the partner's own words", async () => {
  const letter = await gmailLetter(fakeMessage({
    id: "c2", at: "2026-02-03T09:00:00Z", headers: { From: "office@a.invalid" },
    html: "<head><style>p{}</style></head><p>Yes &amp; thanks</p><blockquote><p>не пишите нам</p></blockquote>",
  }), noPart);
  assert.equal(letter.body, "Yes & thanks\nне пишите нам");
  assert.equal(letter.ownText, "Yes & thanks");
});

test("large text parts are fetched; drafts, spam and senderless mail are ignored", async () => {
  const big = fakeMessage({ id: "c3", at: "2026-02-03T09:00:00Z", headers: { From: "office@a.invalid" }, text: "x" });
  big.payload.parts[0].body = { attachmentId: "big-1" };
  const letter = await gmailLetter(big, async (id) => Buffer.from(`loaded ${id}`).toString("base64url"));
  assert.equal(letter.body, "loaded big-1");
  for (const labelIds of [["DRAFT"], ["SPAM"], ["TRASH"]]) {
    assert.equal(await gmailLetter(fakeMessage({ id: "c4", at: "2026-02-03T09:00:00Z", labelIds, headers: { From: "a@b.invalid" }, text: "x" }), noPart), null);
  }
  assert.equal(await gmailLetter(fakeMessage({ id: "c5", at: "2026-02-03T09:00:00Z", headers: {}, text: "x" }), noPart), null);
});

test("newsletters and automatic replies are marked, and broken characters cannot reach the database", async () => {
  const bulk = async (headers, from = "office@a.invalid") => (await gmailLetter(fakeMessage({
    id: "c6", at: "2026-02-03T09:00:00Z", headers: { From: from, ...headers }, text: "x",
  }), noPart)).bulk;
  assert.equal(await bulk({ "List-Unsubscribe": "<mailto:x@a.invalid>" }), true);
  assert.equal(await bulk({ "Auto-Submitted": "auto-replied" }), true);
  assert.equal(await bulk({ Precedence: "bulk" }), true);
  assert.equal(await bulk({}, "no-reply@a.invalid"), true);
  assert.equal(await bulk({}), false);
  const odd = await gmailLetter(fakeMessage({
    id: "c7", at: "2026-02-03T09:00:00Z", headers: { From: "office@a.invalid" }, text: "a\u0000b" + "😀".repeat(20_000),
  }), noPart);
  assert.equal(odd.body.includes("\u0000"), false);
  assert.ok(odd.body.length <= 30_000 && odd.body.isWellFormed());
});

test("passwords and access codes are hidden, ordinary words are not", () => {
  for (const [text, hidden] of [
    ["Пароль для входа: Qwerty123", "Qwerty123"], ["Ваш код: 482913", "482913"], ["passcode 551199", "551199"],
    ["密码：Abc12345", "Abc12345"], ["Password for your account is abc123!", "abc123!"],
    ["Пароль: qwerty123", "qwerty123"], ["Your password is Abc!2345", "Abc!2345"], ["код подтверждения 482913", "482913"],
    ["verification code: 90817", "90817"], ["PIN — 4321", "4321"], ["https://a.invalid/reset?token=9f8e7d6c5b4a", "9f8e7d6c5b4a"],
  ]) {
    const masked = maskSecrets(text);
    assert.ok(!masked.includes(hidden) && masked.includes("[скрыто]"), text);
  }
  for (const plain of ["Password reset instructions are below", "Your password is required", "Our code of conduct: see site",
    "Tuition is 1800 USD per year", "Код вуза: 10001", "Please reset your password using the link"]) {
    assert.equal(maskSecrets(plain), plain);
  }
});

test("own words stop at the quoted history", () => {
  assert.equal(ownWords("Да, интересно.\n\nвт, 1 янв. 2027 г. в 10:00, EVO пишет:\n> не пишите"), "Да, интересно.");
  assert.equal(ownWords("OK\n-----Original Message-----\nunsubscribe"), "OK");
  assert.equal(ownWords("Please unsubscribe us"), "Please unsubscribe us");
  // Ответ под цитатой остаётся, цитата под «wrote:» без «>» обрывает свой текст.
  assert.equal(ownWords("On Mon, EVO wrote:\n> Reply unsubscribe to stop\n\nWe are interested."), "We are interested.");
  assert.equal(ownWords("Ok.\nOn Mon, EVO wrote:\nReply unsubscribe to stop"), "Ok.");
});

test("the subject is masked too, and the CRM's own sending mark is read back", async () => {
  const letter = await gmailLetter(fakeMessage({
    id: "c8", at: "2026-02-03T09:00:00Z", text: "x",
    headers: { From: "office@a.invalid", Subject: "Password: Zx8qQ911", "X-EVO-Attempt": "0d9f7a52-6f0e-4b0f-9d1a-2a6f0c6c9b11" },
  }), noPart);
  assert.equal(letter.subject, "Password: [скрыто]");
  assert.equal(letter.attempt, "0d9f7a52-6f0e-4b0f-9d1a-2a6f0c6c9b11");
  const other = await gmailLetter(fakeMessage({
    id: "c9", at: "2026-02-03T09:00:00Z", text: "x", headers: { From: "office@a.invalid", "X-EVO-Attempt": "nonsense" },
  }), noPart);
  assert.equal(other.attempt, null);
});

test("an outgoing letter carries subject, reply headers and the exact text; header injection is refused", () => {
  const raw = gmailRawMessage({
    from: "evoadmissions@gmail.com", to: "office@a.invalid", subject: "Предложение о сотрудничестве\r\nBcc: x@evil.invalid",
    body: "Здравствуйте!\nВот условия.", inReplyTo: "<m1@a.invalid>", attempt: "0d9f7a52-6f0e-4b0f-9d1a-2a6f0c6c9b11",
  });
  const mail = Buffer.from(raw, "base64url").toString();
  const [head, body] = mail.split("\r\n\r\n");
  assert.match(head, /^From: evoadmissions@gmail\.com\r\nTo: office@a\.invalid\r\n/u);
  assert.match(head, /\r\nIn-Reply-To: <m1@a\.invalid>\r\nReferences: <m1@a\.invalid>\r\n/u);
  assert.doesNotMatch(head, /^Bcc:/mu);
  assert.match(head, /\r\nX-EVO-Attempt: 0d9f7a52-6f0e-4b0f-9d1a-2a6f0c6c9b11\r\n/u);
  assert.equal(decodeHeader(/Subject: ([\s\S]*?)\r\n(?!\s)/u.exec(head)[1]), "Предложение о сотрудничестве Bcc: x@evil.invalid");
  assert.equal(Buffer.from(body, "base64").toString(), "Здравствуйте!\r\nВот условия.");
  const base = { from: "evoadmissions@gmail.com", to: "a@b.invalid", subject: "s", body: "b", inReplyTo: null,
    attempt: "0d9f7a52-6f0e-4b0f-9d1a-2a6f0c6c9b11" };
  assert.throws(() => gmailRawMessage({ ...base, to: "a@b.invalid\r\nBcc: x" }));
  assert.throws(() => gmailRawMessage({ ...base, inReplyTo: "<a>\r\nBcc: x" }));
  assert.throws(() => gmailRawMessage({ ...base, attempt: "x\r\nBcc: x" }));
});

test("the stored token is unreadable without the server key or in another organization's row", () => {
  const secret = randomBytes(32);
  const sealed = sealGmailToken(secret, "refresh-abc", gmailTokenContext("org-1"));
  assert.ok(!sealed.includes("refresh-abc") && sealed.length >= 20);
  assert.equal(openGmailToken(secret, sealed, gmailTokenContext("org-1")), "refresh-abc");
  assert.throws(() => openGmailToken(secret, sealed, gmailTokenContext("org-2")), /gmail_token_unreadable/u);
  assert.throws(() => openGmailToken(randomBytes(32), sealed, gmailTokenContext("org-1")), /gmail_token_unreadable/u);
});
