import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTaskBoard, firstPile, laterGroups, pileFromAddress, pileFromHash, pileIsPartial, pileNumber, searchTasks, shownPiles, taskPiles, timePile, TIME_PILES,
} from "../src/lib/v3/task-piles.ts";
import { agentTask, callLine, callReason, taskWhen, taskWords } from "../src/lib/v3/task-words.ts";

// Monday 28.12.2026, 15:00 in Bishkek.
const NOW = new Date("2026-12-28T09:00:00Z");
const ME = "10000000-0000-4000-8000-000000000001";
const BOSS = "10000000-0000-4000-8000-000000000002";
const MISSED = "Пропущенный входящий звонок 28.12 в 14:20. Откройте карточку клиента и перезвоните. Пропущено звонков: 1.";

let last = 0;
function staff(patch = {}) {
  last += 1;
  return {
    id: `20000000-0000-4000-8000-${String(last).padStart(12, "0")}`, title: "Согласовать договор", description: null, status: "open", priority: "normal",
    dueOn: null, dueAt: null, version: "1", assigneeMembershipId: ME, assigneeDisplayName: "Проба Первая",
    creatorMembershipId: ME, creatorDisplayName: "Проба Первая", sourceMessageId: null, updatedAt: "2026-12-27T09:00:00Z", ...patch,
  };
}
function student(patch = {}) {
  last += 1;
  return {
    caseTaskId: `30000000-0000-4000-8000-${String(last).padStart(12, "0")}`, title: "Запросить перевод паспорта", status: "open", priority: "normal",
    dueOn: null, dueAt: null, version: "1", assigneeMembershipId: ME, assigneeDisplayName: "Проба Первая", studentCaseId: "40000000-0000-4000-8000-000000000001",
    studentDisplayName: "Студент Пробный", caseState: "active", studentVisible: false, updatedAt: "2026-12-27T09:00:00Z", ...patch,
  };
}
const board = (patch = {}) => buildTaskBoard({ view: "mine", staff: [], cases: [], finishedStaff: null, finishedComplete: true, cutOff: [], actorMembershipId: ME, ...patch });
const piles = (value, leads = [], view = value.view) => taskPiles(value.open, value.finished ?? [], { view, actorMembershipId: ME, now: NOW, hasLead: (key) => leads.includes(key) });
const keys = (rows) => rows.map((row) => row.key);
const one = (task) => board({ staff: [task] }).open[0];

test("every open task lies in exactly one pile by time, however unusual it is", () => {
  const value = board({
    staff: [
      staff({ title: "Перезвонить клиенту", description: MISSED, dueAt: "2026-12-28T08:50:00Z" }),
      staff({ title: "Перезвонить клиенту: недозвон", dueOn: "2026-12-09" }),
      staff({ title: "Позвонить клиенту" }),
      staff({ title: "Перезвонить клиенту", dueAt: "2026-12-31T03:00:00Z" }),
      staff({ dueOn: "2026-12-27" }), staff({ dueAt: "2026-12-28T08:00:00Z" }),
      staff({ dueOn: "2026-12-28" }), staff({ dueAt: "2026-12-28T15:30:00Z", status: "blocked" }),
      staff({ dueOn: "2026-12-29" }), staff({ dueOn: "2027-01-03" }), staff({ dueOn: "2028-02-01" }), staff(),
      staff({ title: "[ИИ] Проверьте анкеты", dueOn: "2026-12-28" }),
    ],
    cases: [student({ dueOn: "2026-12-20", caseState: "closed" }), student({ status: "in_progress" }), student({ status: "done" })],
  });
  const stacks = piles(value);
  assert.equal(value.open.length, 15, "the finished one is not open");
  const placed = TIME_PILES.flatMap((pile) => keys(stacks[pile]));
  assert.deepEqual([...placed].sort(), keys(value.open).sort());
  assert.deepEqual(TIME_PILES.map((pile) => stacks[pile].length), [3, 3, 3, 6]);
});

test("a call planned for another day waits in «Позже», a call without a day is due now", () => {
  assert.equal(timePile(one(staff({ title: "Перезвонить клиенту", dueAt: "2026-12-29T03:00:00Z" })), NOW), "later");
  assert.equal(timePile(one(staff({ title: "Перезвонить клиенту", dueAt: "2026-12-28T12:05:00Z" })), NOW), "calls");
  assert.equal(timePile(one(staff({ title: "Перезвонить клиенту" })), NOW), "calls");
  assert.equal(timePile(one(staff({ title: "Перезвонить клиенту насчёт договора", dueOn: "2026-12-28" })), NOW), "today", "typed by a person");
});

test("calls: fresh first, those whose hour has not come go last", () => {
  const call = (dueAt) => staff({ title: "Перезвонить клиенту", dueAt });
  const [old, fresh, evening, sooner] = [call("2026-12-09T06:00:00Z"), call("2026-12-28T08:00:00Z"), call("2026-12-28T14:00:00Z"), call("2026-12-28T10:00:00Z")];
  const value = board({ staff: [old, evening, fresh, sooner] });
  assert.deepEqual(piles(value).calls.map((task) => task.id), [fresh, old, sooner, evening].map((task) => task.id));
});

test("a missed call stands by the moment the client called last, whatever its due says", () => {
  const agreed = "Отмечено «Перезвонить» на 28.12 после звонка 25.12 в 11:32.";
  const missed = (day, clock, again = "") => `Пропущенный входящий звонок ${day} в ${clock}. Откройте карточку клиента и перезвоните. Пропущено звонков: ${again ? `2. Последний — ${again}` : "1"}.`;
  const call = (description, dueAt, patch = {}) => staff({ title: "Перезвонить клиенту", description, dueAt, ...patch });
  // Called ten minutes ago: the due (the last minute to answer) is still ahead.
  const justMissed = call(missed("28.12", "14:50"), "2026-12-28T09:05:00Z");
  // Called on the 24th and again today: the phone system keeps the due of the first call.
  const calledAgain = call(missed("24.12", "10:00", "28.12 в 14:25"), "2026-12-24T04:15:00Z");
  // Two clients called at night: both are due at the start of the day.
  const [nightEarly, nightLate] = [call(missed("28.12", "02:05"), "2026-12-28T03:15:00Z"), call(missed("28.12", "04:40"), "2026-12-28T03:15:00Z")];
  // «На завтра» keeps the hour: yesterday's client is due later today than anyone who called today.
  const movedFromYesterday = call(missed("27.12", "17:40"), "2026-12-28T11:55:00Z");
  const [morning, evening] = [call(agreed, "2026-12-28T05:00:00Z"), call(agreed, "2026-12-28T12:00:00Z")];
  // Typed by a person without a day: stands by the moment it was written.
  const undated = call("Просил набрать", null, { updatedAt: "2026-12-28T06:00:00Z" });
  // Nobody answered: the next try is at 16:30, still ahead.
  const nextTry = call("Звонок 28.12 в 13:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 2.", "2026-12-28T10:30:00Z");
  const order = { justMissed, calledAgain, undated, morning, nightLate, nightEarly, movedFromYesterday, nextTry, evening };
  const read = [evening, movedFromYesterday, nightEarly, nextTry, calledAgain, undated, morning, nightLate, justMissed];
  // Whatever order the list is read in.
  for (let from = 0; from < read.length; from += 1) {
    const value = board({ staff: [...read.slice(from), ...read.slice(0, from)] });
    assert.deepEqual(piles(value).calls.map((task) => Object.keys(order).find((name) => order[name].id === task.id)), Object.keys(order));
  }
});

test("side piles repeat the same tasks: about whom and who gave them", () => {
  const [mine, given, byAgent, call] = [staff({ dueOn: "2026-12-28" }), staff({ creatorMembershipId: BOSS, creatorDisplayName: "Проба Вторая" }),
    staff({ title: "[ИИ «Проба»] Посчитать рассрочку" }), staff({ title: "Перезвонить клиенту" })];
  const value = board({ staff: [mine, given, byAgent, call], cases: [student()] });
  const stacks = piles(value, [`staff:${mine.id}`, `staff:${call.id}`]);
  assert.deepEqual(keys(stacks.leads), [`staff:${mine.id}`], "the call stays in «Перезвонить»");
  assert.deepEqual(new Set(keys(stacks.assigned)), new Set([`staff:${given.id}`, `staff:${byAgent.id}`]));
  assert.equal(stacks.cases.length, 1);
  assert.deepEqual(piles(value, [], "all").assigned, [], "only for one's own tasks");
});

test("tabs keep their own tasks; finished ones come from both reads, latest first", () => {
  const foreign = staff({ assigneeMembershipId: BOSS });
  const input = {
    staff: [staff(), foreign], cases: [student({ assigneeMembershipId: BOSS }), student({ status: "cancelled", updatedAt: "2026-12-28T01:00:00Z" })],
    finishedStaff: [staff({ status: "done", updatedAt: "2026-12-26T01:00:00Z" })],
  };
  assert.equal(board(input).open.length, 1);
  assert.deepEqual(board(input).finished.map((task) => task.kind), ["case", "staff"]);
  assert.deepEqual(keys(board({ ...input, view: "created" }).open).length, 2, "assigned to others too, no student tasks");
  assert.equal(board({ ...input, view: "all" }).open.length, 3);
  assert.equal(board({ ...input, finishedStaff: null }).finished, null);
  const twice = staff();
  assert.throws(() => board({ staff: [twice, twice] }), /duplicate/u);
});

test("piles a person never has are absent; possible but empty ones stay in place", () => {
  const empty = piles(board());
  const shown = (view, access) => shownPiles(empty, view, access);
  assert.deepEqual(shown("mine", { staffTasks: true, caseTasks: true, sales: true }), ["calls", "overdue", "today", "later", "leads", "cases", "assigned", "done"]);
  assert.deepEqual(shown("mine", { staffTasks: true, caseTasks: true, sales: false }), ["overdue", "today", "later", "cases", "assigned", "done"]);
  assert.deepEqual(shown("mine", { staffTasks: false, caseTasks: true, sales: false }), ["overdue", "today", "later", "cases", "done"]);
  assert.deepEqual(shown("created", { staffTasks: true, caseTasks: true, sales: true }), ["calls", "overdue", "today", "later", "leads", "done"]);
  const called = piles(board({ staff: [staff({ title: "Перезвонить клиенту" })] }));
  assert.ok(shownPiles(called, "mine", { staffTasks: true, caseTasks: true, sales: false }).includes("calls"));
});

test("the page opens on the nearest work, an old address on the pile where its tasks lie now", () => {
  const all = { staffTasks: true, caseTasks: true, sales: true };
  const open = (value) => { const stacks = piles(value); return firstPile(stacks, shownPiles(stacks, "mine", all)); };
  assert.equal(open(board({ staff: [staff(), staff({ dueOn: "2026-12-01" })] })), "overdue");
  assert.equal(open(board({ staff: [staff()] })), "later");
  assert.equal(open(board()), "today");
  const from = (params) => pileFromAddress((key) => params[key]);
  assert.deepEqual([{ due: "overdue" }, { status: "overdue" }, { due: "today" }, { due: "tomorrow" }, { due: "week" }, { due: "none" }, { type: "case" },
    { status: "done" }, { status: "completed", due: "today" }, { type: "staff", status: "all" }, {}].map(from),
  ["overdue", "overdue", "today", "later", "later", "later", "cases", "done", "done", null, null]);
  assert.equal(pileFromHash("#assigned"), "assigned");
  assert.equal(pileFromHash("#who"), null);
  assert.equal(pileFromHash(""), null);
});

test("a read that hit its limit never proves a total or a zero", () => {
  assert.equal(pileNumber(12, false), "12");
  assert.equal(pileNumber(12, true), "12+");
  assert.equal(pileNumber(0, true), "…");
  assert.equal(pileIsPartial("cases", ["staff"]), false);
  assert.equal(pileIsPartial("today", ["case"]), true);
  assert.equal(pileIsPartial("done", ["staff", "case"]), false);
  assert.equal(board({ finishedStaff: [], cutOff: ["case"] }).finishedComplete, false);
});

test("«Позже» reads in order: tomorrow, this week, further, without a day", () => {
  const value = board({ staff: [staff(), staff({ dueOn: "2027-01-20" }), staff({ dueOn: "2026-12-31" }), staff({ dueAt: "2026-12-29T04:00:00Z" })] });
  assert.deepEqual(laterGroups(piles(value).later, NOW).map((group) => [group.bucket, group.rows.length]), [["tomorrow", 1], ["week", 1], ["later", 1], ["none", 1]]);
});

test("search looks through title, client, student, assignee and author", () => {
  const value = board({ staff: [staff({ title: "Договор" }), staff({ creatorDisplayName: "Проба Вторая", creatorMembershipId: BOSS })], cases: [student({ studentDisplayName: "Айтурган Пробная" })] });
  const client = (key) => (key === `staff:${value.open.find((task) => task.title === "Договор").id}` ? "Нурлан Примеров" : null);
  const found = (query) => searchTasks(value.open, query, client).length;
  assert.deepEqual([found("договор"), found("нурлан"), found("айтурган"), found("вторая"), found("нет такого"), found("")], [2, 1, 1, 1, 0, 3]);
});

test("a call says why it is waiting, in a few words; an unknown text stays as it is", () => {
  const today = "2026-12-28";
  assert.equal(callReason(MISSED, today), "пропущенный звонок, сегодня 14:20");
  assert.equal(callReason("Пропущенный входящий звонок 26.12 в 10:00. Откройте карточку клиента и перезвоните. Пропущено звонков: 3. Последний — 27.12 в 19:10.", today), "3 пропущенных звонка, последний вчера 19:10");
  assert.equal(callReason("Звонок 26.12 в 16:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 1.", today), "не дозвонились, 26 декабря");
  assert.equal(callReason("Звонок 27.12 в 16:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 5.", today), "не дозвонились 5 раз подряд, вчера 16:10");
  assert.equal(callReason("Отмечено «Перезвонить» на 28.12 после звонка 25.12 в 11:32.", today), "договорились перезвонить", "the agreed day stands in the due of the row");
  assert.equal(callReason("Автоответчик сказал клиенту, что ему позвонит руководитель. Откройте чат продаж и позвоните.", today), "автоответчик пообещал звонок");
  assert.equal(callReason("Звонок 30.12 в 09:00 остался без ответа клиента.", "2027-01-02"), "не дозвонились, 30 декабря", "last year's call");
  assert.equal(callReason("Просил набрать после обеда", today), null);
  assert.equal(callReason(null, today), null);
});

test("a row says about whom, what to do, who gave it and what is unusual", () => {
  const client = { name: "Нурлан Примеров", href: "/profile?id=1" };
  const words = (task, person = null) => taskWords(task, person, NOW);
  const call = one(staff({ title: "Перезвонить клиенту", description: MISSED, priority: "urgent" }));
  assert.deepEqual(words(call, client), { sign: "call", who: client, what: "пропущенный звонок, сегодня 14:20", note: null, from: null, marks: [] });
  assert.equal(words(call).what, "Перезвонить клиенту", "nobody is named: the task speaks for itself");
  assert.equal(words(call).note, "пропущенный звонок, сегодня 14:20");
  assert.equal(words(one(staff({ title: "Позвонить клиенту", description: "\n Просил набрать после обеда\nещё строка" })), client).what, "Просил набрать после обеда");
  const byAgent = words(one(staff({ title: "[ИИ «Проба»] Посчитать рассрочку", creatorMembershipId: BOSS })), client);
  assert.deepEqual([byAgent.sign, byAgent.what, byAgent.from], ["agent", "Посчитать рассрочку", "ИИ-агент «Проба»"]);
  assert.equal(words(one(staff({ title: "[ИИ] Проверьте анкеты" }))).from, "ИИ-агент");
  assert.equal(agentTask("[ИИ]"), null);
  const given = words(one(staff({ creatorMembershipId: BOSS, creatorDisplayName: "Проба Вторая", status: "blocked", priority: "urgent", sourceMessageId: "50000000-0000-4000-8000-000000000001", description: "Скидка 5%.\nСрок — пятница." })));
  assert.deepEqual([given.sign, given.who, given.note, given.from], ["task", null, "Скидка 5%.", "Проба Вторая"]);
  assert.deepEqual(given.marks.map((mark) => mark.key), ["blocked", "urgent", "chat"]);
  const about = words(board({ cases: [student({ caseState: "closed" })] }).open[0]);
  assert.deepEqual([about.sign, about.who.name, about.what, about.from, about.marks.map((mark) => mark.key)], ["case", "Студент Пробный", "Запросить перевод паспорта", null, ["closed"]]);
});

test("the call run says why and when in one sentence", () => {
  const client = { name: "Нурлан Примеров", href: "/profile?id=1" };
  const line = (patch, person = client) => { const task = one(staff({ title: "Перезвонить клиенту", ...patch })); return callLine(task, taskWords(task, person, NOW), NOW); };
  const LATER = "2026-12-28T12:05:00Z";
  assert.equal(line({ description: MISSED, dueAt: LATER }), "пропущенный звонок, сегодня 14:20. Перезвонить до 18:05");
  assert.equal(line({ description: MISSED, dueAt: "2026-12-28T08:50:00Z" }), "пропущенный звонок, сегодня 14:20");
  assert.equal(line({ description: MISSED, dueAt: LATER }, null), "пропущенный звонок, сегодня 14:20. Перезвонить до 18:05", "nobody is named: the reason stays");
  assert.equal(line({ description: "Звонок 28.12 в 13:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 2.", dueAt: LATER }), "не дозвонились 2 раза подряд, сегодня 13:10. Перезвонить в 18:05");
  const agreed = "Отмечено «Перезвонить» на 28.12 после звонка 25.12 в 11:32.";
  assert.equal(line({ description: agreed, dueAt: LATER }), "договорились перезвонить в 18:05");
  assert.equal(line({ description: agreed, dueAt: "2026-12-28T03:00:00Z" }), "договорились перезвонить сегодня 09:00");
  assert.equal(line({ description: "Просил набрать после обеда", dueOn: "2026-12-25" }), "Просил набрать после обеда, прошёл 3 дн");
  assert.equal(line({ description: null, dueAt: LATER }, null), "в 18:05");
});

test("the due word of a pile is not repeated in its rows; elsewhere it is there with the hour", () => {
  const at = (patch) => one(staff(patch));
  const said = (patch, pile) => { const when = taskWhen(at(patch), NOW, pile); return when && [when.word?.text ?? null, when.text]; };
  assert.deepEqual(said({ dueAt: "2026-12-28T15:30:00Z" }, "today"), [null, "21:30"]);
  assert.equal(said({ dueOn: "2026-12-28" }, "today"), null);
  assert.deepEqual(said({ dueAt: "2026-12-28T15:30:00Z" }, "assigned"), ["сегодня", "21:30"]);
  assert.deepEqual(said({ dueAt: "2026-12-28T08:00:00Z" }, "overdue"), ["прошёл", "14:00"]);
  assert.deepEqual(said({ dueOn: "2026-12-26" }, "overdue"), ["прошёл 2 дн", null]);
  assert.deepEqual(said({ dueAt: "2026-12-28T12:05:00Z" }, "calls"), [null, "в 18:05"]);
  const missed = { title: "Перезвонить клиенту", description: MISSED, dueAt: "2026-12-28T08:50:00Z" };
  assert.equal(said(missed, "calls"), null, "the reason already says when");
  assert.equal(said(missed, "assigned"), null, "in every other pile too");
  assert.deepEqual(said({ ...missed, dueAt: "2026-12-28T12:05:00Z" }, "calls"), [null, "до 18:05"], "its due is the last hour to call back, not the hour of the call");
  assert.equal(said({ ...missed, description: "Звонок 26.12 в 16:10 остался без ответа клиента. Попробуйте ещё раз. Недозвонов подряд: 1." }, "calls"), null);
  const agreed = (dueAt) => ({ title: "Перезвонить клиенту", description: "Отмечено «Перезвонить» на 26.12 после звонка 25.12 в 11:32.", dueAt });
  assert.deepEqual(said(agreed("2026-12-26T03:00:00Z"), "calls"), [null, "26 декабря"], "an agreed call names the day it was agreed for");
  assert.deepEqual(said(agreed("2026-12-27T03:00:00Z"), "calls"), [null, "вчера 09:00"]);
  assert.deepEqual(said(agreed("2026-12-28T03:00:00Z"), "assigned"), [null, "сегодня 09:00"]);
  assert.deepEqual(said(agreed("2026-12-28T12:05:00Z"), "calls"), [null, "в 18:05"]);
  const promised = { title: "Позвонить клиенту", description: "Автоответчик сказал клиенту, что ему позвонит руководитель. Откройте чат продаж и позвоните.", dueAt: "2026-12-27T04:00:00Z" };
  assert.deepEqual(said(promised, "calls"), [null, "вчера 10:00"], "so does a promised one");
  assert.deepEqual(said({ title: "Перезвонить клиенту", dueOn: "2026-12-25" }, "calls"), ["прошёл 3 дн", null], "a call typed by hand says how long it waits");
  assert.deepEqual(said({ dueAt: "2026-12-29T04:00:00Z" }, "later"), [null, "10:00"]);
  assert.deepEqual(said({ dueOn: "2026-12-31" }, "later"), [null, "чт 31.12"]);
  assert.deepEqual(said({ dueAt: "2028-02-01T04:00:00Z" }, "later"), [null, "01.02.28, 10:00"]);
  assert.equal(said({}, "leads"), null);
  const finished = board({ finishedStaff: [staff({ status: "done", dueOn: "2026-12-01", updatedAt: "2026-12-27T09:00:00Z" })] }).finished[0];
  assert.equal(taskWhen(finished, NOW, "done").text, "вчера", "when it was closed, not when it was due");
});
