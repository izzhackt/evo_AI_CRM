import assert from "node:assert/strict";
import test from "node:test";

import {
  StudentPortalSourceError,
  markStudentPortalNotificationRead,
  normalizeStudentPortalDocument,
  normalizeStudentPortalNotification,
  normalizeStudentPortalOverview,
  normalizeStudentPortalPayment,
  readStudentPortalDocuments,
  readStudentPortalNotifications,
  readStudentPortalOverview,
  readStudentPortalPayments,
} from "../src/lib/v3/portal-source.ts";
import {
  DOCUMENT_REVIEW_DECISIONS,
  DOCUMENT_SLOT_STATUSES,
  PortalDecodeError,
  normalizeStudentPortalPayment as sharedNormalizePayment,
  homeCaseRows,
  studentPortalTaskActions,
} from "../src/lib/portal/portal-decoders.ts";
import {
  PLATFORM_DOCUMENT_REVIEW_DECISIONS,
  PLATFORM_DOCUMENT_SLOT_STATUSES,
} from "../src/lib/platform-private-documents.ts";

const APPLICATION_ID = "11111111-1111-4111-8111-111111111111";
const CASE_ID = "33333333-3333-4333-8333-333333333333";
const SLOT_ID = "44444444-4444-4444-8444-444444444444";
const VERSION_ID = "55555555-5555-4555-8555-555555555555";
const NOTIFICATION_ID = "66666666-6666-4666-8666-666666666666";
const REQUEST_ID = "77777777-7777-4777-8777-777777777777";
const TASK_ID = "88888888-8888-4888-8888-888888888888";

const OVERVIEW_ROW = Object.freeze({
  operational_stage: "Подготовка документов",
  student_action_kind: "replace_document",
  student_action_label: "Паспорт",
  student_action_due_at: "2026-09-12T03:00:00+00:00",
  student_action_document_slot_id: SLOT_ID,
  evo_action_task_id: TASK_ID,
  evo_action_title: "Проверить анкету",
  evo_action_status: "in_progress",
  evo_action_due_at: null,
  evo_action_due_on: "2026-09-13",
  curator_display_name: "Айжан К.",
});

const DOCUMENT_ROW = Object.freeze({
  case_id: CASE_ID,
  document_slot_id: SLOT_ID,
  requirement_key: null,
  requirement_label: "Мотивационное письмо",
  instructions: null,
  slot_status: "required",
  deadline: null,
  next_action: null,
  document_version_id: null,
  version_no: null,
  original_filename: null,
  declared_mime_type: null,
  byte_size: null,
  submitted_at: null,
  review_decision: null,
  rework_reason: null,
  reviewed_at: null,
});

const PAYMENT_ROW = Object.freeze({
  obligation_label: "Услуги EVO",
  category: "evo_service_fee",
  amount_minor: "10000",
  paid_minor: 4000,
  refunded_minor: "1000",
  outstanding_minor: 7000,
  currency: "USD",
  due_at: "2026-10-01T08:00:00+00:00",
  derived_status: "partially_paid",
  overdue: false,
  next_action: "Оплатить остаток",
});

const NOTIFICATION_ROW = Object.freeze({
  notification_id: NOTIFICATION_ID,
  category: "document",
  event_code: "correction_required",
  subject_label: "Паспорт",
  detail: null,
  due_at: null,
  created_at: "2026-09-07T08:00:00+00:00",
  read_at: null,
});

function mockRpc(handler) {
  const calls = [];
  return {
    calls,
    client: {
      schema(schemaName) {
        assert.equal(schemaName, "platform");
        return {
          async rpc(functionName, args = {}, options) {
            calls.push({ functionName, args, options });
            return handler(functionName, args, options);
          },
        };
      },
    },
  };
}

function ok(data) {
  return { data, error: null };
}

function expectUnavailable(callback) {
  assert.throws(callback, (error) => {
    assert.ok(error instanceof StudentPortalSourceError);
    assert.equal(error.message, "Student Portal data is unavailable.");
    return true;
  });
}

async function expectUnavailableAsync(callback) {
  await assert.rejects(callback, (error) => {
    assert.ok(error instanceof StudentPortalSourceError);
    assert.equal(error.message, "Student Portal data is unavailable.");
    return true;
  });
}

test("overview decoder preserves nullable facts and rejects invented or internal fields", async () => {
  const normalized = normalizeStudentPortalOverview(OVERVIEW_ROW);
  assert.deepEqual(normalized, {
    operationalStage: "Подготовка документов",
    studentActions: [normalized.studentAction],
    studentAction: {
      kind: "replace_document",
      label: "Паспорт",
      dueAt: "2026-09-12T03:00:00+00:00",
      documentSlotId: SLOT_ID,
    },
    evoAction: {
      taskId: TASK_ID,
      title: "Проверить анкету",
      status: "in_progress",
      dueAt: null,
      dueOn: "2026-09-13",
    },
    curatorDisplayName: "Айжан К.",
  });
  assert.ok(Object.isFrozen(normalized));
  assert.ok(Object.isFrozen(normalized.studentAction));
  assert.ok(Object.isFrozen(normalized.evoAction));

  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    organization_id: CASE_ID,
  }));
  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    student_action_kind: "call_student",
  }));
  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    student_action_document_slot_id: null,
  }));
  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    evo_action_task_id: null,
  }));
  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    evo_action_status: "done",
  }));
  expectUnavailable(() => normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    evo_action_due_at: "2026-09-13T03:00:00+00:00",
  }));

  assert.deepEqual(normalizeStudentPortalOverview({
    ...OVERVIEW_ROW,
    student_action_kind: null,
    student_action_label: null,
    student_action_due_at: null,
    student_action_document_slot_id: null,
    evo_action_task_id: null,
    evo_action_title: null,
    evo_action_status: null,
    evo_action_due_at: null,
    evo_action_due_on: null,
  }), {
    operationalStage: "Подготовка документов",
    studentAction: null,
    studentActions: [],
    evoAction: null,
    curatorDisplayName: "Айжан К.",
  });

  const mock = mockRpc((name) => {
    if (name === "student_portal_finance_v2") return ok([]);
    if (name === "student_portal_board_stage_v1") return ok([]);
    if (name === "student_portal_tasks") return ok([]);
    assert.equal(name, "student_portal_overview_v2");
    return ok([OVERVIEW_ROW]);
  });
  assert.deepEqual(await readStudentPortalOverview({ client: mock.client }), { ...normalized, boardStage: null });
  assert.deepEqual(mock.calls[0].options, { get: true });

  // Колонка доски (357) уточняет шаг пути: известная колонка проходит, чужая или пустая — null.
  const boardStageOf = async (rows) => (await readStudentPortalOverview({
    client: mockRpc((name) => {
      if (name === "student_portal_finance_v2") return ok([]);
      if (name === "student_portal_board_stage_v1") return rows;
      if (name === "student_portal_tasks") return ok([]);
      return ok([OVERVIEW_ROW]);
    }).client,
  })).boardStage;
  assert.equal(await boardStageOf(ok([{ board_stage: "documents" }])), "documents");
  assert.equal(await boardStageOf(ok([{ board_stage: "not-a-stage" }])), null);
  assert.equal(await boardStageOf(ok([{ board_stage: null }])), null);
  assert.equal(await boardStageOf(ok([{ board_stage: "documents" }, { board_stage: "applications" }])), null);

  const empty = mockRpc(() => ok([]));
  assert.equal(await readStudentPortalOverview({ client: empty.client }), null);
  const ambiguous = mockRpc(() => ok([OVERVIEW_ROW, OVERVIEW_ROW]));
  await expectUnavailableAsync(() => readStudentPortalOverview({
    client: ambiguous.client,
  }));
});

test("document decoder keeps database nulls and validates one complete safe version", async () => {
  const emptySlot = normalizeStudentPortalDocument(DOCUMENT_ROW);
  assert.equal(emptySlot.requirementKey, null);
  assert.equal(emptySlot.documentVersionId, null);
  assert.equal(emptySlot.reviewDecision, null);

  const reviewed = normalizeStudentPortalDocument({
    ...DOCUMENT_ROW,
    requirement_key: "passport.copy",
    slot_status: "correction_required",
    deadline: "2026-09-12T03:00:00+00:00",
    next_action: "Загрузить новую копию",
    document_version_id: VERSION_ID,
    version_no: "9007199254740993",
    original_filename: "passport.pdf",
    declared_mime_type: "application/pdf",
    byte_size: 2048,
    submitted_at: "2026-09-06T08:00:00+00:00",
    review_decision: "correction_required",
    rework_reason: "Нужен читаемый разворот",
    reviewed_at: "2026-09-07T08:00:00+00:00",
  });
  assert.equal(reviewed.versionNo, "9007199254740993");
  assert.equal(reviewed.byteSize, 2048);

  expectUnavailable(() => normalizeStudentPortalDocument({
    ...DOCUMENT_ROW,
    storage_object_path: "private/path.pdf",
  }));
  expectUnavailable(() => normalizeStudentPortalDocument({
    ...DOCUMENT_ROW,
    document_version_id: VERSION_ID,
  }));
  expectUnavailable(() => normalizeStudentPortalDocument({
    ...DOCUMENT_ROW,
    document_version_id: VERSION_ID,
    version_no: "1",
    original_filename: "passport.pdf",
    declared_mime_type: "application/pdf",
    byte_size: 0,
    submitted_at: "2026-09-06T08:00:00+00:00",
  }));

  const mock = mockRpc(() => ok([DOCUMENT_ROW]));
  assert.deepEqual(await readStudentPortalDocuments({ client: mock.client }), [emptySlot]);
  assert.equal(mock.calls[0].functionName, "student_portal_documents");
  assert.deepEqual(mock.calls[0].options, { get: true });

  const duplicateSlot = mockRpc(() => ok([
    DOCUMENT_ROW,
    {
      ...DOCUMENT_ROW,
      document_version_id: VERSION_ID,
      version_no: "2",
      original_filename: "pending-passport.pdf",
      declared_mime_type: "application/pdf",
      byte_size: 2048,
      submitted_at: "2026-09-07T08:00:00+00:00",
    },
  ]));
  await expectUnavailableAsync(() => readStudentPortalDocuments({
    client: duplicateSlot.client,
  }));
});

test("payment decoder verifies exact minor-unit arithmetic without exposing an ID", async () => {
  const payment = normalizeStudentPortalPayment(PAYMENT_ROW);
  assert.deepEqual(payment, {
    label: "Услуги EVO",
    category: "evo_service_fee",
    amountMinor: 10000,
    paidMinor: 4000,
    refundedMinor: 1000,
    outstandingMinor: 7000,
    currency: "USD",
    dueAt: "2026-10-01T08:00:00+00:00",
    status: "partially_paid",
    overdue: false,
    nextAction: "Оплатить остаток",
  });
  assert.equal("paymentObligationId" in payment, false);

  expectUnavailable(() => normalizeStudentPortalPayment({
    ...PAYMENT_ROW,
    outstanding_minor: 6999,
  }));
  expectUnavailable(() => normalizeStudentPortalPayment({
    ...PAYMENT_ROW,
    amount_minor: "9007199254740993",
    paid_minor: 0,
    refunded_minor: 0,
    outstanding_minor: "9007199254740993",
  }));
  expectUnavailable(() => normalizeStudentPortalPayment({
    ...PAYMENT_ROW,
    payment_obligation_id: APPLICATION_ID,
  }));

  const mock = mockRpc(() => ok([PAYMENT_ROW]));
  assert.deepEqual(await readStudentPortalPayments({ client: mock.client }), [payment]);
  assert.equal(mock.calls[0].functionName, "student_portal_finance_v2");
  assert.deepEqual(mock.calls[0].options, { get: true });
});

test("notification decoder exposes only the reusable read model", async () => {
  const notification = normalizeStudentPortalNotification(NOTIFICATION_ROW);
  assert.equal(notification.detail, null);
  assert.equal(notification.readAt, null);
  expectUnavailable(() => normalizeStudentPortalNotification({
    ...NOTIFICATION_ROW,
    recipient_membership_id: CASE_ID,
  }));

  const mock = mockRpc(() => ok([NOTIFICATION_ROW]));
  assert.deepEqual(
    await readStudentPortalNotifications({ client: mock.client }),
    [notification],
  );
  assert.equal(mock.calls[0].functionName, "student_portal_notifications_v2");
  assert.deepEqual(mock.calls[0].options, { get: true });
});

test("timestamp decoder rejects calendar-invalid offset timestamps", () => {
  expectUnavailable(() => normalizeStudentPortalNotification({
    ...NOTIFICATION_ROW,
    created_at: "2026-02-31T08:00:00+00:00",
  }));
});

test("mark-read seam validates action handles and calls only the existing RPC", async () => {
  const readAt = "2026-09-07T11:00:00+00:00";
  const mock = mockRpc((name, args, options) => {
    assert.equal(name, "mark_own_student_portal_notification_read_v2");
    assert.deepEqual(args, {
      p_notification_id: NOTIFICATION_ID,
      p_request_id: REQUEST_ID,
    });
    assert.equal(options, undefined);
    return ok({ notification_id: NOTIFICATION_ID, is_read: true, read_at: readAt });
  });
  assert.deepEqual(await markStudentPortalNotificationRead(
    { notificationId: NOTIFICATION_ID, requestId: REQUEST_ID },
    { client: mock.client },
  ), {
    notificationId: NOTIFICATION_ID,
    isRead: true,
    readAt,
  });

  const wrongIdentity = mockRpc(() => ok({
    notification_id: APPLICATION_ID,
    is_read: true,
    read_at: readAt,
  }));
  await expectUnavailableAsync(() => markStudentPortalNotificationRead(
    { notificationId: NOTIFICATION_ID, requestId: REQUEST_ID },
    { client: wrongIdentity.client },
  ));
  await expectUnavailableAsync(() => markStudentPortalNotificationRead(
    { notificationId: "not-an-id", requestId: REQUEST_ID },
    { client: mock.client },
  ));
});

test("every RPC or decode failure remains one bounded portal error", async () => {
  const rpcFailure = mockRpc((name) => {
    assert.ok(["student_portal_overview_v2", "student_portal_finance_v2", "student_portal_board_stage_v1", "student_portal_tasks"].includes(name));
    return { data: null, error: { message: "sensitive" } };
  });
  await expectUnavailableAsync(() => readStudentPortalOverview({
    client: rpcFailure.client,
  }));
  assert.equal(rpcFailure.calls.length, 4, "overview, canonical finance, tasks and board stage are read in parallel, without fallback");

  // Сбой только колонки доски не роняет обзор: путь без уточнения (boardStage: null), ошибка не просачивается.
  for (const failure of [
    () => ({ data: null, error: { message: "sensitive" } }),
    () => { throw new Error("provider details"); },
  ]) {
    const boardOnly = mockRpc((name) => {
      if (name === "student_portal_finance_v2") return ok([]);
      if (name === "student_portal_board_stage_v1") return failure();
      if (name === "student_portal_tasks") return ok([]);
      return ok([OVERVIEW_ROW]);
    });
    const overview = await readStudentPortalOverview({ client: boardOnly.client });
    assert.equal(overview.boardStage, null);
    assert.equal(overview.operationalStage, "Подготовка документов");
    assert.equal(boardOnly.calls.length, 4);
  }

  const thrownFailure = mockRpc(() => {
    throw new Error("provider details");
  });
  await expectUnavailableAsync(() => readStudentPortalDocuments({
    client: thrownFailure.client,
  }));
});

// Правила разбора общие с приложением (src/lib/portal/portal-decoders.ts, mobile берёт их как @web/...).
test("shared decoders keep their mirrored document lists equal to the server lists", () => {
  assert.deepEqual([...DOCUMENT_SLOT_STATUSES], [...PLATFORM_DOCUMENT_SLOT_STATUSES]);
  assert.deepEqual([...DOCUMENT_REVIEW_DECISIONS], [...PLATFORM_DOCUMENT_REVIEW_DECISIONS]);
});

test("shared decoders throw PortalDecodeError while the web wrappers keep StudentPortalSourceError", () => {
  assert.throws(
    () => sharedNormalizePayment({}),
    (error) => error instanceof PortalDecodeError && error.message === "portal:decode",
  );
  expectUnavailable(() => normalizeStudentPortalPayment({}));
});

test("tasks for the student join the queue by due date, closed ones stay out, and none is hidden behind «Ещё действий»", async () => {
  const id = (n) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const task = (n, over = {}) => ({ case_task_id: id(n), case_id: CASE_ID, task_type: "follow_up", title: `Задача ${n}`, priority: "normal",
    due_at: null, due_on: null, task_status: "open", updated_at: "2026-12-23T08:00:00+00:00", ...over });
  const tasks = [task(1, { due_on: "2020-01-10", title: "  Принести перевод аттестата " }), task(2, { task_status: "done" }),
    task(3, { task_status: "cancelled" }), task(4), task(5), task(6)];
  const read = (data) => readStudentPortalOverview({ client: mockRpc((name) => (
    name === "student_portal_overview_v2" ? ok([OVERVIEW_ROW]) : name === "student_portal_tasks" ? data : ok([]))).client });
  const overview = await read(ok(tasks));
  // Срок «на весь день» — конец дня по Бишкеку: в сам день задача ещё не просрочена.
  assert.deepEqual(overview.studentAction, { kind: "task", taskId: id(1), label: "Принести перевод аттестата", dueAt: "2020-01-10T23:59:59+06:00" });
  assert.deepEqual(overview.studentActions.filter((action) => action.kind === "task").map((action) => action.taskId), [id(1), id(4), id(5), id(6)]);
  const { next, remaining } = homeCaseRows(overview.studentActions);
  assert.deepEqual(next.filter((action) => action.kind === "task").map((action) => action.taskId), [id(4), id(5), id(6)], "every task has a row");
  assert.equal(next.length + remaining + 1, overview.studentActions.length);
  assert.equal(studentPortalTaskActions([task(7, { title: "я".repeat(900) })])[0].label.length, 300, "a long title is cut, the home stays");
  await expectUnavailableAsync(() => read({ data: null, error: { message: "sensitive" } }));
  await expectUnavailableAsync(() => read(ok([task(8, { assignee_membership_id: CASE_ID })])));
});
