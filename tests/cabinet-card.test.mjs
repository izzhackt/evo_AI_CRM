// «Портал студента» в карточке дела (решения владельца 03.12.2026 и 04.12.2026, docs/PLAN_CHANGES.md): пять состояний, по одному-два
// действия, одно слово «портал» (до 04.12.2026 было «кабинет»). Состояние считает чистая `cabinetCardView` из прочитанного (кабинет из базы, дата входа с 388,
// состояние дела, регистрация студента); страница — настоящая сборка «Нового вида» на синтетических данных (тех же сценариев,
// что у tests/ui-next-card.test.mjs, tests/e2e/card-next-static-render.cjs --json). Имена, логины и даты выдуманы, записей EVO
// здесь нет. Чтение кабинета и права проверяют наборы базы (343, 363, 374, 388); щелчки по форме (пароль виден один раз и
// переживает обновление карточки) — браузерный прогон `node tests/e2e/case-static-render.cjs --cabinet`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { cabinetCardView, cabinetSignInDay } from "../src/components/staff/profile/cabinet-card-view.ts";
import { cabinetWords } from "../src/lib/v3/cabinet-wording.ts";

const TODAY = "2026-09-23";
const SIGNED_IN = "2026-09-21T09:30:00.000Z";
const open = (fields = {}) => ({ state: "open", refusal: "case_has_cabinet", login: "aidai.chynarova", email: null, ...fields });
const none = (fields = {}) => ({ state: "none", refusal: null, login: null, email: null, lastSignInAt: null, ...fields });
const card = (input) => cabinetCardView({ caseState: "active", cabinet: null, application: null, canDecide: false, today: TODAY, ...input });
const pending = { status: "pending", decisionReason: null };

// --- состояние: слово, тон и что предложить ------------------------------------------------------------------------

test("the five states: the word, the tone and the one thing offered", () => {
  const states = [
    ["no cabinet", { cabinet: none() }, { state: "none", word: "Портал не открыт", tone: "neutral", action: "open", resetLabel: null }],
    ["never signed in", { cabinet: open({ lastSignInAt: null }) }, { state: "never", word: "Не входил", tone: "warn", action: "reset", resetLabel: "Выдать новый пароль" }],
    ["signed in", { cabinet: open({ lastSignInAt: SIGNED_IN }) }, { state: "signedIn", word: "Входил 21.09", tone: "ok", action: "reset", resetLabel: "Сбросить пароль" }],
    ["case closed, cabinet was open", { caseState: "closed", cabinet: open({ lastSignInAt: SIGNED_IN }) }, { state: "closed", word: "Портал закрыт", tone: "neutral", action: null, resetLabel: null }],
    ["registration waits", { cabinet: none(), application: pending, canDecide: true }, { state: "pending", word: "Ждёт решения", tone: "warn", action: "decide", resetLabel: null }],
  ];
  for (const [name, input, expected] of states) {
    const view = card(input);
    assert.ok(view, name);
    assert.deepEqual({ state: view.state, word: view.word, tone: view.tone, action: view.action, resetLabel: view.resetLabel }, expected, name);
  }
});

test("the sign-in date decides «Не входил» and «Входил»; a date that was not read says neither", () => {
  const read = card({ cabinet: open({ lastSignInAt: SIGNED_IN }) });
  assert.deepEqual(read.lines, ["Последний вход: 21.09 15:30.", "Логин: aidai.chynarova"], "the day and time are the organization's (Bishkek), not UTC");
  const never = card({ cabinet: open({ lastSignInAt: null }) });
  assert.deepEqual(never.lines, ["Портал открыт, студент ни разу не входил.", "Логин: aidai.chynarova"]);
  // Строку с логином карточка знает отдельно: пока логин показан рядом с временным паролем, она прячется.
  assert.equal(never.signIn, never.lines[1]);
  assert.equal(read.signIn, read.lines[1]);
  assert.equal(card({ cabinet: none() }).signIn, null, "no login before the portal is open");
  // База ответила без даты (ещё без 388 или значение испорчено): это не «не входил» и не «входил», дата не выдумывается.
  const unread = card({ cabinet: open() });
  assert.equal(unread.state, "open");
  assert.equal(unread.word, "Портал открыт");
  assert.ok(!unread.lines.some((line) => /ни разу|Последний вход/u.test(line)), unread.lines.join(" | "));
  assert.equal(unread.action, "reset", "the cabinet is open, the new password is still offered");
});

test("the sign-in day is the organization's day, and the year shows only when it is not this one", () => {
  // 20:30 UTC в Бишкеке (UTC+6) уже следующий день: сотрудник видит свой календарный день, а не UTC.
  assert.equal(cabinetSignInDay("2026-09-21T20:30:00.000Z", TODAY), "22.09");
  assert.equal(cabinetSignInDay("2025-12-01T10:00:00.000Z", TODAY), "01.12.25");
  assert.equal(card({ cabinet: open({ lastSignInAt: "2025-12-01T10:00:00.000Z" }) }).word, "Входил 01.12.25");
});

test("a closed case offers nothing: «Портал закрыт» with the last sign-in, or «Портал не открыт» when there never was one", () => {
  const withCabinet = card({ caseState: "closed", cabinet: open({ lastSignInAt: SIGNED_IN }) });
  assert.deepEqual(withCabinet.lines, ["Дело закрыто. Последний вход: 21.09 15:30.", "Логин: aidai.chynarova"]);
  assert.equal(card({ caseState: "closed", cabinet: open({ lastSignInAt: null }) }).lines[0], "Дело закрыто, студент ни разу не входил.");
  assert.equal(card({ caseState: "closed", cabinet: open() }).lines[0], "Дело закрыто.", "a date that was not read is not turned into «не входил»");
  const none_ = card({ caseState: "closed", cabinet: none({ refusal: "case_closed" }) });
  assert.equal(none_.state, "none");
  assert.equal(none_.word, "Портал не открыт");
  assert.equal(none_.action, null);
  // Закрытому делу и ждущая регистрация кнопок не даёт.
  assert.equal(card({ caseState: "closed", cabinet: open({ lastSignInAt: null }), application: pending, canDecide: true }).action, null);
});

test("when the database refuses to open a cabinet, the reason stands where the form would be", () => {
  const unsupported = card({ cabinet: none({ refusal: "case_unsupported" }) });
  assert.equal(unsupported.action, null);
  assert.ok(unsupported.lines.includes("Дело ждёт продажи: сначала сохраните продажу."));
  const invited = card({ cabinet: none({ refusal: "case_invite_exists" }) });
  assert.equal(invited.action, null);
  assert.ok(invited.lines.some((line) => line.startsWith("По делу есть незавершённое приглашение по почте")));
  // «У студента уже есть кабинет» при пустом кабинете не бывает: слово отказа форме не мешает.
  assert.equal(card({ cabinet: none({ refusal: "case_has_cabinet" }) }).action, "open");
  // Дело, которое ждёт куратора или продажи, но не закрыто, кабинет открыть позволяет.
  assert.equal(card({ caseState: "pending", cabinet: none() }).action, "open");
});

test("a registration is decided only by someone who may decide; a student bound by an old invitation has no cabinet yet and no buttons", () => {
  assert.equal(card({ cabinet: none(), application: pending, canDecide: false }).action, null, "no right — no decision buttons");
  const waiting = card({ cabinet: none(), application: pending, canDecide: false });
  assert.equal(waiting.state, "pending");
  const boundCabinet = { state: "bound", refusal: "case_has_cabinet", login: null, email: null, lastSignInAt: null };
  const invited = card({ cabinet: boundCabinet, canDecide: true });
  assert.equal(invited.state, "none", "nobody decides anything: the student has not sent a registration");
  assert.equal(invited.action, null, "there is no registration to approve and the database will not open a second cabinet");
  assert.deepEqual(invited.lines, ["Студент принял приглашение, но регистрацию ещё не прислал."]);
  // Приглашённый студент прислал регистрацию, и она ждёт решения: решают те, кто может.
  const invitedWaiting = card({ cabinet: boundCabinet, application: pending, canDecide: true });
  assert.equal(invitedWaiting.state, "pending");
  assert.equal(invitedWaiting.action, "decide");
  assert.equal(card({ cabinet: boundCabinet, application: pending, canDecide: false }).action, null);
  // Решение по регистрации читателю, у которого кабинет не читается, всё равно показывается (как прежняя форма решения).
  const noRead = card({ cabinet: null, application: pending, canDecide: true });
  assert.equal(noRead.state, "pending");
  assert.equal(noRead.action, "decide");
});

test("nothing read, nothing shown; a rejected registration keeps its reason", () => {
  assert.equal(card({ cabinet: null }), null);
  assert.equal(card({ caseState: "closed", cabinet: null }), null);
  assert.equal(card({ cabinet: null, application: { status: "approved", decisionReason: null } }), null, "an approved registration alone says nothing about the cabinet");
  const rejected = card({ cabinet: none(), application: { status: "rejected", decisionReason: "Не прислал документы" } });
  assert.equal(rejected.state, "none");
  assert.ok(rejected.lines.includes("Регистрацию отклонили: Не прислал документы"));
  assert.ok(!card({ cabinet: none(), application: { status: "rejected", decisionReason: null } }).lines.some((line) => line.startsWith("Регистрацию")),
    "a rejection without a reason adds no line");
});

test("a student the database does not read (blocked profile, inactive membership) is never «Не входил» and gets no password button", () => {
  // 388: у такого студента дата входа пуста, как у не входившего, но и логина, и почты нет; сброс база откажет (student_case_no_cabinet).
  const blocked = card({ cabinet: open({ login: null, email: null, lastSignInAt: null }) });
  assert.equal(blocked.state, "open");
  assert.equal(blocked.word, "Портал открыт");
  assert.equal(blocked.tone, "warn");
  assert.equal(blocked.action, null);
  assert.deepEqual(blocked.lines, ["Студент не читается: его профиль заблокирован или неактивен. Пароль выдать нельзя."]);
  // Тот же ответ без даты (база без 388) и без логина с почтой — то же самое: пароль не предлагается.
  assert.equal(card({ cabinet: open({ login: null, email: null }) }).action, null);
  // Студент читается по почте, логина нет: «ни разу» — это правда, пароль предлагается.
  const byEmail = card({ cabinet: open({ login: null, email: "student@example.invalid", lastSignInAt: null }) });
  assert.equal(byEmail.state, "never");
  assert.equal(byEmail.action, "reset");
  assert.deepEqual(byEmail.lines, ["Портал открыт, студент ни разу не входил.", "Почта: student@example.invalid"]);
  // Причина отказа регистрации не теряется и у «читателя нет»; запасное показание по-прежнему предлагает сброс, как для входившего.
  const reasoned = { status: "rejected", decisionReason: "Не прислал документы" };
  assert.ok(card({ cabinet: open({ login: null, email: null, lastSignInAt: null }), application: reasoned }).lines.includes("Регистрацию отклонили: Не прислал документы"));
  const fallback = card({ cabinet: open({ lastSignInAt: undefined }) });
  assert.equal(fallback.state, "open");
  assert.equal(fallback.resetLabel, "Сбросить пароль");
  // Закрытое дело: «ни разу не входил» тоже не выдумывается.
  assert.equal(card({ caseState: "closed", cabinet: open({ login: null, email: null, lastSignInAt: null }) }).lines[0], "Дело закрыто.");
});

test("a sign-in date that is not a real time is «not read», never a crash and never «Не входил»", () => {
  for (const broken of ["not a date", "", "2026-13-45T99:99:99Z"]) {
    const view = card({ cabinet: open({ lastSignInAt: broken }) });
    assert.equal(view.state, "open", JSON.stringify(broken));
    assert.equal(view.action, "reset", "the student is read (login), so the new password is still offered");
    assert.ok(!view.lines.some((line) => /ни разу|Последний вход/u.test(line)), JSON.stringify(broken));
    assert.equal(card({ caseState: "closed", cabinet: open({ lastSignInAt: broken }) }).lines[0], "Дело закрыто.");
  }
});

test("what wins when facts disagree: a waiting registration beats an open cabinet; login beats e-mail; a rejection ends a bound student's wait", () => {
  // По инвариантам базы такого не бывает (открытого кабинета у ждущей регистрации нет), но порядок закреплён.
  const both = card({ cabinet: open({ lastSignInAt: SIGNED_IN }), application: pending, canDecide: true });
  assert.equal(both.state, "pending");
  assert.equal(both.action, "decide");
  assert.deepEqual(card({ cabinet: open({ email: "student@example.invalid", lastSignInAt: SIGNED_IN }) }).lines.slice(1), ["Логин: aidai.chynarova"],
    "the login is shown, not the e-mail, when there are both");
  const rejectedInvite = card({ cabinet: { state: "bound", refusal: "case_has_cabinet", login: null, email: null, lastSignInAt: null },
    application: { status: "rejected", decisionReason: "Не прислал документы" }, canDecide: true });
  assert.equal(rejectedInvite.state, "none");
  assert.equal(rejectedInvite.action, null);
  assert.deepEqual(rejectedInvite.lines, ["Студент принял приглашение, но регистрацию отклонили: Не прислал документы"], "one line, not two near-duplicates");
  assert.deepEqual(card({ cabinet: { state: "bound", refusal: "case_has_cabinet", login: null, email: null, lastSignInAt: null },
    application: { status: "rejected", decisionReason: null } }).lines, ["Студент принял приглашение, но регистрацию отклонили."]);
  // Закрытое дело главнее всего остального: ждущая регистрация и «привязан приглашением» кнопок ему не дают.
  const closedWaiting = card({ caseState: "closed", cabinet: none({ refusal: "case_closed" }), application: pending, canDecide: true });
  assert.equal(closedWaiting.state, "none");
  assert.equal(closedWaiting.action, null);
  const closedInvited = card({ caseState: "closed", cabinet: { state: "bound", refusal: "case_has_cabinet", login: null, email: null, lastSignInAt: null } });
  assert.equal(closedInvited.state, "none");
  assert.deepEqual(closedInvited.lines, ["Дело закрыто: портал не открывается."]);
});

// --- слова: одно слово «портал» ---------------------------------------------------------------------------------------

// С 04.12.2026 «Портал» — единственное слово (CLAUDE.md, правило 8): «кабинет», «платформа» и «аккаунт» в тексте карточки нельзя.
const FORBIDDEN = /платформ|аккаунт|заявк|кабинет/iu;
const strings = (value, found = []) => {
  if (typeof value === "string") found.push(value);
  else if (typeof value === "function") found.push(value("Образец"));
  else if (value && typeof value === "object") for (const inner of Object.values(value)) strings(inner, found);
  return found;
};

test("the words of the card say «портал»: no «кабинет», «платформа», «аккаунт» or «заявка» in them", () => {
  const words = strings(cabinetWords);
  assert.ok(words.length > 40, "the whole dictionary is checked");
  assert.ok(words.includes("Студент принял приглашение, но регистрацию ещё не прислал."), "the functions of the dictionary are called too");
  for (const word of words) assert.doesNotMatch(word, FORBIDDEN, word);
  // Слова, которые карточка собирает из состояний, берутся из того же файла.
  const lines = [
    card({ cabinet: none() }), card({ cabinet: open({ lastSignInAt: null }) }), card({ cabinet: open({ lastSignInAt: SIGNED_IN }) }),
    card({ cabinet: open() }), card({ caseState: "closed", cabinet: open({ lastSignInAt: SIGNED_IN }) }),
    card({ cabinet: none(), application: pending, canDecide: true }),
    card({ cabinet: none(), application: { status: "rejected", decisionReason: "Причина" } }),
  ].flatMap((view) => [view.word, ...view.lines]);
  for (const line of lines) assert.doesNotMatch(line, FORBIDDEN, line);
  assert.equal(cabinetWords.title, "Портал студента");
});

// --- страница: настоящая сборка «Нового вида» -------------------------------------------------------------------------

const pages = new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/card-next-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]));
const page = (name) => pages.get(name) ?? assert.fail(`нет сценария ${name}`);
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/&amp;/gu, "&").replace(/\s+/gu, " ").trim();
const CASE_PAGES = [...pages.keys()].filter((name) => name.startsWith("case-"));

/** Карточка «Кабинет студента»: от её метки до карточки «Сведения» — так она и стоит справа. */
function cabinetCard(html) {
  const mark = html.indexOf('data-testid="v3-case-cabinet"');
  assert.ok(mark > 0, "the card «Портал студента» is on the page");
  const facts = html.indexOf('data-testid="v3-case-facts"', mark);
  assert.ok(facts > mark, "the card stands above «Сведения»");
  // От начала тега карточки до начала тега следующей карточки: обрывков тегов в тексте нет.
  return html.slice(html.lastIndexOf("<", mark), html.lastIndexOf("<", facts));
}
const buttons = (html) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)].map((match) => text(match[1]));
const badge = (html) => {
  const found = /<a [^>]*href="([^"]+)"[^>]*data-testid="v3-case-cabinet-badge"[^>]*>([\s\S]*?)<\/a>/u.exec(html)
    ?? /<a [^>]*data-testid="v3-case-cabinet-badge"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/u.exec(html);
  return found ? { href: found[1].replaceAll("&amp;", "&"), word: text(found[2]) } : null;
};

test("page: «Портал не открыт» offers the form «Открыть портал» with the login that will be made, and nothing else", () => {
  const html = page("case-curator-cabinet");
  const body = cabinetCard(html);
  assert.match(text(body), /^Портал студента Портал не открыт Студент пока не может войти\. Имя Фамилия Почта, если есть Логин: aidai\.chynarova Открыть портал$/u);
  assert.deepEqual(buttons(body), ["Открыть портал"]);
  for (const field of ["first_name", "last_name", "email", "request_id", "student_case_id"]) assert.match(body, new RegExp(`name="${field}"`, "u"), field);
  assert.match(body, /name="first_name" value="Айдай"/u, "the name comes from the анкета or the case name");
  assert.equal(badge(html)?.word, "Портал не открыт");
});

test("page: «Не входил» offers a new password and no form; «Входил 21.09» offers the reset", () => {
  const never = page("case-cabinet-never");
  assert.match(text(cabinetCard(never)), /^Портал студента Не входил Портал открыт, студент ни разу не входил\. Логин: aidai\.chynarova Выдать новый пароль$/u);
  assert.deepEqual(buttons(cabinetCard(never)), ["Выдать новый пароль"]);
  assert.doesNotMatch(cabinetCard(never), /name="first_name"|Открыть портал/u);
  assert.equal(badge(never)?.word, "Не входил");

  const signedIn = page("case-cabinet-signed-in");
  assert.match(text(cabinetCard(signedIn)), /^Портал студента Входил 21\.09 Последний вход: 21\.09 15:30\. Логин: aidai\.chynarova Сбросить пароль$/u);
  assert.deepEqual(buttons(cabinetCard(signedIn)), ["Сбросить пароль"]);
  assert.equal(badge(signedIn)?.word, "Входил 21.09");
  // Новый пароль не открывает форму кабинета и не стоит рядом с «Не входил».
  assert.doesNotMatch(text(cabinetCard(signedIn)), /Не входил|ни разу/u);
});

test("page: a sign-in date that was not read is never shown as «Не входил»", () => {
  const html = page("case-curator-cabinet-open");
  const body = text(cabinetCard(html));
  assert.match(body, /^Портал студента Портал открыт Входил ли студент на портал, не прочитано\. Логин: aidai\.chynarova Сбросить пароль$/u);
  assert.doesNotMatch(body, /Не входил|ни разу|Последний вход/u);
  assert.equal(badge(html)?.word, "Портал открыт");
});

test("page: a closed case shows «Портал закрыт» or «Портал не открыт» and no buttons", () => {
  const closed = page("case-cabinet-closed");
  assert.match(text(cabinetCard(closed)), /^Портал студента Портал закрыт Дело закрыто\. Последний вход: 21\.09 15:30\. Логин: aidai\.chynarova$/u);
  assert.deepEqual(buttons(cabinetCard(closed)), []);
  assert.equal(badge(closed)?.word, "Портал закрыт");
  const noCabinet = page("case-cabinet-closed-none");
  assert.match(text(cabinetCard(noCabinet)), /^Портал студента Портал не открыт Дело закрыто: портал не открывается\.$/u);
  assert.deepEqual(buttons(cabinetCard(noCabinet)), []);
  assert.equal(badge(noCabinet)?.word, "Портал не открыт");
});

test("page: the reason of a refusal stands instead of the form", () => {
  const html = page("case-cabinet-refused");
  const body = cabinetCard(html);
  assert.match(text(body), /^Портал студента Портал не открыт Студент пока не может войти\. Дело ждёт продажи: сначала сохраните продажу\.$/u);
  assert.deepEqual(buttons(body), []);
  assert.doesNotMatch(body, /name="first_name"/u);
});

test("page: a waiting registration is decided right in the card", () => {
  const html = page("case-cabinet-pending");
  const body = cabinetCard(html);
  assert.match(text(body), /^Портал студента Ждёт решения Студент сам прислал регистрацию\. Одобрение откроет ему портал\. Решение Одобрить Отклонить /u);
  assert.deepEqual(buttons(body), ["Одобрить и открыть портал"]);
  assert.equal(badge(html)?.word, "Ждёт решения");
  assert.doesNotMatch(text(body), /аккаунт|заявк/iu);
});

test("page: the badge in the header carries the same word as the card and leads to it from every tab", () => {
  for (const name of ["case-curator-cabinet", "case-cabinet-never", "case-cabinet-signed-in", "case-cabinet-closed", "case-cabinet-closed-none", "case-cabinet-pending", "case-curator-cabinet-open"]) {
    const html = page(name);
    const chip = /data-testid="v3-case-cabinet"[\s\S]*?<span class="v3-chip[^"]*"[^>]*>([^<]+)<\/span>/u.exec(html)?.[1];
    const link = badge(html);
    assert.ok(link, `${name}: the header has the badge`);
    assert.equal(link.word, chip, `${name}: the badge and the card chip say the same word`);
    assert.match(link.href, /^\/profile\?case=cccccccc-2222-4222-8222-000000000001&tab=overview&returnTo=[^#]+#case-cabinet$/u, `${name}: the badge leads to the card on «Обзор»`);
    assert.ok(html.indexOf('data-testid="v3-case-cabinet-badge"') < html.indexOf('data-testid="v3-case-cabinet"'), `${name}: the header stands above the card`);
    assert.match(html, /id="case-cabinet"/u, `${name}: the anchor exists`);
  }
});

test("page: whoever the database does not give the cabinet to sees neither the card nor the badge", () => {
  const unread = CASE_PAGES.filter((name) => !/cabinet/u.test(name));
  assert.ok(unread.length >= 11, "the earlier scenarios are all checked");
  for (const name of unread) {
    assert.doesNotMatch(page(name), /data-testid="v3-case-cabinet|id="case-cabinet"/u, name);
  }
});

test("page: «Доступ к порталу» and its e-mail invitation are gone from every case page", () => {
  for (const name of CASE_PAGES) {
    const html = page(name);
    assert.doesNotMatch(text(html), /Доступ к порталу|Доступ к платформе|Продажа и портал|Проверить и подготовить доступ|Приглашение уйдёт на|Изменить причину|Провайдер подтвердил/u, name);
    assert.doesNotMatch(html, /id="portal-access"|data-testid="v3-case-portal"|student-portal-access-controls|student-portal-invite-email/u, name);
  }
});

test("page: the case overview has no «Данные продажи» block, no sale forms and no card of its own for them", () => {
  const html = page("case-admin");
  assert.doesNotMatch(html, /data-testid="v3-case-groups-card"|data-testid="v3-case-sales-data"|id="sales-data"|id="sale-conditions"/u);
  assert.doesNotMatch(text(html), /Данные продажи/u);
});

test("page: a student the database does not read shows «Портал открыт» with the reason and no buttons", () => {
  const html = page("case-cabinet-blocked");
  const body = cabinetCard(html);
  assert.match(text(body), /^Портал студента Портал открыт Студент не читается: его профиль заблокирован или неактивен\. Пароль выдать нельзя\.$/u);
  assert.deepEqual(buttons(body), []);
  assert.doesNotMatch(text(body), /Не входил|ни разу/u);
  assert.equal(badge(html)?.word, "Портал открыт");
});

test("page: a role preview reads and shows nothing about the cabinet even when an answer exists", () => {
  const html = page("case-cabinet-preview");
  assert.doesNotMatch(html, /data-testid="v3-case-cabinet|id="case-cabinet"/u);
  assert.equal(badge(html), null);
});

test("page: the form that opens a cabinet starts with an empty e-mail, never with a value nobody confirmed", () => {
  const body = cabinetCard(page("case-curator-cabinet"));
  const input = /<input\b[^>]*name="email"[^>]*>/u.exec(body)?.[0];
  assert.ok(input, "the e-mail field is on the form");
  assert.match(input, /\bvalue=""/u, input);
});

test("page: the decision form in the card speaks of a registration, in one flat piece", () => {
  const body = cabinetCard(page("case-cabinet-pending"));
  assert.match(body, /aria-label="Решение по регистрации"/u);
  assert.match(body, /class="space-y-4 border-t border-border pt-4"/u, "a flat part of the card, not a box inside the card");
  assert.doesNotMatch(text(body), /заявк|личн/iu, text(body));
  assert.doesNotMatch(body, /aria-label="Решение по заявке"/u);
});
