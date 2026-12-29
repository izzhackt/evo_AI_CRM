import assert from "node:assert/strict";
import test from "node:test";
import { readStaffTaskWorkspace } from "../src/lib/v3/staff-task-source.ts";

const CASE_ID = "65000000-0000-4000-8000-000000000001";
const MEMBER_ID = "65000000-0000-4000-8000-000000000002";
const actor = Object.freeze({
  authUserId: "65000000-0000-4000-8000-000000000003",
  profileId: "65000000-0000-4000-8000-000000000004",
  membershipId: MEMBER_ID,
  organizationId: "65000000-0000-4000-8000-000000000005",
  displayName: "Test staff", email: "staff@example.test",
  systemRole: "staff", presentationRole: null,
  platformAccessVersion: 1, assignments: [], permissionKeys: [],
});
// Стопки (28.12.2026): вкладка читает оба вида открытых задач целиком, «Сделано» — ещё и закрытые; по стопкам их раскладывает страница.
const options = Object.freeze({
  view: "mine", list: true, finished: false, today: "2026-09-24", window: 1, taskId: null, selectedCaseId: null,
});
const emptyPage = Object.freeze({ rows: [], nextCursor: null });
const emptyQueue = Object.freeze({ staff: [], cases: [], cutOff: [], finishedStaff: null, finishedComplete: true });
// Очередь по студентам на 24.09.2026 читается четырьмя частями: давние, последний месяц, с сегодняшнего дня, без срока.
const CASE_PARTS = Object.freeze([
  { pageSize: 100, cursor: null, dueTo: "2026-08-24" },
  { pageSize: 100, cursor: null, dueFrom: "2026-08-25", dueTo: "2026-09-23" },
  { pageSize: 100, cursor: null, dueFrom: "2026-09-24" },
  { pageSize: 100, cursor: { sortAt: "9999-12-30T00:00:00.000Z", caseTaskId: "00000000-0000-4000-8000-000000000000" } },
]);

// These readers replace repository I/O, not the production coordinator or its
// permission decisions. No Auth, SQL or browser authority is claimed here.
function recordingReaders(overrides = {}) {
  const calls = [];
  const results = {
    listStaffParticipants: [], listStaffTaskAssignees: [], listStaffTasks: emptyPage, listStaffTaskPages: { rows: [], complete: true },
    listPlatformAdmissionsTaskQueue: emptyPage, listPlatformStudentCases: emptyPage,
    getPlatformAdmissionsTaskWorkspace: { assignees: [] }, ...overrides,
  };
  const readers = Object.fromEntries(Object.entries(results).map(([name, result]) => [name, async (...args) => {
    calls.push({ name, args });
    if (result instanceof Error) throw result;
    return result;
  }]));
  return { calls, readers };
}

test("case-create-only workspace preserves exact selected-case composer without reading a queue", async () => {
  const creator = { ...actor, permissionKeys: ["case.read.full", "profile.read.full", "task.create"] };
  const recorded = recordingReaders({
    listPlatformStudentCases: { rows: [{ access: "full", studentCase: {
      studentCaseId: CASE_ID, studentDisplayName: "Test student", state: "active",
    } }], nextCursor: null },
    getPlatformAdmissionsTaskWorkspace: { assignees: [{ membershipId: MEMBER_ID, displayName: "Test assignee" }] },
  });
  const workspace = await readStaffTaskWorkspace(creator, { ...options, selectedCaseId: CASE_ID }, recorded);
  assert.deepEqual(recorded.calls, [
    { name: "listPlatformStudentCases", args: [creator, { studentCaseId: CASE_ID, state: "active", pageSize: 1 }] },
    { name: "getPlatformAdmissionsTaskWorkspace", args: [creator, CASE_ID] },
  ]);
  assert.equal(workspace.canReadCases, true);
  assert.equal(workspace.canReadCaseTasks, false);
  assert.equal(workspace.canReadStaffTasks, false);
  assert.deepEqual(workspace.queue, emptyQueue);
  assert.deepEqual(workspace.selectedCase, { id: CASE_ID, name: "Test student" });
  assert.deepEqual(workspace.caseAssignees, [{ membershipId: MEMBER_ID, displayName: "Test assignee" }]);
});

test("case-create-only workspace without a selection does not fetch cases or generic assignees", async () => {
  const recorded = recordingReaders();
  const workspace = await readStaffTaskWorkspace({ ...actor, permissionKeys: ["case.read.full", "task.create"] }, options, recorded);
  assert.deepEqual(recorded.calls, []);
  assert.equal(workspace.canReadCases, true);
  assert.equal(workspace.canReadCaseTasks, false);
  assert.equal(workspace.selectedCase, null);
  assert.deepEqual(workspace.caseAssignees, []);
});

test("task.manage alone lists case tasks without requiring case or profile read", async () => {
  const manager = { ...actor, permissionKeys: ["task.manage"] };
  const row = { caseTaskId: "65000000-0000-4000-8000-000000000006", title: "Test task" };
  const recorded = recordingReaders({ listPlatformAdmissionsTaskQueue: { rows: [row], nextCursor: null } });
  const workspace = await readStaffTaskWorkspace(manager, options, recorded);
  assert.deepEqual(recorded.calls, CASE_PARTS.map((part) => ({ name: "listPlatformAdmissionsTaskQueue", args: [manager, part] })));
  assert.equal(workspace.canReadCaseTasks, true);
  assert.equal(workspace.canReadCases, false);
  assert.deepEqual(workspace.queue, { ...emptyQueue, cases: [row] }, "задача, которую отдали две части, — одна строка");
});

test("a permitted empty case queue remains distinct from an unpermitted queue", async () => {
  const recorded = recordingReaders();
  const workspace = await readStaffTaskWorkspace({ ...actor, permissionKeys: ["task.manage"] }, options, recorded);
  assert.equal(workspace.canReadCaseTasks, true);
  assert.deepEqual(workspace.queue, emptyQueue);
  assert.equal(recorded.calls.length, CASE_PARTS.length);
});

test("staff-create-only workspace loads composer recipients but not the staff list", async () => {
  const creator = { ...actor, permissionKeys: ["staff.task.create"] };
  const recipients = [{ membershipId: MEMBER_ID, displayName: "Test assignee", role: null }];
  const recorded = recordingReaders({ listStaffTaskAssignees: recipients });
  const workspace = await readStaffTaskWorkspace(creator, options, recorded);
  assert.deepEqual(recorded.calls, [
    { name: "listStaffParticipants", args: [creator] },
    { name: "listStaffTaskAssignees", args: [creator, null] },
  ]);
  assert.equal(workspace.canReadStaffTasks, false);
  assert.deepEqual(workspace.queue, emptyQueue);
  assert.deepEqual(workspace.assignees, recipients);
});

test("staff.task.read lists staff tasks without loading mutation recipients", async () => {
  const reader = { ...actor, permissionKeys: ["staff.task.read"] };
  const recorded = recordingReaders();
  const workspace = await readStaffTaskWorkspace(reader, options, recorded);
  assert.equal(workspace.canReadStaffTasks, true);
  assert.deepEqual(recorded.calls.map(({ name }) => name), ["listStaffParticipants", "listStaffTaskPages"]);
  assert.deepEqual(recorded.calls[1].args, [reader, { view: "mine", status: "active", maxPages: 10 }], "до 500 открытых задач одним обращением");
});

test("reading a selected staff task does not require edit-only assignee lookup", async () => {
  const reader = { ...actor, permissionKeys: ["staff.task.read", "staff.task.create"] };
  const selected = { id: "65000000-0000-4000-8000-000000000006", title: "Test staff task" };
  const recorded = recordingReaders({ listStaffTasks: { rows: [selected], nextCursor: null } });
  const workspace = await readStaffTaskWorkspace(reader, { ...options, taskId: selected.id }, recorded);
  assert.equal(workspace.selectedTask, selected);
  assert.equal(recorded.calls.some(({ name }) => name === "listStaffTaskAssignees"), false);
  assert.deepEqual(recorded.calls.filter(({ name }) => name === "listStaffTasks").at(-1)?.args,
    [reader, { view: "all", status: "all", taskId: selected.id }]);
});

test("an allowed queue reader error propagates instead of becoming an empty queue", async () => {
  const error = new Error("Task queue unavailable");
  const recorded = recordingReaders({ listPlatformAdmissionsTaskQueue: error });
  await assert.rejects(readStaffTaskWorkspace({ ...actor, permissionKeys: ["case.read.full", "task.manage"] }, options, recorded), error);
});

test("an allowed staff list error also remains unavailable, not empty", async () => {
  const error = new Error("Staff task list unavailable");
  const recorded = recordingReaders({ listStaffTaskPages: error });
  await assert.rejects(readStaffTaskWorkspace({ ...actor, permissionKeys: ["staff.task.read"] }, options, recorded), error);
});

test("Admin actual and admissions preview retain case queue; Sales preview does not request it", async () => {
  for (const [presentationRole, permitted] of [[null, true], ["admissions", true], ["sales", false]]) {
    const recorded = recordingReaders();
    const workspace = await readStaffTaskWorkspace({ ...actor, systemRole: "admin", presentationRole }, options, recorded);
    assert.equal(workspace.canReadCaseTasks, permitted);
    assert.equal(recorded.calls.some(({ name }) => name === "listPlatformAdmissionsTaskQueue"), permitted);
  }
});

const caseQueuePage = (rows, nextCursor) => ({ rows, nextCursor, hasNext: nextCursor !== null });
const callsOf = (recorded, name) => recorded.calls.filter((call) => call.name === name);

/** Чтения с ответами по порядку: последний ответ повторяется. */
function sequenceReaders(overrides) {
  const calls = [];
  const readers = recordingReaders().readers;
  for (const [name, results] of Object.entries(overrides)) {
    let index = 0;
    readers[name] = async (...args) => { calls.push({ name, args }); return results[Math.min(index++, results.length - 1)]; };
  }
  return { calls, readers };
}

const STAFF_READER = { ...actor, permissionKeys: ["staff.task.read"] };
const BOTH_READER = { ...actor, permissionKeys: ["staff.task.read", "task.manage"] };
const staffRow = (n) => ({ id: `65000000-0000-4000-8000-${String(n).padStart(12, "0")}`, updatedAt: `2026-09-2${n}T04:00:00Z` });
const caseCursor = { sortAt: "2026-09-24T04:00:00Z", caseTaskId: "65000000-0000-4000-8000-000000000012" };

test("открытые рабочие задачи читаются одним обращением; «Показать больше задач» продолжает с последней строки, пока список не кончится", async () => {
  const single = sequenceReaders({ listStaffTaskPages: [{ rows: [staffRow(1)], complete: true }], listStaffTasks: [emptyPage] });
  assert.deepEqual((await readStaffTaskWorkspace(STAFF_READER, options, single)).queue, { ...emptyQueue, staff: [staffRow(1)] });
  assert.equal(callsOf(single, "listStaffTasks").length, 0, "дочитывать нечего");

  const cut = sequenceReaders({ listStaffTaskPages: [{ rows: [staffRow(1), staffRow(2)], complete: false }] });
  const partial = await readStaffTaskWorkspace(STAFF_READER, options, cut);
  assert.deepEqual(partial.queue, { ...emptyQueue, staff: [staffRow(1), staffRow(2)], cutOff: ["staff"] }, "предел назван, а не выдан за весь список");

  const wider = sequenceReaders({
    listStaffTaskPages: [{ rows: [staffRow(1), staffRow(2)], complete: false }],
    listStaffTasks: [{ rows: [staffRow(3)], nextCursor: staffRow(3) }, { rows: [staffRow(4)], nextCursor: null }],
  });
  const whole = await readStaffTaskWorkspace(STAFF_READER, { ...options, window: 2 }, wider);
  assert.deepEqual(callsOf(wider, "listStaffTasks").map(({ args }) => args[1]), [
    { view: "mine", status: "active", cursor: staffRow(2) },
    { view: "mine", status: "active", cursor: staffRow(3) },
  ]);
  assert.deepEqual(whole.queue, { ...emptyQueue, staff: [1, 2, 3, 4].map(staffRow) });
});

test("предел чтения честный: названы только упёршиеся виды, «Показать больше задач» удваивает оба чтения", async () => {
  const endless = () => sequenceReaders({
    listStaffTaskPages: [{ rows: [staffRow(1)], complete: false }], listStaffTasks: [{ rows: [], nextCursor: staffRow(1) }],
    listPlatformAdmissionsTaskQueue: [caseQueuePage([{ caseTaskId: "c" }], caseCursor)],
  });
  const both = endless();
  assert.deepEqual((await readStaffTaskWorkspace(BOTH_READER, options, both)).queue.cutOff, ["staff", "case"]);
  assert.equal(callsOf(both, "listPlatformAdmissionsTaskQueue").length, 12, "по три страницы на каждую из четырёх частей");
  assert.equal(callsOf(both, "listStaffTasks").length, 0);
  const wider = endless();
  assert.deepEqual((await readStaffTaskWorkspace(BOTH_READER, { ...options, window: 2 }, wider)).queue.cutOff, ["staff", "case"]);
  assert.equal(callsOf(wider, "listPlatformAdmissionsTaskQueue").length, 24);
  assert.equal(callsOf(wider, "listStaffTasks").length, 10, "ещё десять страниц после первых десяти");

  const onlyCase = sequenceReaders({ listPlatformAdmissionsTaskQueue: [caseQueuePage([{ caseTaskId: "c" }], caseCursor)] });
  assert.deepEqual((await readStaffTaskWorkspace(BOTH_READER, options, onlyCase)).queue.cutOff, ["case"]);
});

test("давно закрытые задачи по студентам не вытесняют сегодняшние: предел у каждой части свой, границы дней идут с каждой страницей", async () => {
  const calls = [];
  const readers = { ...recordingReaders().readers, listPlatformAdmissionsTaskQueue: async (_actor, page) => {
    calls.push(page);
    // Давних — без конца; всё остальное — по одной странице.
    if (page.dueTo === "2026-08-24") return caseQueuePage([{ caseTaskId: `old-${calls.length}` }], caseCursor);
    return caseQueuePage([{ caseTaskId: page.dueFrom ?? "no-due" }], null);
  } };
  const { queue } = await readStaffTaskWorkspace(BOTH_READER, options, { readers });
  const ids = queue.cases.map((row) => row.caseTaskId);
  for (const id of ["2026-08-25", "2026-09-24", "no-due"]) assert.ok(ids.includes(id), `${id}: прочитана, хотя давние не кончились`);
  assert.deepEqual(queue.cutOff, ["case"]);
  const old = calls.filter((page) => page.dueTo === "2026-08-24");
  assert.deepEqual(old, [CASE_PARTS[0], { ...CASE_PARTS[0], cursor: caseCursor }, { ...CASE_PARTS[0], cursor: caseCursor }]);
});

test("читается только нужное: «Поставил я» — без задач по студентам, страница лида — без списка, закрытые — только на «Сделано»", async () => {
  const names = async (patch, readers = recordingReaders()) => {
    await readStaffTaskWorkspace(BOTH_READER, { ...options, ...patch }, readers);
    return readers.calls.map(({ name }) => name);
  };
  assert.deepEqual(await names({ view: "created" }), ["listStaffParticipants", "listStaffTaskPages"], "автора у задач по студентам очередь не отдаёт");
  assert.deepEqual(await names({ list: false }), ["listStaffParticipants"]);
  assert.deepEqual(await names({ list: false, finished: true }), ["listStaffParticipants"]);

  const readers = { ...recordingReaders().readers, listStaffTaskPages: async (_actor, page) => (page.status === "completed"
    ? { rows: [staffRow(page.maxPages)], complete: false } : { rows: [staffRow(1)], complete: true }) };
  const done = await readStaffTaskWorkspace(STAFF_READER, { ...options, finished: true }, { readers });
  assert.deepEqual(done.queue, { ...emptyQueue, staff: [staffRow(1)], finishedStaff: [staffRow(2)], finishedComplete: false }, "две страницы закрытых; неполнота названа отдельно от открытых");
  const more = await readStaffTaskWorkspace(STAFF_READER, { ...options, finished: true, window: 2 }, { readers });
  assert.deepEqual(more.queue.finishedStaff, [staffRow(4)], "«Показать больше задач» — вдвое больше закрытых");
  const noStaff = await readStaffTaskWorkspace({ ...actor, permissionKeys: ["task.manage"] }, { ...options, finished: true }, recordingReaders());
  assert.deepEqual(noStaff.queue.finishedStaff, [], "без права на рабочие задачи «Сделано» показывает закрытые по студентам");
});

const scoped = (kind) => ({ id: "a", roleId: "r", label: "Роль", bundleId: "b", bundleVersion: 1, scope: { kind, key: null, resourceKind: null } });

test("«Вся команда» is offered to Admin, task.manage holders and department heads, never to a Sales preview", async () => {
  for (const [override, expected] of [
    [{ systemRole: "admin" }, true],
    [{ systemRole: "admin", presentationRole: "admissions" }, true],
    [{ systemRole: "admin", presentationRole: "sales" }, false],
    [{ permissionKeys: ["task.manage"] }, true],
    [{ permissionKeys: ["staff.task.read", "staff.task.create"] }, false],
    // Own scope plus the organization-wide common role: nothing beyond «Мои» and «Поставил я».
    [{ permissionKeys: ["staff.task.read"], assignments: [scoped("own"), scoped("organization")] }, false],
    [{ permissionKeys: ["staff.task.read"], assignments: [scoped("department")] }, true],
    [{ permissionKeys: ["staff.task.create"], assignments: [scoped("department")] }, false],
  ]) {
    const workspace = await readStaffTaskWorkspace({ ...actor, ...override }, options, recordingReaders());
    assert.equal(workspace.teamView, expected, JSON.stringify(override));
  }
});
