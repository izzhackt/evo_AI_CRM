import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildV3Navigation } from "../src/lib/v3/navigation.ts";
import { salesDynamicsCarry, salesDynamicsHref } from "../src/lib/sales-register-navigation.ts";
import { salesBoardFunnel } from "../src/lib/v3/sales-board-funnel.ts";
import { admissionsStageTitle, salesStageTitle } from "../src/lib/v3/stages.ts";
import {
  TODAY_BANDS,
  TODAY_MERGED_SOURCES,
  TODAY_WINDOW,
  TODAY_WINDOW_SLACK,
  TODAY_SOURCES,
  TODAY_UNCOUNTED,
  buildTodayQueue,
  compareTodayItems,
  todaySectionOf,
  todayBandsDependingOn,
  todayChatItems,
  todayDateLabel,
  todayHandoffItems,
  todayLeadItems,
  todayRequestItems,
  todayStudentItems,
  todayTaskItems,
  todayVisibleCount,
  todayWhen,
} from "../src/lib/v3/today-queue.ts";
import { parseWaitingChats, withWaitingChatNames } from "../src/lib/v3/today-inbox.ts";
import { TODAY_TEAM_READ_PAGES, TodaySourceDenied, readTodayQueue, todayAccess, todayLinks } from "../src/lib/v3/today-source.ts";
import { TODAY_TEAM_ROWS, buildTodayBoard, todayTeammates, todayStages } from "../src/lib/v3/today-team.ts";
import { todayAddress, todayCounts, todayHref, todayItemsByView, todayLines, todayNote, todayRowWords, todaySelection, todaySubject, todayTabRows } from "../src/lib/v3/today-view.ts";
import roleTemplates from "./e2e/staff-role-templates.cjs";

/**
 * «Сегодня» (Э3, 26.09.2026): одна очередь из существующих чтений, с 27.12.2026 — по людям: сотруднику своё, руководителю списки его
 * отдела. Логика источников, групп, слияния, прав и списков проверяется напрямую; разметка отчёта — настоящим рендером
 * (tests/e2e/today-static-render.cjs --json) в отдельном node-процессе. Это не живая проверка Supabase, прав или данных.
 */

// Суббота 26.09.2026, 10:00 по Бишкеку.
const NOW = new Date("2026-09-26T04:00:00.000Z");
const TODAY = "2026-09-26";
const ORG = "eeeeeeee-4444-4444-8444-000000000000";
const ME = "aaaaaaaa-1111-4111-8111-000000000001";
const OTHER = "aaaaaaaa-1111-4111-8111-000000000002";
const uuid = (prefix, n) => `${prefix}-2222-4222-8222-${String(n).padStart(12, "0")}`;

const staffTask = (n, fields) => ({
  id: uuid("bbbbbbbb", n), organizationId: ORG, creatorMembershipId: ME, creatorDisplayName: "Я",
  assigneeMembershipId: fields.assignee ?? ME, assigneeDisplayName: fields.assigneeName ?? "Я", title: fields.title ?? `Рабочая ${n}`, description: null,
  status: fields.status ?? "open", priority: "normal", dueOn: fields.dueOn ?? null, dueAt: fields.dueAt ?? null, version: "1",
  sourceMessageId: null, createdAt: "2026-09-20T05:00:00.000Z", updatedAt: "2026-09-20T05:00:00.000Z",
});
const caseTask = (n, fields) => ({
  sortAt: "2026-09-20T00:00:00+06:00", organizationId: ORG, caseTaskId: uuid("cccccccc", n), version: "1",
  studentCaseId: uuid("dddddddd", fields.case ?? n), studentDisplayName: `Студент ${fields.case ?? n}`, caseState: fields.caseState ?? "active", taskType: "follow_up",
  title: fields.title ?? `По студенту ${n}`, status: fields.status ?? "open", priority: "normal", dueOn: fields.dueOn ?? null,
  dueAt: fields.dueAt ?? null, studentVisible: false, assigneeMembershipId: fields.assignee ?? ME, assigneeDisplayName: fields.assigneeName ?? "Я",
  createdAt: "2026-09-20T05:00:00.000Z", updatedAt: "2026-09-20T05:00:00.000Z",
});
const caseRow = (n, fields) => {
  const step = fields.step ?? null;
  const due = step ? fields.due ?? null : null;
  return {
    studentCaseId: uuid("dddddddd", n), studentDisplayName: fields.name ?? `Студент ${n}`, state: fields.state ?? "active",
    admissionsDirection: "CN", targetCountry: null, targetDegree: null, pipelineStage: fields.stage ?? "documents", pipelineHidden: false,
    nextAction: step, nextActionDueOn: due, dueBand: fields.band, admissionsVersion: "1",
    currentCuratorMembershipId: fields.curator === undefined ? ME : fields.curator, currentCuratorDisplayName: fields.curatorName ?? null,
    isMine: (fields.curator === undefined ? ME : fields.curator) === ME, attentionFlags: fields.flags ?? [],
    overdueTaskCount: fields.overdueTasks ?? 0, documents: null, updatedAt: "2026-09-20T05:00:00.000000Z",
    cursor: `due|0|2026-09-20|${uuid("dddddddd", n)}`,
  };
};
const lead = (n, fields) => ({
  id: uuid("ffffffff", n), name: fields.name ?? `Лид ${n}`, stageKey: fields.stage ?? "no_answer", source: fields.source ?? "website",
  nextAction: fields.action ?? null, nextActionAt: null, due: fields.due ?? "none", stageAgeDays: fields.age === undefined ? 1 : fields.age, latestNote: null, href: "",
  workflow: {
    leadId: uuid("ffffffff", n), currentOwnerMembershipId: fields.owner === undefined ? ME : fields.owner, currentOwnerDisplayName: fields.ownerName ?? null,
    stageKey: "no_answer", nextActionText: fields.action ?? null, nextActionDueDate: fields.dueDate ?? null, workflowVersion: "1",
  },
});
const thread = (n, fields = {}) => ({
  studentCaseId: uuid("dddddddd", n), studentDisplayName: `Студент ${n}`, lastMessageSnippet: "…", lastMessageAt: fields.at ?? "2026-09-25T12:00:00.000Z",
  lastMessageAuthorMembershipId: OTHER, awaitState: fields.state ?? "needs_reply", unread: true,
});
const read = (source, items, state = "complete") => ({ source, state, items });
const bandOf = (queue, band) => queue.bands.find((entry) => entry.band === band) ?? null;

test("tasks: my open tasks by the Bishkek day rule, within 14 days, nothing else", () => {
  const items = todayTaskItems({
    staff: [
      staffTask(1, { dueOn: "2026-09-24" }),
      staffTask(2, { dueAt: "2026-09-26T03:00:00.000Z" }), // сегодня 09:00 — время уже прошло
      staffTask(3, { dueAt: "2026-09-26T09:00:00.000Z" }),
      staffTask(4, { dueOn: "2026-10-10" }), // ровно 14 дней
      staffTask(5, { dueOn: "2026-10-11" }), // дальше горизонта
      staffTask(6, {}), // без срока
      staffTask(7, { dueOn: TODAY, status: "done" }),
    ],
    cases: [
      caseTask(1, { dueOn: TODAY }),
      caseTask(2, { dueOn: TODAY, assignee: OTHER }),
      caseTask(3, { dueOn: "2026-09-20", status: "cancelled" }),
    ],
    actorMembershipId: ME,
    now: NOW,
  });
  assert.deepEqual(items.map((item) => [item.key.split(":")[0], item.task.title, item.band]), [
    ["staff", "Рабочая 1", "overdue"],
    ["staff", "Рабочая 2", "overdue"],
    ["staff", "Рабочая 3", "today"],
    ["staff", "Рабочая 4", "upcoming"],
    ["case", "По студенту 1", "today"],
  ]);
  const caseItem = items.at(-1);
  assert.equal(caseItem.key, `case:${uuid("cccccccc", 1)}`, "the row key is the «Задачи» row key");
  assert.equal(caseItem.openHref, `/tasks?task=${uuid("cccccccc", 1)}&kind=case&case=${uuid("dddddddd", 1)}`);
  assert.deepEqual(caseItem.who, { name: "Студент 1", href: `/profile?case=${uuid("dddddddd", 1)}&tab=overview` });
  assert.equal(items[0].openHref, `/tasks?task=${uuid("bbbbbbbb", 1)}`);
  assert.equal(items[0].who, null);
  assert.throws(() => todayTaskItems({ staff: [staffTask(1, {}), staffTask(1, {})], cases: [], actorMembershipId: ME, now: NOW }), /duplicate/u);
});

test("students: only «шаг не задан»; a dated step, an overdue step and a deadline flag no longer make a row (they are tasks)", () => {
  const rows = [
    caseRow(1, { step: "Апостиль", due: "2026-09-23", band: "overdue" }),
    caseRow(2, { step: "Позвонить", due: TODAY, band: "today" }),
    caseRow(3, { band: "no_step" }),
    caseRow(4, { step: "Пакет", due: "2026-10-02", band: "later" }),
    caseRow(5, { step: "Без даты", band: "undated" }),
    caseRow(7, { step: "Решение", due: "2026-09-30", band: "later", flags: ["overdue"] }),
    caseRow(8, { band: "no_step", curator: OTHER }),
  ];
  const items = todayStudentItems(rows, TODAY);
  assert.deepEqual(items.map((item) => [item.title, item.band, item.reason, item.due]), [
    ["Задать следующий шаг", "no_step", "шаг не задан", null],
  ]);
  assert.equal(items[0].openHref, `/profile?view=mine&open=${uuid("dddddddd", 3)}`);
  // Руководителю — дела названного куратора: «Мои» тут чужие, поэтому строка открывает «Все в работе» с этим куратором.
  assert.deepEqual(todayStudentItems(rows, TODAY, OTHER).map((item) => item.openHref), [`/profile?view=active&curator=${OTHER}&open=${uuid("dddddddd", 8)}`]);
});

test("handoffs: only my acceptance, and «нужен куратор» only for those who assign curators", () => {
  const rows = [
    caseRow(1, { band: "no_step", state: "pending", flags: ["awaiting_ack"] }),
    caseRow(2, { band: "no_step", state: "pending", flags: ["awaiting_ack"], curator: OTHER }),
    caseRow(3, { band: "no_step", state: "pending", flags: ["needs_curator"], curator: null }),
    caseRow(4, { step: "Чужое", due: "2026-09-20", band: "overdue", flags: ["overdue"], curator: OTHER }),
  ];
  assert.deepEqual(todayHandoffItems(rows, { coverage: false }).map((item) => [item.title, item.reason]), [["Принять дело", "ждёт принятия"]]);
  const coverage = todayHandoffItems(rows, { coverage: true });
  assert.deepEqual(coverage.map((item) => [item.title, item.reason, item.openHref]), [
    ["Принять дело", "ждёт принятия", `/profile?view=needs_action&open=${uuid("dddddddd", 1)}`],
    ["Назначить куратора", "нужен куратор", `/profile?view=needs_curator&open=${uuid("dddddddd", 3)}`],
  ]);
  assert.ok(coverage.every((item) => item.band === "waiting"));
  // Руководителю — дело названного куратора, и открывается оно в списке этого куратора.
  assert.deepEqual(todayHandoffItems(rows, { coverage: false, curator: OTHER }).map((item) => [item.key, item.openHref]),
    [[`student:${uuid("dddddddd", 2)}`, `/profile?view=needs_action&curator=${OTHER}&open=${uuid("dddddddd", 2)}`]]);
});

test("a Europe case names its step with its country's board words on «Сегодня» (№8)", () => {
  const italian = { ...caseRow(9, { band: "no_step", stage: "visa", flags: ["awaiting_ack"] }), admissionsDirection: "EUROPE", targetCountry: "IT" };
  assert.equal(todayStudentItems([italian], TODAY)[0].stage, "Виза", "the Italian board says «Виза», the shared one «Оформление визы»");
  assert.equal(todayHandoffItems([italian], { coverage: false })[0].stage, "Виза");
  assert.equal(todayStages([{ source: "students", state: "complete", students: [italian] }]).get(italian.studentCaseId), "Виза");
});

test("leads and requests: working stages only, the board's due words, unowned requests", () => {
  const leads = todayLeadItems([
    lead(1, { action: "Перезвонить", due: "overdue", dueDate: "2026-09-24" }),
    lead(2, { action: "Договор", due: "today", dueDate: TODAY }),
    lead(3, {}),
    lead(4, { action: "Без даты" }),
    lead(5, { action: "Встреча", due: "later", dueDate: "2026-10-01" }),
    lead(6, { action: "Далеко", due: "later", dueDate: "2026-10-30" }),
    lead(7, { stage: "handed_off", due: "overdue", dueDate: "2026-09-01", action: "Старое" }),
  ], TODAY);
  assert.deepEqual(leads.map((item) => [item.title, item.band, item.reason]), [
    // «Просрочено» — только у задач (16.12): шаг с прошедшим сроком стоит в «Сегодня».
    ["Перезвонить", "today", "следующее действие"],
    ["Договор", "today", "действие на сегодня"],
    ["Назначить следующее действие", "no_step", "действие не назначено"],
    ["Без даты", "no_step", "срок не назначен"],
    ["Встреча", "upcoming", "следующее действие"],
  ]);
  assert.equal(leads[0].openHref, `/profile?id=${uuid("ffffffff", 1)}`);
  assert.equal(leads[0].who.href, `/profile?id=${uuid("ffffffff", 1)}`);
  const requests = todayRequestItems([
    lead(8, { stage: "new", owner: null, source: "website" }),
    lead(9, { stage: "qualified", owner: null, source: "unknown_source" }),
    lead(10, { stage: "new", owner: OTHER }),
    lead(11, { stage: "handed_off", owner: null }),
  ]);
  assert.deepEqual(requests.map((item) => [item.title, item.reason, item.band]), [
    ["Новая заявка", "нет ответственного · сайт", "waiting"],
    // Неизвестный ключ источника не выводится сырым.
    ["Лид без ответственного", "нет ответственного", "waiting"],
  ]);
  // «Когда» у заявки — только слово из дней на этапе «Новый»; даты чтение не даёт, и она не выдумывается.
  assert.deepEqual(requests.map((item) => item.waitingDays), [1, null], "days in «Новый» only: a later stage's age is not time without an owner");
  assert.deepEqual(todayWhen(requests[0], NOW), { dateTime: null, text: null, word: "ждёт 1 дн", overdue: false });
  assert.equal(todayWhen(requests[1], NOW), null);
  const [fresh] = todayRequestItems([lead(12, { stage: "new", owner: null, age: 0 })]);
  assert.equal(todayWhen(fresh, NOW).word, "сегодня");
  assert.equal(todayRequestItems([lead(13, { stage: "new", owner: null, age: null })])[0].waitingDays, null);
});

test("an unknown-number lead is «Номер …» in Today as in «Заявки»: the word «звонок» is the source in the reason, not a second name", () => {
  const caller = (n, fields) => lead(n, { stage: "new", owner: null, name: "Звонок +996 ••• 00 02 03", ...fields });
  const requests = todayRequestItems([
    caller(14, { source: "phone_call" }),
    caller(15, { source: "phone_call", name: "Звонок ••••4521" }),
    caller(16, { source: "phone_call", name: "Звонок родителей Айгерим" }),
    caller(17, { source: "website" }),
  ]);
  assert.deepEqual(requests.map((item) => [item.who.name, item.reason]), [
    ["Номер +996 ••• 00 02 03", "нет ответственного · звонок"],
    ["Номер ••••4521", "нет ответственного · звонок"],
    ["Звонок родителей Айгерим", "нет ответственного · звонок"],
    ["Звонок +996 ••• 00 02 03", "нет ответственного · сайт"],
  ]);
  const mine = todayLeadItems([lead(18, { source: "phone_call", name: "Звонок +996 ••• 00 02 04", action: "Перезвонить", due: "today", dueDate: TODAY })], TODAY);
  assert.equal(mine[0].who.name, "Номер +996 ••• 00 02 04");
});

test("chats: the «Нужен ответ» state of the read, waiting since the last message", () => {
  const items = todayChatItems([thread(1, { at: "2026-09-22T08:30:00.000Z" }), thread(2, { state: "awaiting_student" })]);
  assert.equal(items.length, 1);
  assert.equal(items[0].openHref, `/messages?case=${uuid("dddddddd", 1)}&queue=needs_reply`);
  assert.deepEqual(todayWhen(items[0], NOW), { dateTime: "2026-09-22T08:30:00.000Z", text: "22.09", word: "4 дн назад", overdue: false });
  assert.deepEqual(todayWhen({ due: { dueOn: "2026-09-24", dueAt: null }, since: null }, NOW), { dateTime: "2026-09-24", text: "24.09", word: "прошёл", overdue: true });
  assert.equal(todayWhen({ due: null, since: null }, NOW), null);
});

test("bands follow urgency; one case from two reads is one row in its most urgent band", () => {
  const mine = todayStudentItems([caseRow(1, { band: "no_step" })], TODAY);
  const handoffs = todayHandoffItems([caseRow(1, { band: "no_step", flags: ["awaiting_ack"] })], { coverage: false });
  const queue = buildTodayQueue([
    read("students", mine),
    read("handoffs", handoffs),
    read("chats", todayChatItems([thread(5, { at: "2026-09-25T00:00:00.000Z" }), thread(6, { at: "2026-09-20T00:00:00.000Z" })])),
    read("leads", todayLeadItems([lead(1, {}), lead(2, { action: "Встреча", due: "later", dueDate: "2026-09-29" })], TODAY)),
  ], NOW);
  assert.deepEqual(queue.bands.map((band) => band.band), ["waiting", "no_step", "upcoming"]);
  assert.deepEqual(TODAY_BANDS, ["overdue", "today", "calls", "waiting", "no_step", "upcoming"]);
  // Дело без шага, ждущее принятия, — одна строка в самой срочной группе («Ждут вас»), а не две.
  assert.equal(bandOf(queue, "no_step").items.filter((item) => item.key === `student:${uuid("dddddddd", 1)}`).length, 0);
  assert.equal(bandOf(queue, "waiting").items.filter((item) => item.key === `student:${uuid("dddddddd", 1)}`).length, 1);
  // Ждущие дольше всех — первыми.
  assert.deepEqual(bandOf(queue, "waiting").items.map((item) => item.key), [`chat:${uuid("dddddddd", 6)}`, `chat:${uuid("dddddddd", 5)}`, `student:${uuid("dddddddd", 1)}`]);
  // Заявка встаёт по дню прихода среди переписок: 3 дня назад — после сообщения 20.09, раньше вчерашней заявки и сообщения 25.09.
  const mixed = buildTodayQueue([
    read("chats", todayChatItems([thread(5, { at: "2026-09-25T00:00:00.000Z" }), thread(6, { at: "2026-09-20T00:00:00.000Z" })])),
    read("requests", todayRequestItems([lead(20, { stage: "new", owner: null, age: 1 }), lead(21, { stage: "new", owner: null, age: 3 })])),
  ], NOW);
  assert.deepEqual(bandOf(mixed, "waiting").items.map((item) => item.key), [
    `chat:${uuid("dddddddd", 6)}`, `lead:${uuid("ffffffff", 21)}`, `lead:${uuid("ffffffff", 20)}`, `chat:${uuid("dddddddd", 5)}`,
  ]);
  // Без шага: дольше всех стоящие на этапе — первыми; сколько стоит дело студента, чтение не говорит — оно в конце.
  const still = buildTodayQueue([
    read("students", mine),
    read("leads", todayLeadItems([lead(1, { age: 2 }), lead(2, { age: 30 }), lead(3, { age: null })], TODAY)),
  ], NOW);
  assert.deepEqual(bandOf(still, "no_step").items.map((item) => item.key), [
    `lead:${uuid("ffffffff", 2)}`, `lead:${uuid("ffffffff", 1)}`, `student:${uuid("dddddddd", 1)}`, `lead:${uuid("ffffffff", 3)}`,
  ]);
  assert.equal(bandOf(queue, "upcoming").label, "Ближайшие 14 дней");
  assert.equal(buildTodayQueue([read("tasks", [])], NOW).bands.length, 0, "empty bands are not drawn");
  assert.throws(() => buildTodayQueue([read("tasks", []), read("tasks", [])], NOW), /twice/u);
});

test("«Звонки»: перезвон на сегодня и пропущенный — только здесь, будущий — в ближайших; ничей звонок — здесь, другие заявки ждут", () => {
  const tasks = todayTaskItems({
    staff: [
      staffTask(1, { title: "Перезвонить клиенту", dueOn: "2026-09-20" }),
      staffTask(2, { title: "Перезвонить клиенту: недозвон", dueOn: "2026-09-25" }),
      staffTask(3, { title: "Перезвонить клиенту", dueAt: "2026-09-26T09:00:00.000Z" }), // сегодня 15:00
      staffTask(4, { title: "Перезвонить клиенту: недозвон", dueAt: "2026-09-26T03:00:00.000Z" }), // сегодня 09:00 — время прошло
      staffTask(5, { title: "Перезвонить клиенту", dueOn: "2026-09-27" }),
      staffTask(6, { title: "Перезвонить клиенту", dueOn: "2026-10-30" }), // дальше горизонта
      staffTask(7, { title: "Перезвонить родителям", dueOn: TODAY }), // обычная задача, её завёл человек
    ],
    cases: [caseTask(1, { title: "Перезвонить клиенту", dueOn: "2026-09-25" })], // задача по студенту
    actorMembershipId: ME, now: NOW,
  });
  const requests = todayRequestItems([
    lead(1, { stage: "new", owner: null, source: "phone_call", age: 3 }),
    lead(2, { stage: "qualified", owner: null, source: "phone_call" }), // сколько ждёт, неизвестно
    lead(3, { stage: "new", owner: null, source: "whatsapp", age: 3 }),
  ]);
  const staff = (n) => `staff:${uuid("bbbbbbbb", n)}`;
  const request = (n) => `lead:${uuid("ffffffff", n)}`;
  const queue = buildTodayQueue([read("tasks", tasks), read("requests", requests)], NOW);
  assert.deepEqual(queue.bands.map(({ band, items }) => [band, items.map((item) => item.key)]), [
    ["overdue", [`case:${uuid("cccccccc", 1)}`]],
    ["today", [staff(7)]],
    // Сегодняшние по времени, потом пропущенные от вчерашнего к давнему; неизвестно когда — в конце.
    ["calls", [staff(4), staff(3), staff(2), request(1), staff(1), request(2)]],
    ["waiting", [request(3)]],
    ["upcoming", [staff(5)]],
  ]);
});

test("no invented numbers: a band counts only when every read writing into it is complete", () => {
  const tasks = todayTaskItems({ staff: [staffTask(1, { dueOn: "2026-09-24" }), staffTask(2, { dueOn: TODAY })], cases: [], actorMembershipId: ME, now: NOW });
  const chats = todayChatItems([thread(1)]);
  const requests = todayRequestItems([lead(1, { stage: "new", owner: null })]);
  const complete = buildTodayQueue([read("tasks", tasks), read("requests", requests)], NOW);
  assert.deepEqual(complete.bands.map((band) => [band.band, band.count, band.note]), [["overdue", 1, null], ["today", 1, null], ["waiting", 1, null]]);
  assert.equal(bandOf(complete, "today").label, "Сегодня · сб 26.09");
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.notices, []);

  // Неполные задачи гасят числа только своих групп; «Ждут вас» остаётся с числом.
  const partial = buildTodayQueue([read("tasks", tasks, "partial"), read("requests", requests)], NOW);
  assert.deepEqual(partial.bands.map((band) => [band.band, band.count]), [["overdue", null], ["today", null], ["waiting", 1]]);
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.notices, [{
    source: "tasks", kind: "partial", text: "Показаны не все задачи — числа скрыты.",
    link: { label: "Все задачи", href: "/tasks" },
  }]);

  // Ошибка источника — на месте и с «Повторить»; строки остальных источников остаются.
  const failed = buildTodayQueue([{ source: "tasks", state: "error" }, read("students", todayStudentItems([caseRow(1, { band: "no_step" })], TODAY)), read("requests", requests)], NOW);
  assert.deepEqual(failed.bands.map((band) => [band.band, band.count, band.items.length]), [["waiting", 1, 1], ["no_step", 1, 1]]);
  assert.deepEqual(failed.notices[0], { source: "tasks", kind: "error", text: "Задачи не загрузились.", link: { label: "Повторить", href: "/main" } });
  assert.equal(failed.applicable, true);

  // С миграции 245 ответ сотрудника снимает «Нужен ответ»: у группы с перепиской честное число и нет оговорки.
  const withChats = buildTodayQueue([read("tasks", tasks), read("requests", requests), read("chats", chats)], NOW);
  assert.deepEqual(bandOf(withChats, "waiting").count, 2);
  assert.equal(bandOf(withChats, "waiting").items.length, 2);
  assert.equal(bandOf(withChats, "waiting").note, null);
  assert.deepEqual(TODAY_UNCOUNTED, {});
  // Строка переписки: заголовок — кто ждёт, под ним «Переписка» (не «Ответить в переписке» и не «нужен ответ»).
  const chatRow = bandOf(withChats, "waiting").items.find((item) => item.source === "chats");
  assert.equal(chatRow.reason, "Переписка");
  assert.equal(chatRow.who, null);
  assert.equal(chatRow.title, "Студент 1");
  // «Ответить в переписке» — что сделать, а не второе имя строки.
  const { name, note } = todayRowWords(chatRow, NOW, { lead: null, group: null });
  assert.deepEqual([name, note], ["Студент 1", "Ответить в переписке"]);
  assert.equal(bandOf(withChats, "overdue").count, 1, "other bands keep their numbers");
  assert.equal(withChats.complete, true, "rows are all read: «На сегодня всё» is not blocked by the missing number");
  // Неполное чтение уже названо над очередью: у группы без числа своей строки нет.
  const partialChats = buildTodayQueue([read("chats", chats, "partial")], NOW);
  assert.deepEqual([bandOf(partialChats, "waiting").count, bandOf(partialChats, "waiting").note], [null, null]);
  // Пустые переписки число не гасят.
  assert.equal(bandOf(buildTodayQueue([read("requests", requests), read("chats", [])], NOW), "waiting").count, 1);
});

test("merged rows: a partial read hides the numbers of every band its missing rows could change", () => {
  // Два моих дела без шага; одно из них ещё и ждёт моего принятия (одно дело из «Моих» и «Требуют действия»).
  const mine = todayStudentItems([caseRow(1, { band: "no_step" }), caseRow(2, { band: "no_step" })], TODAY);
  const handoffs = todayHandoffItems([caseRow(2, { band: "no_step", flags: ["awaiting_ack"] })], { coverage: false });
  const complete = buildTodayQueue([read("students", mine), read("handoffs", handoffs)], NOW);
  assert.deepEqual(complete.bands.map((band) => [band.band, band.count]), [["waiting", 1], ["no_step", 1]]);

  // Разбор 60e58029, случай 1: «Требуют действия» прочитано не полностью, строка «ждёт принятия» не пришла.
  // Дело осталось в «Без следующего шага» — там 2 строки, а верный ответ 1: числа нет.
  const handoffsPartial = buildTodayQueue([read("students", mine), read("handoffs", [], "partial")], NOW);
  assert.deepEqual(handoffsPartial.bands.map((band) => [band.band, band.count, band.items.length]), [["no_step", null, 2]]);

  // Случай 2: «Мои» прочитаны не полностью, а дело на самом деле просрочено. Строка «ждёт принятия» —
  // в «Ждут вас», но её место — «Просрочено»: у «Ждут вас» числа нет.
  const studentsPartial = buildTodayQueue([read("students", [], "partial"), read("handoffs", handoffs)], NOW);
  assert.deepEqual(studentsPartial.bands.map((band) => [band.band, band.count, band.items.length]), [["waiting", null, 1]]);
  const studentsFailed = buildTodayQueue([{ source: "students", state: "error" }, read("handoffs", handoffs)], NOW);
  assert.equal(bandOf(studentsFailed, "waiting").count, null, "a failed read hides the same numbers as a partial one");

  // Которые группы от какого чтения зависят — одна таблица; лиды и заявки сливаются так же, как дела.
  assert.deepEqual(todayBandsDependingOn("handoffs"), ["waiting", "no_step"]);
  assert.deepEqual(todayBandsDependingOn("students"), ["waiting", "no_step"]);
  assert.deepEqual(todayBandsDependingOn("requests"), ["calls", "waiting", "no_step", "upcoming"]);
  assert.deepEqual(todayBandsDependingOn("leads"), ["today", "calls", "waiting", "no_step", "upcoming"], "лид и заявка — одна строка, а заявка бывает и звонком; «Просрочено» от лидов не зависит");
  assert.deepEqual(todayBandsDependingOn("tasks"), ["overdue", "today", "calls", "upcoming"]);
  assert.deepEqual(todayBandsDependingOn("chats"), ["waiting"]);
  for (const source of TODAY_SOURCES) {
    for (const other of TODAY_MERGED_SOURCES[source]) assert.ok(TODAY_MERGED_SOURCES[other].includes(source), `${source} ↔ ${other}`);
  }
  // Лид из «Моих лидов» без действия и он же в «Без ответственного» (чтения в разное время): неполная
  // «Без ответственного» гасит «Без следующего шага».
  const leadRows = todayLeadItems([lead(1, {}), lead(2, {})], TODAY);
  assert.equal(bandOf(buildTodayQueue([read("leads", leadRows), read("requests", [], "partial")], NOW), "no_step").count, null);
  assert.equal(bandOf(buildTodayQueue([read("leads", leadRows), read("requests", [])], NOW), "no_step").count, 2);

  // Строки источников с разными ключами не сливаются молча: незаявленное слияние — ошибка сборки.
  const clash = [{ ...todayChatItems([thread(1)])[0], key: `student:${uuid("dddddddd", 1)}` }];
  assert.throws(() => buildTodayQueue([read("students", mine), read("chats", clash)], NOW), /do not share keys/u);
});

test("denied and preview sources name themselves without hiding the numbers the role can read", () => {
  const queue = buildTodayQueue([
    read("tasks", todayTaskItems({ staff: [staffTask(1, { dueOn: TODAY })], cases: [], actorMembershipId: ME, now: NOW })),
    { source: "students", state: "denied" },
    { source: "leads", state: "preview" },
    { source: "requests", state: "preview" },
  ], NOW);
  assert.equal(bandOf(queue, "today").count, 1);
  assert.equal(queue.complete, true);
  assert.deepEqual(queue.notices.map((notice) => [notice.source, notice.kind, notice.text, notice.link]), [
    ["students", "denied", "Очередь студентов недоступна вашей роли.", null],
    // Лиды и заявки — одно чтение доски: при просмотре роли одна строка.
    ["leads", "preview", "При просмотре роли лиды и заявки не показываются.", null],
  ]);
  const none = buildTodayQueue([{ source: "leads", state: "preview" }, { source: "requests", state: "preview" }], NOW);
  assert.equal(none.applicable, false);
});

test("«На сегодня всё» only after complete reads; the nearest due date comes from the next 14 days", () => {
  const upcoming = todayLeadItems([lead(1, { action: "Встреча", due: "later", dueDate: "2026-10-01" }), lead(2, { action: "Позже", due: "later", dueDate: "2026-10-05" })], TODAY);
  const done = buildTodayQueue([read("tasks", []), read("leads", upcoming)], NOW);
  assert.equal(done.actionEmpty, true);
  assert.equal(done.complete, true);
  assert.deepEqual(done.nearest, { day: "2026-10-01", weekday: "чт", date: "01.10" });
  assert.equal(bandOf(done, "upcoming").count, 2);
  const nothing = buildTodayQueue([read("tasks", [])], NOW);
  assert.equal(nothing.actionEmpty, true);
  assert.equal(nothing.nearest, null);
  // Пустое неполное чтение — не «всё»: экран говорит о прочитанной части.
  const unknown = buildTodayQueue([read("tasks", [], "partial")], NOW);
  assert.equal(unknown.actionEmpty, true);
  assert.equal(unknown.complete, false);
});

const actor = (fields) => ({
  authUserId: ME, profileId: ME, membershipId: ME, organizationId: ORG, displayName: "Сотрудник", platformAccessVersion: 1,
  email: "synthetic@example.invalid", presentationRole: null, systemRole: "staff", assignments: [], permissionKeys: [], ...fields,
});
// Права настоящих ролей — шаблоны миграции 173 вместе с общими разделами (читаются из файла миграции).
const ADMISSIONS = roleTemplates.staffRoleKeys("admissions");
const ADMISSIONS_MANAGER = roleTemplates.staffRoleKeys("admissions-manager");
const SALES = roleTemplates.staffRoleKeys("sales");
const SALES_MANAGER = roleTemplates.staffRoleKeys("sales-manager");
/** Ведёт и лидов, и студентов. */
const SALES_AND_ADMISSIONS = [...new Set([...SALES, ...ADMISSIONS])];
/** Руководитель продаж: видит звонки всех (миграция 291). «Sales Manager» — и обычный продажник, по этому шаблону его не узнать. */
const SALES_HEAD_KEYS = [...SALES, "telephony.report.read.all"];

test("role scoping: each role reads only its own sources, on the real 173 role templates", () => {
  // Шаблон Admissions несёт lead.read (видеть лид дела), но продаж не ведёт: лидов и заявок у неё нет.
  assert.ok(ADMISSIONS.includes("lead.read") && !ADMISSIONS.includes("lead.sales.workflow.manage") && !ADMISSIONS.includes("sales.register.read"));
  assert.deepEqual(todayAccess(actor({ systemRole: "admin" })), {
    sources: ["tasks", "students", "handoffs", "leads", "requests", "chats", "inbox"], coverage: true, preview: false,
    role: { sales: true, admissions: true }, team: { sales: true, admissions: true }, assign: true,
  });
  assert.deepEqual(todayAccess(actor({ permissionKeys: ADMISSIONS })), {
    sources: ["tasks", "students", "handoffs", "chats", "inbox"], coverage: false, preview: false,
    role: { sales: false, admissions: true }, team: { sales: false, admissions: false }, assign: false,
  });
  assert.deepEqual(todayAccess(actor({ permissionKeys: ADMISSIONS_MANAGER })), {
    sources: ["tasks", "students", "handoffs", "chats", "inbox"], coverage: true, preview: false,
    role: { sales: false, admissions: true }, team: { sales: false, admissions: true }, assign: false,
  });
  // Отдел по людям открывает не шаблон «Sales Manager», а отчёт звонков по всем.
  for (const [permissionKeys, head] of [[SALES, false], [SALES_MANAGER, false], [SALES_HEAD_KEYS, true]]) {
    assert.deepEqual(todayAccess(actor({ permissionKeys })), {
      sources: ["tasks", "leads", "requests", "inbox"], coverage: false, preview: false,
      role: { sales: true, admissions: false }, team: { sales: head, admissions: false }, assign: permissionKeys.includes("lead.sales.owner.assign"),
    });
  }
  assert.deepEqual(todayAccess(actor({ permissionKeys: ["telephony.report.read.all"] })).team, { sales: false, admissions: false }, "отчёт звонков без работы продаж отдела не открывает");
  // Одно lead.read — чтение, не работа продаж; назначение ответственных — работа продаж.
  assert.deepEqual(todayAccess(actor({ permissionKeys: ["lead.read"] })).sources, []);
  assert.deepEqual(todayAccess(actor({ permissionKeys: ["lead.read", "lead.sales.owner.assign"] })).sources, ["leads", "requests"]);
  assert.deepEqual(todayAccess(actor({ permissionKeys: ["lead.sales.workflow.manage"] })).sources, [], "no sales work without reading leads");
  assert.deepEqual(todayAccess(actor({ permissionKeys: ["sales.register.read"] })).sources, [], "report-only role has no queue");
  // Просмотр роли «Продажи» у Admin: права роли, а не Admin; назначение кураторов не показывается.
  assert.deepEqual(todayAccess(actor({ systemRole: "admin", presentationRole: "sales" })), {
    sources: ["tasks", "leads", "requests", "inbox"], coverage: false, preview: true,
    role: { sales: true, admissions: false }, team: { sales: false, admissions: false }, assign: false,
  });
  assert.deepEqual(todayAccess(actor({ systemRole: "admin", presentationRole: "admissions" })).sources, ["tasks", "students", "handoffs", "chats", "inbox"]);
});

test("the empty-day action follows the role's sources, not lead.read alone; the header carries no board links", () => {
  const linksOf = (fields, canReadReport = false) => {
    const who = actor(fields);
    return todayLinks(who, todayAccess(who), { canReadReport });
  };
  // Настоящая Admissions (lead.read по 173): «Открыть студентов», без воронки продаж.
  assert.deepEqual(linksOf({ permissionKeys: ADMISSIONS }), { mainAction: { label: "Открыть студентов", href: "/profile" } });
  assert.deepEqual(linksOf({ permissionKeys: SALES }, true), { mainAction: { label: "Открыть воронку продаж", href: "/pipeline" } });
  assert.deepEqual(linksOf({ permissionKeys: ["sales.register.read"] }, true), { mainAction: { label: "Открыть отчёт продаж", href: "/finance?tab=sales" } });
  assert.deepEqual(linksOf({ permissionKeys: ["lead.read"] }), { mainAction: null });
});

test("«Динамика по дням» under «Сегодня» is for those who work leads without report records; a curator gets no sales item (28.12.2026)", () => {
  const menu = (permissionKeys, href = "/main", query = "view=sales") => buildV3Navigation(actor({ permissionKeys }), href, new URLSearchParams(query));
  const sections = (model) => model.sections.map((link) => link.id);
  const sales = (model) => model.groups.flatMap((group) => group.links.map((link) => link.id));
  // Ведёт лиды, но записи отчёта не читает: «Финансы» не открыты, графики — отдельным пунктом.
  const seller = menu(["lead.read", "lead.sales.workflow.manage"]);
  assert.deepEqual(sections(seller), []);
  assert.ok(sales(seller).includes("sales-dynamics"));
  assert.equal(seller.activeId, "sales-dynamics");
  // Куратор читает лид своего студента (lead.read), но продаж в меню у него нет; прежний адрес подсвечивает «Сегодня».
  const admissions = menu(ADMISSIONS);
  assert.deepEqual(sections(admissions), []);
  assert.ok(!sales(admissions).includes("sales-dynamics"));
  assert.equal(admissions.activeId, "home");
  // Читатель записей отчёта идёт во «Финансы» (вкладка «Отчёт продаж») и своего пункта «Динамика продаж» не имеет.
  const reader = menu(["sales.register.read"], "/finance", "tab=sales");
  assert.deepEqual(sections(reader), ["finance"]);
  assert.ok(!sales(reader).includes("sales-dynamics"));
  assert.ok(!sales(menu(["case.read.full", "profile.read.full"])).includes("sales-dynamics"), "no lead and no report read — no item");
  assert.deepEqual(sections(menu(["case.read.full", "profile.read.full"])), []);
  const view = readFileSync(new URL("../src/components/staff/sales-next/SalesTabView.tsx", import.meta.url), "utf8");
  assert.match(view, /if \(!canReadReport && !canReadSales\) return <SalesDynamicsNextView dynamics=\{null\} tabs=\{tabs\} noAccess \/>;/u);
  assert.match(view, /if \(!canReadReport\) return <SalesDynamicsNextView dynamics=\{section\} tabs=\{tabs\} \/>;/u);
  assert.match(view, /open=\{!canReadReport \|\| typeof query\.period === "string"\}/u);
  assert.match(view, /home === "today" \? false/u, "under «Сегодня» the register is never drawn");
  const main = readFileSync(new URL("../src/app/(staff)/main/page.tsx", import.meta.url), "utf8");
  assert.match(main, /if \(query\.view === "sales" && staffCanSalesTab\(actor\)\) redirect\(salesReportRedirectHref\(query\)\);/u, "report readers are redirected");
  assert.match(main, /if \(query\.view === "sales" && canReadSales && staffWorksSales\(actor\)\) return <SalesTabView actor=\{actor\} query=\{query\} home="today" \/>;/u, "those who work leads keep the dynamics here");
});

function fakeReaders(overrides = {}) {
  const calls = [];
  return {
    calls,
    readers: {
      async listStaffTaskPages(_actor, options) { calls.push(["staff", options]); return { rows: [staffTask(1, { dueOn: TODAY })], complete: true }; },
      async listCaseTasks(_actor, options) { calls.push(["case", options]); return { rows: [], nextCursor: null }; },
      async readStudentCaseQueue(_actor, request) {
        calls.push(["students", request]);
        return { view: request.view, sort: "due", today: TODAY, rows: [], nextCursor: null };
      },
      async readLeads(_actor, assignment) { calls.push(["leads", assignment]); return { leads: [], truncated: false }; },
      async readChats() { calls.push(["chats"]); return { rows: [], truncated: false }; },
      async readWaitingChats() { calls.push(["inbox"]); return { rows: [], truncated: false }; },
      async readTeammates(_actor, team) { calls.push(["teammates", team]); return []; },
      ...overrides,
    },
  };
}

test("readTodayQueue: existing reads with their own limits, each failing on its own", async () => {
  // Сотрудник, который ведёт и лидов, и студентов: все семь источников, и в каждом — только своё.
  const employee = actor({ permissionKeys: SALES_AND_ADMISSIONS });
  const studentRequests = [];
  const { readers, calls } = fakeReaders({
    async readChats() { throw new Error("offline"); },
    async readStudentCaseQueue(_actor, request) {
      studentRequests.push(request);
      if (request.view === "needs_action") throw new TodaySourceDenied();
      return { view: request.view, sort: "due", today: TODAY, rows: [], nextCursor: "due|0|2026-09-26|x" };
    },
  });
  const { reads, team } = await readTodayQueue(employee, { now: NOW, readers });
  assert.deepEqual(reads.map((entry) => [entry.source, entry.state]), [
    ["tasks", "complete"], ["students", "partial"], ["handoffs", "denied"], ["leads", "complete"], ["requests", "complete"], ["chats", "error"], ["inbox", "complete"],
  ]);
  assert.deepEqual(team, []);
  assert.ok(!calls.some(([kind]) => kind === "teammates"), "список сотрудников отдела читает только руководитель");
  assert.deepEqual(calls.find(([kind]) => kind === "staff")[1], { view: "mine", status: "active", maxPages: TODAY_TEAM_READ_PAGES.staff }, "all staff pages in one read (372)");
  assert.equal(calls.filter(([kind]) => kind === "staff").length, 1);
  assert.deepEqual(calls.find(([kind]) => kind === "case")[1], { pageSize: 100, cursor: null, dueTo: "2026-10-10" });
  assert.deepEqual(calls.filter(([kind]) => kind === "leads").map(([, assignment]) => assignment).sort(), ["mine", "unassigned"]);
  assert.deepEqual(studentRequests.map((request) => request.view).sort(), ["mine", "needs_action"]);
  assert.ok(studentRequests.every((request) => request.sort === "due" && request.pageSize === 100));

  // Предел страниц — неполное чтение, а не тихо обрезанный список.
  const staffReads = [];
  const endless = fakeReaders({ async listStaffTaskPages(_actor, options) { staffReads.push(options.maxPages); return { rows: [], complete: false }; } });
  const sales = await readTodayQueue(actor({ permissionKeys: SALES }), { now: NOW, readers: endless.readers });
  assert.deepEqual(sales.reads.map((entry) => [entry.source, entry.state]), [["tasks", "partial"], ["leads", "complete"], ["requests", "complete"], ["inbox", "complete"]]);
  assert.deepEqual(staffReads, [TODAY_TEAM_READ_PAGES.staff], "one read, the same limit as a head's: his number for this person and her own are equal");
  assert.ok(!endless.calls.some(([kind]) => ["case", "students", "chats"].includes(kind)), "no read outside the role");

  // Просмотр роли: доска продаж не читается, её проекция просмотру отказывает.
  const preview = fakeReaders();
  const shown = await readTodayQueue(actor({ systemRole: "admin", presentationRole: "sales" }), { now: NOW, readers: preview.readers });
  assert.deepEqual(shown.reads.map((entry) => [entry.source, entry.state]), [["tasks", "complete"], ["leads", "preview"], ["requests", "preview"], ["inbox", "preview"]]);
  assert.ok(!preview.calls.some(([kind]) => kind === "leads" || kind === "inbox"));
});

test("readTodayQueue: руководителю и администратору — те же источники шире, но доска и дела читаются один раз; чужой отдел не читается", async () => {
  for (const [name, who, expected] of [
    ["администратор", { systemRole: "admin" }, { staff: ["all"], case: 1, students: ["active", "needs_curator"], leads: ["all"], chats: 1, inbox: 1, teammates: [{ sales: true, admissions: true }] }],
    ["руководитель продаж", { permissionKeys: SALES_HEAD_KEYS }, { staff: ["all"], case: 0, students: [], leads: ["all"], chats: 0, inbox: 1, teammates: [{ sales: true, admissions: false }] }],
    ["руководитель ОЗО", { permissionKeys: ADMISSIONS_MANAGER }, { staff: ["all"], case: 1, students: ["active", "needs_curator"], leads: [], chats: 1, inbox: 1, teammates: [{ sales: false, admissions: true }] }],
  ]) {
    const { readers, calls } = fakeReaders();
    const { reads } = await readTodayQueue(actor(who), { now: NOW, readers });
    const asked = (kind) => calls.filter(([entry]) => entry === kind).map(([, request]) => request);
    assert.deepEqual({
      staff: asked("staff").map((request) => request.view), case: asked("case").length, students: asked("students").map((request) => request.view).sort(),
      leads: asked("leads"), chats: asked("chats").length, inbox: asked("inbox").length, teammates: asked("teammates"),
    }, expected, name);
    assert.ok(reads.every((entry) => entry.state === "complete"), name);
    assert.ok(asked("staff").every((request) => request.status === "active" && request.maxPages === TODAY_TEAM_READ_PAGES.staff), name);
  }

  // Строк больше, чем страниц: каждый вид читается страница за страницей до своего предела, и источник честно неполный.
  const pages = {};
  const endless = (kind, cursor) => String((pages[kind] ??= []).push(cursor));
  const { readers } = fakeReaders({
    async listCaseTasks(_actor, { cursor }) { return { rows: [], nextCursor: endless("tasks", cursor) }; },
    async readStudentCaseQueue(_actor, { view, cursor }) { return { view, sort: "due", today: TODAY, rows: [], nextCursor: endless(view, cursor) }; },
  });
  const { reads } = await readTodayQueue(actor({ systemRole: "admin" }), { now: NOW, readers });
  const chain = (length) => [null, ...Array.from({ length: length - 1 }, (_, index) => String(index + 1))];
  const { cases, students } = TODAY_TEAM_READ_PAGES;
  assert.deepEqual(pages, { tasks: chain(cases), active: chain(students), needs_curator: chain(students) });
  assert.deepEqual(reads.filter((entry) => entry.state === "partial").map((entry) => entry.source), ["tasks", "students", "handoffs"]);
});

test("the report funnel uses the board definition: a handed-off lead is «Переданы», never «Новый»", () => {
  const stages = [
    { key: "new", title: "Новый", gate: false, terminal: false },
    { key: "qualified", title: "Квалифицирован", gate: false, terminal: false },
    { key: "handed_off", title: "Переданы", gate: false, terminal: true },
  ];
  const lead = (stageKey) => ({ stageKey, workflow: { currentOwnerMembershipId: "fictional-owner" } });
  const funnel = salesBoardFunnel({ leads: [lead("handed_off"), lead("qualified")], truncated: false }, stages);
  assert.deepEqual(funnel, {
    status: "available", working: 1,
    stages: [{ key: "new", name: "Новый", value: 0 }, { key: "qualified", name: "Квалифицирован", value: 1 }, { key: "handed_off", name: "Переданы", value: 1 }],
  });
  assert.deepEqual(salesBoardFunnel({ leads: [lead("new")], truncated: false }, stages).stages.map((stage) => [stage.key, stage.value]), [["new", 1], ["qualified", 0], ["handed_off", 0]],
    "этап без лидов показан с нулём, как на доске");
  assert.deepEqual(salesBoardFunnel({ leads: [lead("new")], truncated: true }, stages), { status: "truncated" });
  assert.throws(() => salesBoardFunnel({ leads: [lead("lost")], truncated: false }, stages), /outside its stages/u);
  // Тестовый лид (№46) не входит ни в один этап и не в «в работе».
  const withTest = salesBoardFunnel({ leads: [lead("new"), { ...lead("new"), isTest: true }, { ...lead("handed_off"), isTest: true }], truncated: false }, stages);
  assert.deepEqual([withTest.working, withTest.stages.map((stage) => stage.value)], [1, [1, 0, 0]]);
});

test("«Динамика по дням» links keep the report period and filters and return to the section", () => {
  const query = { tab: "sales", year: "2026", month: "9", q: "Анна", manager: "Иван & Co", record: "x", returnTo: "https://untrusted.invalid/" };
  assert.deepEqual(salesDynamicsCarry(query), { tab: "sales", year: "2026", month: "9", q: "Анна", manager: "Иван & Co" });
  const week = new URL(salesDynamicsHref(query, { key: "week" }), "https://crm.test");
  assert.equal(week.pathname, "/finance");
  assert.equal(week.hash, "#sales-dynamics");
  assert.deepEqual(Object.fromEntries(week.searchParams), { tab: "sales", year: "2026", month: "9", q: "Анна", manager: "Иван & Co", period: "week" });
  const custom = new URL(salesDynamicsHref({}, { key: "custom", from: "2026-09-01", to: "2026-09-10" }), "https://crm.test");
  assert.deepEqual(Object.fromEntries(custom.searchParams), { tab: "sales", period: "custom", from: "2026-09-01", to: "2026-09-10" });
});

test("the page date names the Bishkek day in words", () => {
  assert.equal(todayDateLabel("2026-09-26"), "Суббота, 26 сентября");
  assert.equal(todayDateLabel("2026-10-01"), "Четверг, 1 октября");
});

let surfaces = null;
/** Экраны отчёта рисуются один раз и только для своих тестов: сбой рендера не роняет проверки очереди. */
const surfaceHtml = (name) => (surfaces ??= new Map(JSON.parse(execFileSync(
  process.execPath,
  [fileURLToPath(new URL("./e2e/today-static-render.cjs", import.meta.url)), "--json"],
  { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
)).map((surface) => [surface.name, surface.html]))).get(name);
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

test("report: the period cohort and the board never share a bare «Переданы»", () => {
  const html = surfaceHtml("report-dynamics");
  const board = html.indexOf('aria-labelledby="sales-dynamics-board"');
  assert.ok(board > 0, "the board funnel is its own section");
  const period = html.slice(html.indexOf('aria-labelledby="sales-dynamics-period"'), board);
  const current = html.slice(board);
  // Когорта периода — слова со словом области; «Переданы» без него — только колонка доски.
  assert.match(text(period), /Пришло лидов 12 Из них квалифицированы 5 Из них переданы 2/u);
  assert.doesNotMatch(period, />Переданы</u);
  assert.match(current, /<h3 id="sales-dynamics-board"[^>]*>Сейчас на доске<\/h3>/u);
  assert.equal(current.match(/>Переданы</gu)?.length, 1);
  // Легенда и подпись графика — те же слова когорты.
  assert.match(period, /Из них переданы<\/li>/u);
  assert.doesNotMatch(period, /Переданы: /u);
});

test("report: a lead reader without the report gets «Отчёт продаж» of the open section only", () => {
  const html = surfaceHtml("report-lead-read");
  assert.equal(html.match(/<h1\b/gu)?.length, 1);
  assert.match(html, /<h1 class="t-page-title text-fg">Отчёт продаж<\/h1><p class="t-meta mt-1 text-fg-3">Записи продаж вашей роли недоступны: здесь лиды за период и доска продаж\.<\/p>/u);
  assert.match(html, /<details id="sales-dynamics" open="" class=/u);
  assert.match(text(html), /Пришло лидов 12 Из них квалифицированы 5 Из них переданы 2/u);
  assert.doesNotMatch(html, /aria-label="Записи продаж"|Добавить продажу|\bbg-accent\b/u);
});

test("report: charts and funnel are ink; red stays with the page action", () => {
  const html = surfaceHtml("report-dynamics");
  const dynamics = html.slice(html.indexOf('<details id="sales-dynamics"'));
  assert.doesNotMatch(dynamics, /var\(--accent\)|\bbg-accent\b|evo-trend-area|linearGradient/u);
  assert.match(dynamics, /preserveAspectRatio="none"/u);
  assert.ok((dynamics.match(/vector-effect="non-scaling-stroke"/gu)?.length ?? 0) >= 3, "lines keep their width at any chart width");
  // Выбранный период — общий «выбрано», а не свой красный.
  assert.match(dynamics, /aria-current="page" class="v3-choice [^"]*"[^>]*>Неделя<\/a>/u);
  // Записи отчёта — выше раздела; без выбранного периода раздел свёрнут.
  const collapsed = surfaceHtml("report-collapsed");
  assert.ok(collapsed.indexOf('aria-label="Записи продаж"') < collapsed.indexOf('<details id="sales-dynamics"'));
  assert.match(collapsed, /<details id="sales-dynamics" class=/u);
  assert.match(html, /<details id="sales-dynamics" open="" class=/u);
});

// --- окно группы: «Показать ещё N» вместо стены из сотни строк ---------------------------

test("a long group shows the first TODAY_WINDOW rows; a group within the slack shows everything; expanding shows all", () => {
  assert.equal(todayVisibleCount(0, false), 0);
  assert.equal(todayVisibleCount(TODAY_WINDOW, false), TODAY_WINDOW);
  assert.equal(todayVisibleCount(TODAY_WINDOW + TODAY_WINDOW_SLACK, false), TODAY_WINDOW + TODAY_WINDOW_SLACK, "no «Показать ещё 1» for one or two rows");
  assert.equal(todayVisibleCount(TODAY_WINDOW + TODAY_WINDOW_SLACK + 1, false), TODAY_WINDOW);
  assert.equal(todayVisibleCount(38, false), TODAY_WINDOW);
  assert.equal(todayVisibleCount(38, true), 38);
});

/* ---------------------------------------------------------------- «Сегодня» по роли (06.11.2026) */

const withDocs = (row, submitted, oldest = "2026-09-20T05:00:00.000Z") => ({
  ...row, documents: { total: 8, submitted, correctionRequired: 0, rejected: 0, approved: 1, missing: 7 - submitted, oldestSubmittedAt: oldest },
});
const complete = (source, items) => ({ source, state: "complete", items });

test("documents on review: one row per own active student with the count and a link to the «Документы» tab", () => {
  const rows = [
    withDocs(caseRow(1, { band: "no_step", name: "Студент А" }), 3),
    withDocs(caseRow(2, { band: "no_step", name: "Студент Б" }), 1),
    withDocs(caseRow(3, { band: "no_step", name: "Студент В", curator: OTHER }), 4),
    withDocs(caseRow(4, { band: "no_step", name: "Студент Г", state: "closed" }), 2),
    withDocs(caseRow(5, { band: "no_step", name: "Студент Д" }), 0),
  ];
  const docs = todayStudentItems(rows, TODAY).filter((item) => item.key.startsWith("docs:"));
  assert.deepEqual(docs.map((item) => [item.who.name, item.reason, item.band]), [
    ["Студент А", "на проверке: 3 документа", "waiting"],
    ["Студент Б", "на проверке: 1 документ", "waiting"],
  ]);
  assert.equal(docs[0].openHref, `/profile?case=${uuid("dddddddd", 1)}&tab=documents`);
  assert.equal(docs[0].since, "2026-09-20T05:00:00.000Z");
  // Без права читать документы дела (documents: null) строки нет, числа не выдумываются.
  assert.equal(todayStudentItems([caseRow(6, { band: "no_step" })], TODAY).filter((item) => item.key.startsWith("docs:")).length, 0);
  // «Ждут вас» зависит от чтения «Моих»: неполное чтение гасит число.
  const queue = buildTodayQueue([{ source: "students", state: "partial", items: todayStudentItems(rows, TODAY) }], NOW);
  assert.equal(queue.bands.find((band) => band.band === "waiting").count, null);
});

test("страница сотрудника — один его список: у куратора студенты, документы и задачи без перезвонов продаж, у продаж перезвоны на месте", () => {
  const callback = staffTask(1, { title: "Перезвонить клиенту", dueOn: "2026-08-01" });
  const plan = staffTask(2, { title: "Подготовить планёрку", dueOn: TODAY });
  const tasksOf = (cases) => complete("tasks", todayTaskItems({ staff: [callback, plan], cases, actorMembershipId: ME, now: NOW }));
  const page = (role, reads) => buildTodayBoard({ access: { role, team: { sales: false, admissions: false } }, reads, team: [], stages: new Map() }, NOW).board;
  const titles = (board) => board.own.rows.map((item) => item.title);

  const curator = page({ sales: false, admissions: true }, [
    tasksOf([caseTask(1, { dueOn: TODAY })]),
    complete("students", todayStudentItems([withDocs(caseRow(1, { band: "no_step" }), 2)], TODAY)),
    complete("handoffs", []),
    complete("chats", []),
  ]);
  assert.deepEqual([curator.departments, curator.home], [[], "admissions"]);
  assert.deepEqual(titles(curator).sort(), ["Задать следующий шаг", "По студенту 1", "Подготовить планёрку", "Проверить документы"], "перезвон продаж куратору не показывается");
  assert.ok(!curator.bands.includes("calls"), "и группы «Звонки» у него нет");

  // Продажи: перезвон остаётся и стоит в «Звонках»; ничьих заявок нет — нет и группы «Ждут».
  const sales = page({ sales: true, admissions: false }, [tasksOf([]), complete("leads", []), complete("requests", [])]);
  assert.deepEqual([sales.departments, sales.home], [[], "sales"]);
  assert.deepEqual(sales.own.rows.map((item) => [item.title, item.band]), [["Подготовить планёрку", "today"], ["Перезвонить клиенту", "calls"]]);
  assert.deepEqual(sales.bands, TODAY_BANDS.filter((band) => band !== "waiting"));

  // Ни лидов, ни студентов: только рабочие задачи.
  assert.equal(page({ sales: false, admissions: false }, [tasksOf([])]).home, "work");
});

test("section of an item follows its kind: callbacks are sales, case tasks are admissions, other work tasks are work", () => {
  const [staffCallback, staffWork] = todayTaskItems({
    staff: [staffTask(1, { title: "Перезвонить клиенту: недозвон", dueOn: TODAY }), staffTask(2, { title: "Другое", dueOn: TODAY })], cases: [], actorMembershipId: ME, now: NOW,
  });
  const [caseItem] = todayTaskItems({ staff: [], cases: [caseTask(1, { dueOn: TODAY })], actorMembershipId: ME, now: NOW });
  assert.deepEqual([staffCallback, staffWork, caseItem].map(todaySectionOf), ["sales", "work", "admissions"]);
});

/* ---------------------------------------------------------------- «Сегодня» по людям (27.12.2026) */

// Выдуманная команда: у каждого своя смесь работы, у руководителей и администратора — тоже.
const person = (n, displayName, permissionKeys, fields) => actor({ membershipId: uuid("aaaaaaaa", n), displayName, permissionKeys, ...fields });
const MARAT = person(11, "Марат Примеров", SALES);
const ALIA = person(12, "Алия Учебная", SALES_MANAGER);
const NURAI = person(13, "Нурай Образцова", ADMISSIONS);
const KAMILA = person(14, "Камила Условная", ADMISSIONS);
const TIMUR = person(15, "Тимур Макетов", SALES_AND_ADMISSIONS);
const LEILA = person(16, "Лейла Тестовая", ["staff.task.read"]); // только рабочие задачи
const SALES_HEAD = person(17, "Айдар Условный", SALES_HEAD_KEYS);
const OZO_HEAD = person(18, "Мадина Условная", ADMISSIONS_MANAGER);
const ADMIN = person(19, "Администратор Синтетический", [], { systemRole: "admin" });
const EMPLOYEES = [MARAT, ALIA, NURAI, KAMILA, TIMUR, LEILA];
const EVERYONE = [...EMPLOYEES, SALES_HEAD, OZO_HEAD, ADMIN];

const CALLBACK = "Перезвонить клиенту";
const work = (n, who, title, due) => staffTask(n, { assignee: who.membershipId, assigneeName: who.displayName, title, ...due });
const study = (n, who, studentNumber, fields) => caseTask(n, { assignee: who.membershipId, assigneeName: who.displayName, case: studentNumber, ...fields });
const student = (n, who, fields) => caseRow(n, { curator: who?.membershipId ?? null, curatorName: who?.displayName, band: "no_step", ...fields });
const client = (n, who, fields) => lead(n, { owner: who?.membershipId ?? null, ownerName: who?.displayName, ...fields });
const NOTHING = { people: [], staff: [], cases: [], students: [], leads: [], threads: [] };
const OFFICE = {
  people: EVERYONE,
  staff: [
    work(1, MARAT, CALLBACK, { dueAt: "2026-09-26T09:00:00.000Z" }),
    work(2, MARAT, `${CALLBACK}: недозвон`, { dueOn: "2026-09-24" }),
    work(3, MARAT, CALLBACK, { dueOn: "2026-09-29" }),
    work(4, MARAT, "Сверить список", { dueOn: "2026-09-25" }),
    work(5, ALIA, CALLBACK, { dueOn: TODAY }),
    work(6, NURAI, "Собрать отзывы", { dueOn: TODAY }),
    work(7, TIMUR, CALLBACK, { dueOn: "2026-09-25" }),
    work(8, TIMUR, "Обновить шаблон", { dueOn: "2026-10-01" }),
    work(9, LEILA, "Заказать бумагу", { dueOn: "2026-09-20" }),
    work(10, LEILA, "Разобрать архив", {}), // без срока
    work(11, SALES_HEAD, "Подвести итоги", { dueOn: TODAY }),
    work(12, ADMIN, "Подписать счёт", { dueOn: TODAY }),
  ],
  cases: [
    study(1, NURAI, 1, { dueOn: TODAY }),
    study(2, NURAI, 2, { dueAt: "2026-09-26T03:00:00.000Z" }),
    study(3, KAMILA, 1, { dueOn: "2026-09-30" }), // помогает с чужим студентом
    study(4, KAMILA, 9, { dueOn: "2026-09-21", caseState: "closed" }),
    study(5, TIMUR, 5, { dueOn: "2026-09-22" }),
    study(6, OZO_HEAD, 3, { dueOn: TODAY }),
  ],
  students: [
    withDocs(student(1, NURAI), 2),
    student(2, NURAI, { step: "Подать на визу", due: TODAY, band: "today", stage: "visa" }),
    student(3, KAMILA, { flags: ["awaiting_ack"] }),
    student(4, KAMILA, { step: "Собрать справки", due: "2026-09-20", band: "overdue", flags: ["overdue"] }),
    student(5, TIMUR, { flags: ["awaiting_ack"] }),
    student(6, OZO_HEAD),
    student(7, ADMIN),
    student(8, null, { state: "pending", flags: ["needs_curator"] }),
  ],
  leads: [
    client(1, MARAT, { action: "Отправить договор", due: "overdue", dueDate: "2026-09-24" }),
    client(2, MARAT, { age: 12 }),
    client(3, MARAT, { stage: "handed_off" }),
    client(4, ALIA, { action: "Встреча", due: "today", dueDate: TODAY }),
    client(5, ALIA, { action: "Напомнить", due: "later", dueDate: "2026-10-02" }),
    client(6, TIMUR, { age: 3 }),
    client(7, SALES_HEAD, { age: 5 }),
    client(8, ADMIN, { action: "Позвонить партнёру", due: "today", dueDate: TODAY }),
    client(9, null, { stage: "new", age: 4 }),
    client(10, null, { stage: "new", age: 1, source: "phone_call" }),
    client(11, null, { stage: "qualified", source: "whatsapp" }),
  ],
  threads: [thread(1), thread(4, { at: "2026-09-22T08:30:00.000Z" }), thread(5), thread(6), thread(7)],
};

/**
 * База в памяти. Каждому отдаёт то же, что настоящая: «мои», ничьи или все строки — что страница попросила, — и помечает свои дела.
 * Задачи по студентам и переписки приходят шире своего: их раскладывает уже страница. `leak` — отдаёт всё подряд, что ни спроси.
 */
function officeReaders({ membershipId: me }, { office = OFFICE, leak = false } = {}) {
  const inView = {
    mine: (row) => row.state === "active" && row.currentCuratorMembershipId === me,
    active: (row) => row.state === "active",
    needs_curator: (row) => row.attentionFlags.includes("needs_curator"),
    needs_action: (row) => row.attentionFlags.length > 0 || row.dueBand === "no_step",
  };
  const ownedBy = { mine: (owner) => owner === me, unassigned: (owner) => owner === null, all: () => true };
  return {
    async listStaffTaskPages(_actor, { view }) { return { rows: office.staff.filter((task) => leak || view === "all" || task.assigneeMembershipId === me), complete: true }; },
    async listCaseTasks() { return { rows: office.cases, nextCursor: null }; },
    async readStudentCaseQueue(_actor, { view }) {
      const rows = office.students.filter((row) => leak || inView[view](row)).map((row) => ({ ...row, isMine: row.currentCuratorMembershipId === me }));
      return { view, sort: "due", today: TODAY, rows, nextCursor: null };
    },
    async readLeads(_actor, assignment) {
      return { leads: office.leads.filter(({ workflow }) => leak || ownedBy[assignment](workflow.currentOwnerMembershipId)), truncated: false };
    },
    async readChats() { return { rows: office.threads, truncated: false }; },
    async readWaitingChats() { return { rows: office.waiting ?? [], truncated: false }; },
    /** Кому назначают лиды и кому — студентов: с этими правами. Администратору можно всё, поэтому сервер называет и его. */
    async readTeammates(_actor, team) {
      const who = (asked, key) => new Set(office.people.filter(({ systemRole, permissionKeys }) => asked && (systemRole === "admin" || permissionKeys.includes(key))).map(({ membershipId }) => membershipId));
      const everyone = office.people.map(({ membershipId, displayName, systemRole }) => ({ membershipId, displayName, role: systemRole === "admin" ? "admin" : null }));
      return todayTeammates(everyone, who(team.sales, "lead.sales.workflow.manage"), who(team.admissions, "task.manage"));
    },
  };
}
/** Страница `/main` этого человека: чтения и разбор настоящие. */
async function pageOf(who, { broken = {}, ...options } = {}) {
  const result = await readTodayQueue(who, { now: NOW, readers: { ...officeReaders(who, options), ...broken } });
  return { stages: result.stages, ...buildTodayBoard(result, NOW) };
}
const listsOf = (board) => board.departments.flatMap((department) => department.lists);
const listsAbout = (board, who) => listsOf(board).filter((list) => list.key.endsWith(who.membershipId));
const tally = (rows) => Object.fromEntries(TODAY_BANDS.map((band) => [band, rows.filter((item) => item.band === band).length]));
const staffKey = (n) => `staff:${uuid("bbbbbbbb", n)}`;
const studyKey = (n) => `case:${uuid("cccccccc", n)}`;
const leadKey = (n) => `lead:${uuid("ffffffff", n)}`;
const studentKey = (n, kind = "student") => `${kind}:${uuid("dddddddd", n)}`;

test("список сотрудника у руководителя и администратора — тот же, что на его собственной странице: строки, группы, порядок и числа", async () => {
  // Нарочно отличаются право назначать, этап (его знает тот, кто прочитал дело) и место, где открывается запись: дело у куратора — в «Моих»,
  // у руководителя — среди дел этого куратора; заявка у администратора — в «Заявках», у продажника — в карточке лида. Открывают они одно и то же.
  const opened = (href) => {
    const { pathname, searchParams } = new URL(href, "https://crm.example.invalid");
    return searchParams.get("open") ?? (pathname === "/profile" && searchParams.has("id") ? `lead:${searchParams.get("id")}` : href);
  };
  const same = (item) => ({ ...item, stage: null, assignHref: null, openHref: opened(item.openHref) });
  const covered = new Set();
  for (const { viewer, sections, people } of [
    { viewer: ADMIN, sections: ["sales", "admissions", "work"], people: [...EMPLOYEES, SALES_HEAD, OZO_HEAD] },
    { viewer: SALES_HEAD, sections: ["sales", "work"], people: [MARAT, ALIA, TIMUR, ADMIN] },
    { viewer: OZO_HEAD, sections: ["admissions", "work"], people: [NURAI, KAMILA, TIMUR, ADMIN] },
  ]) {
    const { board } = await pageOf(viewer);
    for (const who of people) {
      const about = `${who.displayName} у «${viewer.displayName}»`;
      const { own } = (await pageOf(who)).board;
      assert.deepEqual(own.counts, tally(own.rows), `${who.displayName}: число — это строки`);
      // Заявки без ответственного стоят в списке каждого продажника, а у руководителя — отдельно; остальное — работа самого человека.
      const expected = own.rows.filter((item) => item.source !== "requests" && sections.includes(todaySectionOf(item)));
      const lists = listsAbout(board, who);
      const rows = lists.flatMap((list) => list.rows);
      // Кто ведёт и лидов, и студентов, стоит в нескольких списках: вместе они — его страница.
      if (lists.length > 1) rows.sort((left, right) => compareTodayItems(left, right, TODAY));
      assert.ok(expected.length > 0, about);
      assert.deepEqual(rows.map(same), expected.map(same), about);
      assert.deepEqual(rows.map((item, index) => expected[index].stage && item.stage), expected.map((item) => item.stage), `${about}: этап, который видит сам сотрудник`);
      assert.deepEqual(todayCounts(lists), tally(expected), about);
      for (const item of expected) covered.add(item.task ? `${item.task.kind} ${todaySectionOf(item)}` : item.source);
    }
  }
  assert.deepEqual([...covered].sort(), ["case admissions", "chats", "handoffs", "leads", "staff sales", "staff work", "students"], "в сравнении есть каждый вид работы");

  // Ничьи заявки — те же, что видит у себя любой продажник.
  const requests = (await pageOf(MARAT)).board.own.rows.filter((item) => item.source === "requests");
  assert.deepEqual(requests.map((item) => item.key).sort(), [9, 10, 11].map(leadKey).sort());
  for (const viewer of [ADMIN, SALES_HEAD]) {
    const nobody = listsOf((await pageOf(viewer)).board).find((list) => list.key === "sales-none");
    assert.deepEqual(nobody.rows.map(same), requests.map(same), viewer.displayName);
    assert.deepEqual(nobody.counts, tally(requests), viewer.displayName);
  }
});

test("кто кого видит: сотрудник — только себя, руководитель — свой отдел, администратор — оба и рабочие задачи", async () => {
  // Люди — по алфавиту, ничьё — последним; кто ведёт и лидов, и студентов, стоит в обоих отделах.
  const nobody = "ничьё";
  for (const [viewer, expected] of [
    [ADMIN, [
      ["sales", "Айдар Условный", "Алия Учебная", "Марат Примеров", "Тимур Макетов", nobody],
      ["admissions", "Камила Условная", "Мадина Условная", "Нурай Образцова", "Тимур Макетов", nobody],
      ["work", "Лейла Тестовая", "Тимур Макетов"],
    ]],
    [SALES_HEAD, [["sales", "Администратор Синтетический", "Алия Учебная", "Марат Примеров", "Тимур Макетов", nobody]]],
    [OZO_HEAD, [["admissions", "Администратор Синтетический", "Камила Условная", "Нурай Образцова", "Тимур Макетов", nobody]]],
  ]) {
    const { board } = await pageOf(viewer);
    assert.deepEqual(board.departments.map(({ section, lists }) => [section, ...lists.map((list) => list.unassigned ? nobody : list.name)]), expected, viewer.displayName);
    // Себя среди своих людей нет: своя работа — в своём списке.
    assert.deepEqual(listsAbout(board, viewer), [], viewer.displayName);
    assert.ok(board.own.rows.length > 0, viewer.displayName);
  }

  // Сотруднику отделы не показываются, даже если сервер отдаст лишнее; лишнее не попадает и в его список.
  for (const who of EMPLOYEES) {
    const usual = (await pageOf(who)).board;
    const leaked = (await pageOf(who, { leak: true })).board;
    assert.deepEqual([usual.departments, leaked.departments], [[], []], who.displayName);
    assert.deepEqual(leaked.own.rows.map((item) => item.key), usual.own.rows.map((item) => item.key), who.displayName);
  }
  // Просмотр роли показывает страницу сотрудника, а не его людей.
  for (const presentationRole of ["sales", "admissions"]) {
    assert.deepEqual((await pageOf({ ...ADMIN, presentationRole }, { leak: true })).board.departments, [], presentationRole);
  }
});

test("сотрудник отдела стоит в нём и без дел; администратор — нет", async () => {
  const office = { ...NOTHING, people: [...EVERYONE, person(20, "Администратор Второй", [], { systemRole: "admin" })] };
  for (const [viewer, expected] of [
    [ADMIN, [["sales", "Айдар Условный", "Алия Учебная", "Марат Примеров", "Тимур Макетов"], ["admissions", "Камила Условная", "Мадина Условная", "Нурай Образцова", "Тимур Макетов"]]],
    [SALES_HEAD, [["sales", "Алия Учебная", "Марат Примеров", "Тимур Макетов"]]],
    [OZO_HEAD, [["admissions", "Камила Условная", "Нурай Образцова", "Тимур Макетов"]]],
    [MARAT, []],
  ]) {
    const { board } = await pageOf(viewer, { office });
    assert.deepEqual(board.departments.map(({ section, lists }) => [section, ...lists.map((list) => list.name)]), expected, viewer.displayName);
    for (const list of listsOf(board)) assert.deepEqual([list.rows, list.counts], [[], tally([])], list.name);
  }

  // Чем человек занят, решает его отдел, а не доставшаяся задача: звонков продаж нет ни на странице куратора, ни у администратора.
  const strayed = { ...NOTHING, people: [NURAI], staff: [work(1, NURAI, CALLBACK, { dueOn: TODAY })] };
  assert.deepEqual((await pageOf(NURAI, { office: strayed })).board.own.rows, []);
  assert.deepEqual(listsOf((await pageOf(ADMIN, { office: strayed })).board).map((list) => [list.name, list.rows]), [["Нурай Образцова", []]]);
});

test("список сотрудников не прочитался — страница цела: кто ведёт лидов или студентов, виден и без срочного, остальные — когда есть что показать", async () => {
  const later = { due: "2026-12-01", band: "later" };
  const office = {
    ...NOTHING,
    people: EVERYONE,
    staff: [
      work(1, LEILA, "Разобрать архив", {}), work(2, KAMILA, "Собрать отзывы", { dueOn: TODAY }),
      work(3, ALIA, CALLBACK, { dueOn: TODAY }), work(4, ALIA, "Сверить список", { dueOn: TODAY }), work(5, TIMUR, "Обновить шаблон", { dueOn: TODAY }),
    ],
    cases: [study(1, TIMUR, 1, { dueOn: TODAY }), study(2, KAMILA, 1, { dueOn: TODAY, status: "done" })],
    students: [student(1, NURAI, { step: "Ждать ответа вуза", ...later })],
    leads: [
      client(1, MARAT, { action: "Позвонить", due: "later", dueDate: "2026-12-01" }),
      client(2, SALES_HEAD, { stage: "handed_off" }), // передан — работа продаж закончена
      client(3, { membershipId: uuid("aaaaaaaa", 40) }), // имени в чтении нет, а лид есть
    ],
  };
  const { board, queue } = await pageOf(ADMIN, { office, broken: { async readTeammates() { throw new Error("offline"); } } });
  assert.deepEqual(queue.notices, []);
  // Лидов у Алии нет, но перезвонить должна она; своих студентов у Тимура нет, но задача по чужому — его. Камила свою уже завершила.
  assert.deepEqual(board.departments.map(({ section, lists }) => [section, ...lists.map((list) => list.name)]), [
    ["sales", "Алия Учебная", "Без имени", "Марат Примеров"], ["admissions", "Нурай Образцова", "Тимур Макетов"], ["work", "Камила Условная"],
  ]);
  // Обычная рабочая задача стоит там же, где остальная работа человека, а не отдельно.
  for (const [who, rows] of [[MARAT, 0], [NURAI, 0], [ALIA, 2], [TIMUR, 2]]) assert.deepEqual(listsAbout(board, who).map((list) => list.rows.length), [rows], who.displayName);
});

test("«Назначить» — только у ничьих строк и только у того, кто назначает", async () => {
  const assignable = async (who) => Object.fromEntries(todayLines((await pageOf(who)).board, TODAY)
    .filter((line) => line.item.assignHref).map((line) => [line.key, line.item.assignHref]));
  const requests = Object.fromEntries([9, 10, 11].map((n) => [leadKey(n), `/profile?id=${uuid("ffffffff", n)}`]));
  const uncurated = { [studentKey(8)]: `/profile?view=needs_curator&open=${uuid("dddddddd", 8)}` };
  for (const [who, expected] of [
    [ADMIN, { ...requests, ...uncurated }], [ALIA, requests], [OZO_HEAD, uncurated], [SALES_HEAD, {}], [MARAT, {}], [NURAI, {}],
  ]) assert.deepEqual(await assignable(who), expected, who.displayName);
});

test("источник не прочитан — без числа только группы, которые от него зависят: у человека, в его отделе и на его странице", async () => {
  const offline = async () => { throw new Error("offline"); };
  /** Последняя страница этих видов так и не пришла. */
  const cutStudents = (...views) => (who) => ({
    async readStudentCaseQueue(_actor, request) {
      const page = await officeReaders(who).readStudentCaseQueue(who, request);
      return views.includes(request.view) ? { ...page, rows: request.cursor ? [] : page.rows, nextCursor: "дальше" } : page;
    },
  });
  const byTasks = ["overdue", "today", "calls", "upcoming"];
  const byStudents = ["waiting", "no_step"];
  // Шаг лида не бывает «просроченным», поэтому доска не гасит это число.
  const byBoard = TODAY_BANDS.filter((band) => band !== "overdue");
  const whole = (await pageOf(ADMIN)).board;
  for (const [what, section, who, broken, blind, notices] of [
    ["задачи не загрузились", "sales", MARAT, () => ({ listStaffTaskPages: offline }), byTasks, ["tasks"]],
    ["задачи прочитаны не все", "sales", MARAT, () => ({ listStaffTaskPages: async () => ({ rows: OFFICE.staff, complete: false }) }), byTasks, ["tasks"]],
    ["доска не загрузилась", "sales", MARAT, () => ({ readLeads: offline }), byBoard, ["leads", "requests"]],
    ["доска прочитана не вся", "sales", MARAT, () => ({ readLeads: async () => ({ leads: OFFICE.leads, truncated: true }) }), byBoard, ["leads", "requests"]],
    ["студенты прочитаны не все", "admissions", NURAI, cutStudents("active", "mine"), byStudents, ["students", "handoffs"]],
    ["дела без куратора прочитаны не все", "admissions", NURAI, cutStudents("needs_curator", "needs_action"), byStudents, ["handoffs"]],
    ["переписки не загрузились", "admissions", NURAI, () => ({ readChats: offline }), ["waiting"], ["chats"]],
  ]) {
    const { board, queue } = await pageOf(ADMIN, { broken: broken(ADMIN) });
    const listsIn = (page, key) => page.departments.find((department) => department.section === key).lists;
    const listsOfWho = (page) => listsIn(page, section).filter((list) => list.key.endsWith(who.membershipId));
    assert.deepEqual(queue.notices.map((notice) => notice.source), notices, what);
    for (const [where, counts, full] of [
      ["у человека", todayCounts(listsOfWho(board)), todayCounts(listsOfWho(whole))],
      ["в сумме отдела", todayCounts(listsIn(board, section)), todayCounts(listsIn(whole, section))],
      ["на его странице", (await pageOf(who, { broken: broken(who) })).board.own.counts, (await pageOf(who)).board.own.counts],
    ]) {
      // Остальные числа — те же, что при полном чтении.
      assert.deepEqual(counts, Object.fromEntries(TODAY_BANDS.map((band) => [band, blind.includes(band) ? null : full[band]])), `${what}: ${where}`);
    }
    // Ничьими бывают только заявки и дела: сбой задач и переписок их чисел не скрывает.
    const nobody = (page) => listsIn(page, section).at(-1).counts;
    if (["tasks", "chats"].includes(notices[0])) assert.deepEqual(nobody(board), nobody(whole), `${what}: ничьё`);
    // Задачи есть у обоих отделов, остальные источники — только у своего: сосед чисел не теряет.
    const other = section === "sales" ? "admissions" : "sales";
    if (blind !== byTasks) assert.deepEqual(todayCounts(listsIn(board, other)), todayCounts(listsIn(whole, other)), `${what}: другой отдел`);
  }
  // Непрочитанные задачи — ещё не звонки: кому звонить не положено, у того нет и группы «Звонки» без числа.
  for (const [who, shown] of [[NURAI, false], [OZO_HEAD, false], [MARAT, true], [SALES_HEAD, true], [ADMIN, true]]) {
    const { board } = await pageOf(who, { broken: { listStaffTaskPages: offline } });
    assert.deepEqual([board.bands.includes("calls"), board.bands.includes("overdue")], [shown, true], who.displayName);
  }
});

test("число точное и у длинной группы: руководителю отдаются её первые строки, а на странице сотрудника — все", async () => {
  const day = (index) => new Date(Date.UTC(2026, 7, 1 + index)).toISOString().slice(0, 10);
  const many = (count, from, who, fields) => Array.from({ length: count }, (_, index) => client(from + index, who, fields(index)));
  const office = {
    ...NOTHING,
    leads: [
      ...many(45, 1, MARAT, (index) => ({ action: "Позвонить", due: "overdue", dueDate: day(index) })),
      ...many(35, 51, MARAT, (index) => ({ age: index })),
      ...many(40, 101, null, (index) => ({ stage: "new", age: index })),
    ],
  };
  const { own } = (await pageOf(MARAT, { office })).board;
  assert.deepEqual(own.counts, { ...tally([]), today: 45, no_step: 35, waiting: 40 });
  assert.equal(own.rows.length, 120);

  const { board } = await pageOf(SALES_HEAD, { office });
  const [list, nobody] = listsOf(board);
  for (const [shown, rows] of [
    [list, own.rows.filter((item) => item.source !== "requests")],
    [nobody, own.rows.filter((item) => item.source === "requests")],
  ]) {
    assert.deepEqual(shown.counts, tally(rows), shown.name);
    const first = TODAY_BANDS.flatMap((band) => rows.filter((item) => item.band === band).slice(0, TODAY_TEAM_ROWS));
    assert.deepEqual(shown.rows.map((item) => item.key), first.map((item) => item.key), shown.name);
    assert.ok(first.length < rows.length, "отдано не всё");
  }
  assert.equal(nobody.unassigned, "/pipeline?assignment=unassigned", "остальные ничьи заявки — на доске");
});

test("чей список открыт: отдел, человек или своё, сначала — первый отдел; чего на странице нет, открывает свой отдел; ссылка на список его и открывает", async () => {
  const { board } = await pageOf(ADMIN);
  const [sales, admissions] = board.departments;
  const whole = (department) => ({ who: department.section, department, lists: department.lists });
  const [marat] = listsAbout(board, MARAT);
  for (const [asked, expected] of [
    [null, whole(sales)],
    ["all", whole(sales)], // старая ссылка: вкладки «Все» больше нет
    [`sales-${uuid("aaaaaaaa", 99)}`, whole(sales)], // у этого человека на сегодня ничего нет
    [`admissions-${uuid("aaaaaaaa", 99)}`, whole(admissions)], // и открыт остаётся его отдел, а не первый
    ["sales", whole(sales)],
    ["admissions", whole(admissions)],
    [marat.key, { who: marat.key, department: sales, lists: [marat] }],
    ["admissions-none", { who: "admissions-none", department: admissions, lists: [admissions.lists.at(-1)] }],
    ["own", { who: "own", department: null, lists: [board.own] }],
  ]) assert.deepEqual(todaySelection(board, asked), expected, String(asked));

  // Отдел один — он и есть «всё»; у сотрудника выбирать не из чего.
  const head = (await pageOf(SALES_HEAD)).board;
  assert.deepEqual(todaySelection(head, "sales"), { who: "all", department: null, lists: [...listsOf(head), head.own] });
  const own = (await pageOf(MARAT)).board;
  for (const asked of [null, "own", "sales", marat.key]) assert.deepEqual(todaySelection(own, asked), { who: "all", department: null, lists: [own.own] }, String(asked));

  // Своих строк у администратора нет — нет и «Моего списка».
  const idle = (await pageOf(ADMIN, { office: { ...NOTHING, leads: [client(1, MARAT)] } })).board;
  assert.equal(todaySelection(idle, "own").who, "all");
  const both = (await pageOf(ADMIN, { office: { ...NOTHING, leads: [client(1, MARAT)], students: [student(1, NURAI)] } })).board;
  assert.equal(todaySelection(both, "own").who, "sales");

  // Ссылку можно переслать: она открывает тот же список и ту же группу. Весь единственный отдел адрес не называет.
  assert.deepEqual([todayHref(null, null), todayHref("all", null)], ["/main", "/main"]);
  assert.deepEqual(todayAddress(""), { who: null, group: null });
  for (const [page, who, group] of [[head, "all", "calls"], [board, "sales", "overdue"], [board, marat.key, null], [board, "admissions-none", "waiting"], [board, "own", "no_step"]]) {
    const address = todayAddress(new URL(todayHref(who, group), "https://crm.example.invalid").hash);
    assert.deepEqual([todaySelection(page, address.who).who, address.group], [who, group]);
  }
});

test("вкладки: сотруднику не нужны, руководителю — его люди, администратору — отделы и люди открытого; у имени — число открытой группы", async () => {
  const rowsOf = (board, who = null, group = null) => todayTabRows(board, todaySelection(board, who), group);
  const keysOf = (row) => row.tabs.map((tab) => tab.key);
  const countsOf = (row) => row.tabs.map((tab) => tab.count);
  const total = (lists, group) => lists.flatMap((list) => list.rows).filter((item) => group === null || item.band === group).length;

  assert.deepEqual(rowsOf((await pageOf(MARAT)).board), []);

  const head = (await pageOf(SALES_HEAD)).board;
  const people = listsOf(head);
  for (const [who, group] of [[null, null], [null, "calls"], [people[1].key, "overdue"], ["own", null]]) {
    const rows = rowsOf(head, who, group);
    assert.deepEqual(rows.map((row) => [row.value, keysOf(row)]), [[who ?? "all", ["all", ...people.map((list) => list.key), "own"]]]);
    assert.deepEqual(countsOf(rows[0]), [total([...people, head.own], group), ...people.map((list) => total([list], group)), total([head.own], group)], `${who} ${group}`);
  }
  // Короткое имя — с полным в подсказке; что не сокращено, подсказки не просит.
  const labels = new Map(rowsOf(head)[0].tabs.map((tab) => [tab.label, tab.title]));
  assert.deepEqual([labels.get("Марат П."), labels.get("Без ответственного")], ["Марат Примеров", undefined]);
  // Двое с одним коротким именем стоят полными: иначе их не различить.
  const namesakes = [client(1, MARAT), client(2, person(31, "Марат Пробный", SALES)), client(3, ALIA)];
  const twins = rowsOf((await pageOf(SALES_HEAD, { office: { ...NOTHING, leads: namesakes } })).board)[0].tabs.slice(1);
  assert.deepEqual(twins.map((tab) => [tab.label, tab.title]), [["Алия У.", "Алия Учебная"], ["Марат Примеров", undefined], ["Марат Пробный", undefined]]);

  const { board } = await pageOf(ADMIN);
  const [sales] = board.departments;
  const departments = ["sales", "admissions", "work", "own"];
  // Открыт свой список — один ряд; открыт отдел (сначала — первый) или человек в нём — второй ряд с его людьми.
  assert.deepEqual(rowsOf(board, "own").map((row) => [row.value, keysOf(row)]), [["own", departments]]);
  for (const who of [null, "sales", sales.lists[1].key]) {
    const [first, second, ...rest] = rowsOf(board, who, "calls");
    assert.deepEqual([rest, first.value, keysOf(first), second.value, keysOf(second)], [[], "sales", departments, who ?? "sales", ["sales", ...sales.lists.map((list) => list.key)]]);
    assert.ok(countsOf(first).every((count) => count === null), "у отделов чисел нет");
    assert.deepEqual(countsOf(second), [total(sales.lists, "calls"), ...sales.lists.map((list) => total([list], "calls"))]);
  }
  // Общей вкладки нет, но без неё ни один список не потерян: каждый открывает какая-то из этих.
  assert.deepEqual(departments.flatMap((key) => todaySelection(board, key).lists), [...listsOf(board), board.own]);

  // Один человек в отделе — второй ряд повторил бы первый; своих строк нет — нет и «Моего списка».
  const small = (await pageOf(ADMIN, { office: { ...NOTHING, students: [student(1, NURAI)], leads: [client(1, MARAT), client(2, ALIA)] } })).board;
  assert.deepEqual(rowsOf(small, "admissions").map((row) => [row.value, keysOf(row)]), [["admissions", ["sales", "admissions"]]]);
  assert.equal(rowsOf(small, "sales").length, 2);
});

test("строки страницы: группы от срочной к ближайшей, у каждой строки — чья она, и ни одна не повторяется", async () => {
  const { board } = await pageOf(ADMIN);
  const lines = todayLines(board, TODAY);
  const rows = [...listsOf(board), board.own].flatMap((list) => list.rows);
  assert.equal(lines.length, rows.length);
  assert.equal(new Set(lines.map((line) => line.key)).size, lines.length, "ключ строки — один на всю страницу");
  assert.deepEqual(lines.map((line) => line.item), rows.toSorted((left, right) => compareTodayItems(left, right, TODAY)), "порядок не зависит от того, чья строка");

  const owners = (page) => Object.fromEntries(todayLines(page, TODAY).map((line) => [line.key, line.owner]));
  const pick = (page, keys) => keys.map((key) => owners(page)[key]);
  assert.deepEqual(pick(board, [leadKey(1), studentKey(1, "chat"), staffKey(9), leadKey(9), leadKey(10), studentKey(8), leadKey(8)]),
    ["Марат П.", "Нурай О.", "Лейла Т.", "Без ответственного", "Без ответственного", "Без куратора", "Вы"]);
  // На странице продажника ничьи заявки стоят рядом с его работой, но «его» не называются.
  assert.deepEqual(pick((await pageOf(MARAT)).board, [leadKey(1), leadKey(9)]), ["Вы", "Без ответственного"]);

  // Все страницы: ключи не повторяются ни у кого.
  for (const who of [...EMPLOYEES, SALES_HEAD, OZO_HEAD]) {
    const keys = todayLines((await pageOf(who)).board, TODAY).map((line) => line.key);
    assert.equal(new Set(keys).size, keys.length, who.displayName);
  }
});

test("клиентов перезвонов читают с того, что видно первым, потом по одному от каждого: длинный список не забирает все имена", async () => {
  const office = {
    ...NOTHING,
    staff: [
      ...Array.from({ length: 6 }, (_, index) => work(index + 1, LEILA, `Сверка ${index}`, { dueOn: "2026-09-20" })),
      ...Array.from({ length: 20 }, (_, index) => work(index + 11, MARAT, CALLBACK, { dueOn: "2026-09-25" })),
      work(41, ALIA, CALLBACK, { dueOn: "2026-09-21" }),
      work(42, TIMUR, CALLBACK, { dueOn: "2026-09-20" }),
    ],
  };
  const { board } = await pageOf(ADMIN, { office });
  const items = todayItemsByView(board, TODAY, 5);
  const lines = todayLines(board, TODAY).map((line) => line.item);
  assert.deepEqual(items.slice(0, 5), lines.slice(0, 5), "верх страницы");
  const calls = items.filter((item) => item.band === "calls");
  assert.deepEqual(calls.slice(0, 5), lines.filter((item) => item.band === "calls").slice(0, 5), "верх «Звонков»");
  assert.deepEqual(calls.slice(5, 7).map((item) => item.task.assigneeDisplayName), ["Алия Учебная", "Тимур Макетов"], "потом — первые строки остальных");
  assert.deepEqual([calls.length, new Set(items).size], [22, items.length], "каждый перезвон — один раз");
});

test("перезвон на будущий день тоже идёт на чтение клиента: в «Ближайших» строка не остаётся без имени", async () => {
  const office = {
    ...NOTHING,
    staff: [
      ...Array.from({ length: 6 }, (_, index) => work(index + 1, LEILA, `Сверка ${index}`, { dueOn: "2026-09-20" })),
      work(41, MARAT, CALLBACK, { dueOn: "2026-09-28" }),
    ],
  };
  const { board } = await pageOf(ADMIN, { office });
  // Видимых строк — 5, все заняты просроченным: будущий перезвон всё равно в списке на чтение.
  const later = todayItemsByView(board, TODAY, 5).filter((item) => item.band === "upcoming");
  assert.deepEqual(later.map((item) => item.task.assigneeDisplayName), [MARAT.displayName]);
});

test("первая колонка названа тем, о ком строки открытого списка", async () => {
  for (const [who, asked, subject] of [
    [ADMIN, null, "Клиент"], [ADMIN, "sales", "Клиент"], [ADMIN, "admissions", "Студент"], [ADMIN, "work", "Задача"],
    [SALES_HEAD, null, "Клиент"], [OZO_HEAD, null, "Студент"], [MARAT, null, "Клиент"], [NURAI, null, "Студент"], [LEILA, null, "Задача"],
  ]) {
    const { board } = await pageOf(who);
    assert.equal(todaySubject(board, todaySelection(board, asked)), subject, `${who.displayName}: ${asked}`);
  }
});

test("слова строки: кто, что сделать, на каком этапе и когда; имя открытой группы строка не повторяет", () => {
  const taskOf = (fields) => todayTaskItems({ staff: [staffTask(1, fields)], cases: [], actorMembershipId: ME, now: NOW })[0];
  const studyOf = (fields) => todayTaskItems({ staff: [], cases: [caseTask(1, fields)], actorMembershipId: ME, now: NOW })[0];
  const leadOf = (fields) => todayLeadItems([lead(1, fields)], TODAY)[0];
  const requestOf = (fields) => todayRequestItems([lead(1, { stage: "new", owner: null, ...fields })])[0];
  const [documents, noStep] = todayStudentItems([withDocs(caseRow(1, { band: "no_step" }), 3)], TODAY);
  const [chat] = todayChatItems([thread(1, { at: "2026-09-22T08:30:00.000Z" })]);
  const callback = taskOf({ title: CALLBACK, dueAt: "2026-09-26T09:00:00.000Z" });
  const caller = { leadId: uuid("ffffffff", 7), name: "Клиент Пробный", href: "", stage: salesStageTitle("qualified") };
  const [atLead, atCase] = [salesStageTitle("no_answer"), admissionsStageTitle("documents", "CN")];
  for (const [what, item, { lead: taskLead = null, group = null }, expected] of [
    // Шаг с прошедшим сроком — не «просрочен» и не красный: просто его дата (16.12).
    ["лид, срок прошёл", leadOf({ action: "Отправить договор", due: "overdue", dueDate: "2026-09-24" }), {}, ["Лид 1", "Отправить договор", atLead, "24.09", "upcoming"]],
    ["лид без шага", leadOf({ age: 12 }), {}, ["Лид 1", "Назначить шаг", atLead, "12 дн на этапе", "upcoming"]],
    ["лид, у действия нет срока", leadOf({ action: "Отправить договор", age: null }), {}, ["Лид 1", "Отправить договор · срока нет", atLead, "без шага", "upcoming"]],
    ["студент без шага", noStep, {}, ["Студент 1", "Назначить шаг", atCase, "без шага", "upcoming"]],
    ["документы на проверке", documents, {}, ["Студент 1", "Проверить: 3 документа", atCase, "ждёт 6 дн", "upcoming"]],
    ["переписка", chat, {}, ["Студент 1", "Ответить в переписке", null, "ждёт 4 дн", "upcoming"]],
    ["новая заявка", requestOf({ age: 1 }), {}, ["Лид 1", "Новая заявка · сайт", null, "ждёт 1 дн", "upcoming"]],
    ["сегодняшняя заявка", requestOf({ age: 0 }), {}, ["Лид 1", "Новая заявка · сайт", null, "пришло сегодня", "upcoming"]],
    ["ничей лид: сколько ждёт, неизвестно", requestOf({ stage: "qualified" }), {}, ["Лид 1", "Лид без ответственного · сайт", salesStageTitle("qualified"), "ждёт", "upcoming"]],
    ["перезвон, клиент неизвестен", callback, {}, [CALLBACK, null, null, "сегодня 15:00", "today"]],
    ["перезвон с клиентом", callback, { lead: caller }, ["Клиент Пробный", CALLBACK, caller.stage, "сегодня 15:00", "today"]],
    ["рабочая задача", taskOf({ title: "Заказать бумагу", dueOn: "2026-09-27" }), {}, ["Заказать бумагу", null, null, "завтра", "upcoming"]],
    ["задача по студенту, время прошло", studyOf({ dueAt: "2026-09-26T03:00:00.000Z" }), {}, ["Студент 1", "По студенту 1", null, "прошёл в 09:00", "overdue"]],
    ["дело студента закрыто", studyOf({ dueOn: TODAY, caseState: "closed" }), {}, ["Студент 1", "По студенту 1 · дело закрыто", null, "сегодня", "today"]],
    ["открыто «Сегодня»: только время", studyOf({ dueAt: "2026-09-26T09:00:00.000Z" }), { group: "today" }, ["Студент 1", "По студенту 1", null, "15:00", "upcoming"]],
    ["открыто «Сегодня»: на весь день", studyOf({ dueOn: TODAY }), { group: "today" }, ["Студент 1", "По студенту 1", null, null, null]],
    ["открыто «Без шага»: дни известны", leadOf({ age: 12 }), { group: "no_step" }, ["Лид 1", "Назначить шаг", atLead, "12 дн на этапе", "upcoming"]],
    ["открыто «Без шага»: дни неизвестны", noStep, { group: "no_step" }, ["Студент 1", "Назначить шаг", atCase, null, null]],
    ["открыто «Ждут»: сколько — известно", chat, { group: "waiting" }, ["Студент 1", "Ответить в переписке", null, "ждёт 4 дн", "upcoming"]],
    ["открыто «Ждут»: сколько — неизвестно", requestOf({ stage: "qualified" }), { group: "waiting" }, ["Лид 1", "Лид без ответственного · сайт", salesStageTitle("qualified"), null, null]],
  ]) {
    const { name, note, stage, word } = todayRowWords(item, NOW, { lead: taskLead, group });
    assert.deepEqual([name, note, stage, word?.text ?? null, word?.tone ?? null], expected, what);
    assert.equal(todayNote(item, taskLead), note, what);
  }
  // Пока не прошли сутки — часы и минуты, как в Inbox, а не «1 дн» оттого, что наступила полночь.
  const waited = (at) => todayRowWords(todayChatItems([thread(1, { at })])[0], NOW, { lead: null, group: null }).word.text;
  const ago = (minutes) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
  assert.deepEqual([0, 14, 59, 4 * 60, 23 * 60 + 59, 24 * 60, 50 * 60].map((minutes) => waited(ago(minutes))),
    ["ждёт 1 мин", "ждёт 14 мин", "ждёт 59 мин", "ждёт 4 ч", "ждёт 23 ч", "ждёт 1 дн", "ждёт 2 дн"]);
  // Точная дата — в подсказке и для машин; чего не знаем, того не пишем.
  const hint = (item) => { const { word } = todayRowWords(item, NOW, { lead: null, group: null }); return [word.title, word.dateTime]; };
  assert.deepEqual([callback, leadOf({ action: "Позвонить", due: "overdue", dueDate: "2026-09-24" }), chat, noStep].map(hint), [
    ["26.09 15:00", "2026-09-26T09:00:00.000Z"], ["24.09", "2026-09-24"], ["22.09", "2026-09-22T08:30:00.000Z"], [null, null],
  ]);
});

test("этап у задачи по студенту и у переписки — из прочитанного дела; чего не прочитали, того не выдумываем", async () => {
  const [documents, visa] = ["documents", "visa"].map((key) => admissionsStageTitle(key, "CN"));
  const stageOf = (board, key) => todayRowWords(todayLines(board, TODAY).find((line) => line.key === key).item, NOW, { lead: null, group: null }).stage;
  for (const [who, expected] of [
    [NURAI, { [studyKey(1)]: documents, [studyKey(2)]: visa, [studentKey(1, "chat")]: documents, [staffKey(6)]: null }],
    // Дело закрыто — среди дел в работе его нет.
    [KAMILA, { [studyKey(4)]: null, [studentKey(4, "chat")]: documents }],
    [ADMIN, { [studyKey(2)]: visa, [studentKey(1, "chat")]: documents, [studyKey(4)]: null, [staffKey(9)]: null }],
  ]) {
    const { board } = await pageOf(who);
    for (const [key, stage] of Object.entries(expected)) assert.equal(stageOf(board, key), stage, `${who.displayName}: ${key}`);
  }

  // Студенты не загрузились: переписка остаётся у смотрящего, но этапа у неё нет.
  const blind = await pageOf(NURAI, { broken: { async readStudentCaseQueue() { throw new Error("offline"); } } });
  assert.equal(stageOf(blind.board, studentKey(1, "chat")), null);

  // По этим же этапам страница подписывает клиентов перезвонов; у заявки, которую никому не дали, этапа ещё нет.
  const { stages } = await pageOf(MARAT);
  assert.deepEqual([2, 9, 11].map((n) => stages.get(uuid("ffffffff", n))), [salesStageTitle("no_answer"), undefined, salesStageTitle("qualified")]);
});

/* ---------------------------------------------------------------- чаты WhatsApp и Instagram без ответа (28.12.2026) */

const chatId = (n) => uuid("99999999", n);
const chatKey = (n) => `wa:${chatId(n)}`;
const waiting = (n, fields = {}) => ({
  conversationId: chatId(n), waitingSince: fields.since ?? "2026-09-20T05:00:00.000Z", section: fields.section ?? "sales",
  channel: fields.channel ?? "whatsapp", subject: fields.subject ?? `WhatsApp ••••${String(n).padStart(4, "0")}`, name: null,
  studentCaseId: fields.case ? uuid("dddddddd", fields.case) : null, leadId: fields.lead ? uuid("ffffffff", fields.lead) : null,
  ownerMembershipId: fields.owner?.membershipId ?? null, ownerName: fields.owner?.displayName ?? null,
});
const inboxRows = (list) => list.rows.filter((item) => item.source === "inbox");
const inboxKeys = (list) => inboxRows(list).map((item) => item.key);

test("чаты без ответа: лишние ключи не мешают, кривой ответ целиком не принимается", () => {
  const raw = {
    conversation_id: chatId(1), waiting_since: "2026-09-20T05:00:00+00:00", section: "sales", channel: "whatsapp", subject: "WhatsApp ••••0001",
    student_case_id: null, lead_id: uuid("ffffffff", 1), owner_membership_id: null, owner_display_name: null, extra: "новый ключ",
  };
  const parsed = parseWaitingChats({ truncated: false, chats: [raw], more: true });
  assert.deepEqual([parsed.truncated, parsed.rows.length, parsed.rows[0].leadId, parsed.rows[0].ownerMembershipId], [false, 1, uuid("ffffffff", 1), null]);
  for (const broken of [{ channel: "sms" }, { section: "portal" }, { waiting_since: "вчера" }, { conversation_id: "1" }, { lead_id: undefined }, { subject: null }]) {
    assert.equal(parseWaitingChats({ truncated: false, chats: [raw, { ...raw, ...broken }] }), null, JSON.stringify(broken));
  }
  assert.equal(parseWaitingChats({ chats: [] }), null);
  assert.equal(parseWaitingChats(null), null);
});

test("чат без ответа стоит у того, кто отвечает за клиента; ничей — у отдела; все сразу, свежие сверху", async () => {
  const office = {
    ...NOTHING,
    people: EVERYONE,
    waiting: [
      waiting(1, { owner: MARAT, lead: 1, since: "2026-08-01T05:00:00.000Z" }),
      waiting(2, { owner: MARAT, lead: 2, since: "2026-09-26T03:00:00.000Z" }),
      waiting(3, { lead: 3 }), // лид ещё никто не взял
      waiting(4), // ничей и без лида: старая переписка
      waiting(5, { section: "admissions", owner: NURAI, case: 1 }),
      waiting(6, { section: "admissions", case: 2 }), // студент без куратора
    ],
  };

  // Сотрудник видит свои и новые ничьи обращения; старую переписку без лида в свой список не получает.
  const marat = (await pageOf(MARAT, { office })).board.own;
  assert.deepEqual(inboxKeys(marat), [2, 3, 1].map(chatKey));
  assert.deepEqual(marat.counts, { ...tally([]), waiting: 3 });
  assert.deepEqual(inboxKeys((await pageOf(NURAI, { office })).board.own), [5, 6].map(chatKey).sort());

  // Руководителю и администратору — по людям, ничьи отдельно; ни один чат не потерян и не стоит дважды.
  const { board } = await pageOf(ADMIN, { office });
  const byList = Object.fromEntries(listsOf(board).map((list) => [list.key, inboxKeys(list)]).filter(([, keys]) => keys.length));
  assert.deepEqual(byList, {
    [`sales-${MARAT.membershipId}`]: [2, 1].map(chatKey),
    "sales-none": [3, 4].map(chatKey),
    [`admissions-${NURAI.membershipId}`]: [chatKey(5)],
    "admissions-none": [chatKey(6)],
  });
  assert.deepEqual(inboxKeys(board.own), []);
  const owners = Object.fromEntries(todayLines(board, TODAY).map((line) => [line.key, line.owner]));
  assert.deepEqual([3, 4, 6].map((n) => owners[chatKey(n)]), ["Без ответственного", "Без ответственного", "Без куратора"]);

  // «Назначить» — только у ничьего лида и только у того, кто назначает.
  const assignable = (page) => todayLines(page, TODAY).filter((line) => line.item.source === "inbox" && line.item.assignHref).map((line) => [line.key, line.item.assignHref]);
  assert.deepEqual(assignable(board), [[chatKey(3), `/profile?id=${uuid("ffffffff", 3)}`]]);
  assert.deepEqual(assignable((await pageOf(MARAT, { office })).board), []);
  const row = inboxRows(marat)[0];
  assert.equal(row.openHref, `/inbox?conversation=${chatId(2)}`);
});

test("чат клиента, уже стоящего заявкой, второй строкой не идёт; звонок заявкой остаётся", async () => {
  const office = {
    ...NOTHING,
    people: EVERYONE,
    leads: [client(9, null, { stage: "new", age: 4 }), client(10, null, { stage: "new", age: 1, source: "phone_call" })],
    waiting: [waiting(1, { lead: 9 }), waiting(2, { lead: 10 })],
  };
  const { own } = (await pageOf(MARAT, { office })).board;
  assert.deepEqual(own.rows.map((item) => item.key).sort(), [leadKey(9), leadKey(10), chatKey(2)].sort());
});

test("ничей клиент, написавший вчера вечером: заявка называет тот же срок, что «Сообщения», а не «1 дн»", async () => {
  const yesterday = "2026-09-25T17:00:00.000Z"; // 25.09 23:00 по Бишкеку, сейчас 26.09 10:00
  const office = {
    ...NOTHING,
    people: EVERYONE,
    leads: [client(9, null, { stage: "new", age: 1, source: "whatsapp" }), client(10, null, { stage: "new", age: 1, source: "phone_call" })],
    // Два чата одного клиента: он ждёт с самого раннего.
    waiting: [waiting(1, { lead: 9, since: "2026-09-26T02:00:00.000Z" }), waiting(2, { lead: 9, since: yesterday, channel: "instagram" }), waiting(3, { lead: 10, since: yesterday })],
  };
  const wordOf = (rows, key) => todayRowWords(rows.find((item) => item.key === key), NOW, { lead: null, group: null }).word.text;
  const own = (await pageOf(MARAT, { office })).board.own.rows;
  assert.equal(wordOf(own, leadKey(9)), "ждёт 11 ч");
  // Звонок — не сообщение: его строка ждёт по дням, а чат остаётся своей строкой.
  assert.equal(wordOf(own, leadKey(10)), "ждёт 1 дн");
  assert.equal(wordOf(own, chatKey(3)), "ждёт 11 ч");
  // У руководителя та же строка среди ничьих.
  const nobody = listsOf((await pageOf(SALES_HEAD, { office })).board).find((list) => list.key === "sales-none");
  assert.equal(wordOf(nobody.rows, leadKey(9)), "ждёт 11 ч");
  // Чаты не прочитались — остаются дни на этапе «Новый».
  const blind = await pageOf(MARAT, { office, broken: { async readWaitingChats() { throw new Error("synthetic"); } } });
  assert.equal(wordOf(blind.board.own.rows, leadKey(9)), "ждёт 1 дн");
});

test("у длинного списка чатов руководитель видит все, а не первые строки отдела", async () => {
  const many = (count, from, fields) => Array.from({ length: count }, (_, index) => waiting(from + index, fields(index)));
  const office = {
    ...NOTHING,
    people: EVERYONE,
    waiting: [...many(TODAY_TEAM_ROWS + 15, 1, (index) => ({ owner: MARAT, lead: index + 1 })), ...many(TODAY_TEAM_ROWS + 10, 101, () => ({}))],
  };
  const { board } = await pageOf(SALES_HEAD, { office });
  const [marat, nobody] = [`sales-${MARAT.membershipId}`, "sales-none"].map((key) => listsOf(board).find((list) => list.key === key));
  assert.deepEqual([marat.rows.length, nobody.rows.length], [TODAY_TEAM_ROWS + 15, TODAY_TEAM_ROWS + 10]);
  assert.deepEqual([marat.counts.waiting, nobody.counts.waiting], [TODAY_TEAM_ROWS + 15, TODAY_TEAM_ROWS + 10]);
});

test("чат называется именем из «Сообщений», а без него — темой", async () => {
  const read = withWaitingChatNames({ rows: [waiting(1, { owner: MARAT, lead: 1 }), waiting(2, { owner: MARAT, lead: 2 })], truncated: false },
    new Map([[chatId(1), "Клиент Выдуманный"]]));
  const { own } = (await pageOf(MARAT, { office: { ...NOTHING, waiting: read.rows } })).board;
  assert.deepEqual(Object.fromEntries(own.rows.map((item) => [item.key, item.title])), { [chatKey(1)]: "Клиент Выдуманный", [chatKey(2)]: "WhatsApp ••••0002" });
});

test("чаты прочитаны не все — число «Ждут» скрыто и сказано почему", async () => {
  const office = { ...NOTHING, waiting: [waiting(1, { owner: MARAT, lead: 1 })] };
  const { board, queue } = await pageOf(MARAT, { office, broken: { async readWaitingChats() { return { rows: office.waiting, truncated: true }; } } });
  assert.equal(board.own.counts.waiting, null);
  assert.deepEqual(queue.notices.map(({ source, kind }) => [source, kind]), [["inbox", "partial"]]);
});
