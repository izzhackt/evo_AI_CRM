import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { AccessibilityInfo, StyleSheet } from "react-native";

import type { PaymentsIo } from "@/features/payments/io";
import type { ProofAttempt } from "@/features/payments/proof-upload";
import { sendWithRefresh, todayInBishkek, type ReceiptAttempt, type ReceiptResponse } from "@/features/payments/receipt-upload";
import { PaymentsScreen } from "@/features/payments/PaymentsScreen";
import { OBLIGATION_ID, QR_ID, RECEIPT_FILE_ID, paymentCenterRow, paymentDueRow, paymentEntryRow } from "@/test-fixtures/rpc-rows";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { lightTokens } from "@/theme/tokens.generated";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
// Нативные модули не нужны: экран получает io аргументом, но io.ts импортирует native.ts.
jest.mock("@/features/documents/native", () => ({
  pickFromFiles: jest.fn(),
  pickFromPhotos: jest.fn(),
  pickFromCamera: jest.fn(),
  createUploadSend: jest.fn(),
  createDownloadDeps: jest.fn(),
  openLocalFile: jest.fn(),
}));
jest.mock("@/features/payments/native", () => ({ createReceiptSend: jest.fn(), createProofSend: jest.fn(), copyText: jest.fn() }));

const navigate = router.navigate as jest.Mock;
const announceMock = AccessibilityInfo.announceForAccessibility as unknown as jest.Mock;
const announceQueuedMock = AccessibilityInfo.announceForAccessibilityWithOptions as unknown as jest.Mock;
/** Всё, что было сказано читалке: обычные объявления и поставленные в очередь (так объявляются отказы). */
const spoken = () => [...announceMock.mock.calls, ...announceQueuedMock.mock.calls].map((call) => call[0] as string);
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const ACK: ReceiptResponse = { status: 201, body: { receipt_id: "e5555555-5555-4555-8555-555555555555", status: "pending" } };
const REJECTED_ID = "d4444444-4444-4444-8444-444444444445";
const RECEIPT_SENT = "Чек отправлен на проверку. Оплата засчитается, когда куратор его примет.";
const PHOTO = { uri: "file:///cache/chek.jpg", name: "chek.jpg", size: 2000, mimeType: "image/jpeg", source: "photo" as const };

/** Ответ отправки: настоящий или ошибка сети (отправка бросает, исход неизвестен). */
type Reply = ReceiptResponse | Error;

/**
 * `hold` - отправки ждут, пока тест не отпустит их (идущая отправка на экране); без него отвечают сразу.
 * `Error` в ответах - обрыв сети: контроллер держит ключ повтора.
 */
function makeIo(responses: Reply[] = [ACK], proofResponses: Reply[] = [], picked: typeof PHOTO | Record<string, unknown> = PHOTO, hold?: Promise<unknown>, outcome?: Record<string, unknown>) {
  const attempts: ReceiptAttempt[] = [];
  const proofs: ProofAttempt[] = [];
  const copied: string[] = [];
  const copyResult = { ok: true };
  const downloads: string[] = [];
  const opened: string[] = [];
  const io: PaymentsIo = {
    pick: jest.fn(async () => (outcome ?? { kind: "picked" as const, file: picked as typeof PHOTO }) as never),
    createUploadSend: jest.fn(),
    createReceiptSend: () => async (attempt) => {
      attempts.push(attempt);
      if (hold) await hold;
      const next = responses.shift() ?? { status: 503, body: null };
      if (next instanceof Error) throw next;
      return next;
    },
    createProofSend: () => async (attempt) => {
      proofs.push(attempt);
      if (hold) await hold;
      const next = proofResponses.shift() ?? { status: 503, body: null };
      if (next instanceof Error) throw next;
      return next;
    },
    copyText: jest.fn(async (value: string) => {
      copied.push(value);
      return copyResult.ok;
    }),
    createDownloadDeps: () => ({
      baseUrl: "https://portal.example.test",
      getToken: async () => "t",
      fetchImpl: async (url) => {
        downloads.push(url);
        return { status: 200, ok: true, headers: new Headers({ "content-type": url.includes("payment_details_qr") ? "image/png" : "image/jpeg" }), arrayBuffer: async () => new Uint8Array([1]).buffer };
      },
      writeFile: async (name) => `file:///cache/${name}`,
    }),
    openLocalFile: jest.fn(async (uri: string) => void opened.push(uri)),
    // На устройстве вошёл тот же студент, что в `testApi` (`user-test`): обычные тесты проверяют страницу, а не смену студента.
    liveUserId: async () => "user-test",
  };
  return { io, attempts, downloads, opened, proofs, copied, copyResult };
}

beforeEach(() => {
  navigate.mockClear();
  announceMock.mockClear();
  announceQueuedMock.mockClear();
});
afterEach(() => jest.useRealTimers());

/** Задержка, которую тест отпускает сам: так отправка «идёт», пока он нажимает кнопки. */
function gate() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const center = (over: Record<string, unknown> = {}) => fakeTransport({ student_portal_payment_center_v1: paymentCenterRow(over) });
/** Первый ответ - как дан, следующие - после того, как данные «обновились» (чек появился, файл приложен). */
const changing = (first: Record<string, unknown>, later: Record<string, unknown>) =>
  fakeTransport({ student_portal_payment_center_v1: (_args: unknown, call: number) => paymentCenterRow(call === 1 ? first : later) });

/**
 * Нажать кнопку, выбрать «Фото» в листе и дождаться выбранного файла (на iOS лист закрывается 700 мс, пока таймер не пройдёт, выбора нет).
 * `clock`: тест уже включил часы (`jest.useFakeTimers({ now })`) и сам решает, какой сейчас момент; тогда здесь их не трогают.
 */
async function choosePhoto(openTestId: string, io: PaymentsIo, clock = false) {
  // Кнопка находится на настоящих часах: данные страницы приходят через таймеры, и ждать их на поддельных значит гадать о скорости машины.
  const opener = await screen.findByTestId(openTestId);
  if (!clock) jest.useFakeTimers();
  try {
    await fireEvent.press(opener);
    await fireEvent.press(screen.getByTestId("pick-photo"));
    await act(async () => {
      jest.advanceTimersByTime(800);
    });
  } finally {
    if (!clock) jest.useRealTimers();
  }
  await waitFor(() => expect(io.pick).toHaveBeenCalledWith("photo"));
}

const paymentCenterCalls = (calls: { name: string }[]) => calls.filter((c) => c.name === "student_portal_payment_center_v1").length;
const ENTRY_ID = (n: number) => `d4444444-4444-4444-8444-4444444444${String(n).padStart(2, "0")}`;

describe("Оплата: страница как на сайте (#1452)", () => {
  it("шапка «Платежи» с кнопкой «Добавить платёж», без заметки про Бишкек; нет «Чеков без платежа»; читается одним RPC в режиме GET", async () => {
    const { transport, calls } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-title")).toHaveTextContent("Услуги EVO");
    expect(screen.getByTestId("title-payments")).toHaveTextContent("Оплата");
    expect(screen.getByText("Платежи")).toBeTruthy();
    expect(screen.queryByText("Сроки указаны по времени Бишкека.")).toBeNull();
    expect(screen.getByTestId("payments-add")).toHaveTextContent("Добавить платёж");
    expect(screen.queryByText("Чеки без платежа")).toBeNull();
    expect(screen.queryByText("Приложить чек без платежа")).toBeNull();
    expect(screen.queryByText("Оплаты и чеки")).toBeNull();
    expect(screen.queryByText("Начисления")).toBeNull();
    expect(calls[0]).toMatchObject({ name: "student_portal_payment_center_v1", get: true });
    expect(calls.find((c) => c.name === "student_portal_finance_v2")).toBeUndefined();
  });

  it("заголовок услуги - категория, а не «Получено в USD»", async () => {
    const { transport } = center({ dues: [paymentDueRow({ label: "Получено в USD" })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-title")).toHaveTextContent("Услуги EVO");
    expect(screen.queryByText("Получено в USD")).toBeNull();
    expect(screen.queryByTestId("payment-0-name")).toBeNull();
  });

  it("настоящее имя транша под заголовком, когда оно одно и отличается от заголовка", async () => {
    const { transport } = center({ dues: [paymentDueRow({ label: "Первый платёж" })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-name")).toHaveTextContent("Первый платёж");
  });

  it("суммы услуги: К оплате, Оплачено с «на проверке», Осталось; следующий шаг", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("amount-toPay-0")).toHaveTextContent(/100/);
    expect(screen.getByTestId("amount-paid-0")).toHaveTextContent(/40/);
    expect(screen.getByTestId("amount-paid-aside-0")).toHaveTextContent(/40.*на проверке/);
    expect(screen.getByTestId("amount-outstanding-0")).toHaveTextContent(/60/);
    expect(screen.queryByTestId("amount-refunded-0")).toBeNull();
    expect(screen.getByText("К оплате")).toBeTruthy();
    expect(screen.getByText("Оплачено")).toBeTruthy();
    expect(screen.getByText("Осталось")).toBeTruthy();
    expect(screen.getByTestId("payment-0-next")).toHaveTextContent("Следующий шаг: Оплатить остаток");
  });

  it("все суммы страницы - моноширинным (JetBrains Mono), включая плитки: у них `bold` прежде менял гарнитуру на Golos", async () => {
    const { transport } = center({ details: { text: "Банк: KICB (Kyrgyz Commercial Bank)\nПолучатель: Test Recipient", has_qr: false, qr_id: null, updated_at: "2026-11-01T08:00:00+00:00" } });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const family = (testID: string) => StyleSheet.flatten(screen.getByTestId(testID).props.style).fontFamily;
    for (const id of ["amount-toPay-0", "amount-paid-0", "amount-outstanding-0"]) expect({ id, family: await screen.findByTestId(id).then(() => family(id)) }).toEqual({ id, family: "JetBrainsMono-Bold" });
    expect(family("how-to-pay-amount-value")).toBe("JetBrainsMono-Bold");
    // сумма строки платежа - полужирным моноширинным (у JetBrains Mono это Medium), как сумма «Оплаты» во вкладке «Ещё»
    expect(family("payment-0-entry-0-amount")).toBe("JetBrainsMono-Medium");
    // не сумма остаётся обычным шрифтом: банк и получатель
    expect(family("how-to-pay-bank-value")).toBe("GolosText-SemiBold");
  });

  it("корень раздела: строка «‹ Ещё» над заголовком ведёт в «Ещё» (то же место, что «Назад» Android; `shell/sections.ts`)", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const back = await screen.findByTestId("payments-back");
    expect(back).toHaveAccessibleName("Назад: Ещё");
    await fireEvent.press(back);
    expect(navigate).toHaveBeenCalledWith("/more");
  });

  it("«Возвращено» появляется, только когда есть возврат; возврат в таблице со знаком минус", async () => {
    const refund = paymentEntryRow({ kind: "refund", status: "accepted", entry_id: ENTRY_ID(31), amount_minor: 1000, on_date: "2026-10-20", file_kind: null, file_id: null, filename: null });
    const { transport } = center({ dues: [paymentDueRow({ paid_minor: 6000, refunded_minor: 1000, outstanding_minor: 5000, entries: [refund] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("amount-refunded-0")).toHaveTextContent(/10/);
    expect(screen.getByText("Возвращено")).toBeTruthy();
    expect(screen.getByTestId("payment-0-entry-0-amount")).toHaveTextContent(/^\u2212/);
    expect(screen.getByTestId("payment-0-entry-0-status")).toHaveTextContent("Возврат");
  });

  it("полоса: зачтённое и чеки на проверке, подпись и значение для читалки", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const bar = await screen.findByTestId("payment-0-bar");
    expect(bar.props.accessibilityRole).toBe("progressbar");
    expect(bar.props.accessibilityLabel).toMatch(/^Оплачено .*40.* из .*100.*\. .*40.* на проверке$/);
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 40 });
    expect(screen.getByTestId("payment-0-bar-paid").props.style.width).toBe("40%");
    expect(screen.getByTestId("payment-0-bar-review").props.style.width).toBe("40%");
  });

  it("строка платежа: дата и сумма, чип статуса, чек; подписей колонок на экране нет, читалка слышит их одной фразой; остаток без чека - «Нет чека» и «Приложить чек»", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const row = await screen.findByTestId("payment-0-entry-0");
    // новый вид (01.12.2026): строка, а не таблица «подпись - значение»; слова колонок сайта остались только для читалки
    for (const column of ["Дата", "Сумма", "Чек", "Статус"]) expect(within(row).queryByText(column, { includeHiddenElements: true })).toBeNull();
    const info = screen.getByTestId("payment-0-entry-0-info");
    expect(info.props.accessible).toBe(true);
    expect(info.props.accessibilityLabel).toMatch(/^Дата 03\.11\.2026\. Сумма 40\D*\$\. Статус: На проверке$/u);
    expect(screen.getByTestId("payment-0-entry-0-date")).toHaveTextContent("03.11.2026");
    expect(screen.getByTestId("payment-0-entry-0-amount")).toHaveTextContent(/^40/);
    expect(screen.getByTestId("payment-0-entry-0-open")).toHaveTextContent("chek.jpg");
    expect(screen.getByTestId("payment-0-entry-0-status")).toHaveTextContent("На проверке");
    expect(screen.queryByTestId("payment-0-entry-0-slot-attach")).toBeNull();
    // остаток 60 минус чек на проверке 40 = 20 без чека: своя строка со сроком транша
    expect(screen.getByTestId("payment-0-entry-1-date")).toHaveTextContent("01.12.2026");
    expect(screen.getByTestId("payment-0-entry-1-amount")).toHaveTextContent(/^20/);
    expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("Нет чека");
    const attach = screen.getByTestId("payment-0-entry-1-slot-attach");
    expect(attach).toHaveTextContent("Приложить чек");
    expect(attach.props.accessibilityLabel).toMatch(/^Приложить чек: 01\.12\.2026, .*20/);
    expect(screen.queryByTestId("payment-0-entry-2")).toBeNull();
  });

  it("просрочка: у строки «Нет чека» красная метка «просрочено»", async () => {
    const { transport } = center({ dues: [paymentDueRow({ overdue: true, derived_status: "overdue", entries: [] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-entry-0-overdue")).toHaveTextContent("просрочено");
    expect(screen.getByTestId("payment-0-entry-0-status")).toHaveTextContent("Нет чека");
  });

  it("принятая и отклонённая запись: «Принято» и «Нужно исправить» (как на сайте), причина отказа красным", async () => {
    const accepted = paymentEntryRow({ status: "accepted", kind: "payment", entry_id: ENTRY_ID(46), file_kind: "receipt" });
    const rejected = paymentEntryRow({ status: "rejected", reject_reason: "Не видна сумма", entry_id: REJECTED_ID, on_date: "2026-11-04" });
    const { transport } = center({ dues: [paymentDueRow({ entries: [accepted, rejected] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-entry-0-status")).toHaveTextContent("Принято");
    expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("Нужно исправить");
    expect(screen.queryByText("Отклонено")).toBeNull();
    expect(screen.getByTestId("payment-0-entry-1-reason")).toHaveTextContent("Не видна сумма");
  });

  it("«Открыть чек» качает через case-files/{вид}/{id}/download и открывает файл; имя файла - ссылка", async () => {
    const { transport } = center();
    const { io, downloads, opened } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    const link = await screen.findByTestId("payment-0-entry-0-open");
    expect(link.props.accessibilityRole).toBe("link");
    expect(link.props.accessibilityLabel).toBe("Открыть чек chek.jpg");
    await fireEvent.press(link);
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(downloads).toEqual([`https://portal.example.test/api/portal/case-files/student_receipt/${RECEIPT_FILE_ID}/download`]);
    expect(opened[0]).toMatch(/chek\.jpg$/);
  });

  it("запись без файла и без действия: ни ссылки на чек, ни строки чека (тире таблицы больше нет)", async () => {
    const entry = paymentEntryRow({ file_kind: null, file_id: null, filename: null, kind: "refund", status: "accepted" });
    const { transport } = center({ dues: [paymentDueRow({ entries: [entry] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-entry-0-status")).toHaveTextContent("Возврат");
    expect(screen.queryByTestId("payment-0-entry-0-open")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-0-receipt")).toBeNull();
    expect(within(screen.getByTestId("payment-0-entry-0")).queryByText("—", { includeHiddenElements: true })).toBeNull();
  });

  it("несколько услуг и валют: каждая своей карточкой, со своим заголовком и своими суммами", async () => {
    const kgs = paymentDueRow({ obligation_id: "a1111111-1111-4111-8111-111111111112", currency: "KGS", label: "Оплата по договору", category: "third_party_cost", amount_minor: 5000000, paid_minor: 0, outstanding_minor: 5000000, entries: [], next_action: null });
    const { transport } = center({ dues: [paymentDueRow(), kgs] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-title")).toHaveTextContent("Услуги EVO");
    expect(screen.getByTestId("payment-1-title")).toHaveTextContent("Сторонние расходы");
    expect(screen.getByTestId("payment-1-name")).toHaveTextContent("Оплата по договору");
    expect(screen.getByTestId("amount-toPay-1")).toHaveTextContent(/50\s?000.*сом/);
    expect(screen.getByTestId("payment-1-entry-0-status")).toHaveTextContent("Нет чека");
    expect(within(screen.getByTestId("payment-1")).queryByTestId("payment-0-title")).toBeNull();
  });

  it("по-кыргызски: слова из общего словаря сайта", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport), "ky");
    expect(await screen.findByText("Төлөмдөр")).toBeTruthy();
    expect(screen.getByTestId("title-payments")).toHaveTextContent("Төлөм");
    expect(screen.getByTestId("payments-add")).toHaveTextContent("Төлөм кошуу");
    expect(screen.getByTestId("payment-0-entry-0-status")).toHaveTextContent("Текшерилүүдө");
    expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("Чек жок");
    expect(screen.getByTestId("payment-0-entry-1-slot-attach")).toHaveTextContent("Чек тиркөө");
  });
});

describe("Оплата: когда чек можно приложить или заменить (G32)", () => {
  const review = (n: number, minor: number) => paymentEntryRow({ entry_id: ENTRY_ID(n), status: "review", amount_minor: minor });
  const rejected = (n: number, minor: number) => paymentEntryRow({ entry_id: ENTRY_ID(n), status: "rejected", amount_minor: minor, reject_reason: "Размыто" });

  it("весь остаток закрыт чеками на проверке: строки «Нет чека» и «Приложить чек» нет", async () => {
    const { transport } = center({ dues: [paymentDueRow({ amount_minor: 4000, paid_minor: 0, outstanding_minor: 4000, derived_status: "pending", entries: [review(50, 4000)] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId("payment-0-entry-0");
    expect(screen.queryByTestId("payment-0-entry-1")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-0-slot-attach")).toBeNull();
    expect(screen.queryByText("Приложить чек")).toBeNull();
  });

  it("платёж оплачен целиком: ни «Приложить чек», ни «Заменить» (отклонённый чек остаётся историей с причиной)", async () => {
    const paid = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: ENTRY_ID(51), amount_minor: 10000, file_kind: "receipt", on_date: "2026-11-07" });
    const { transport } = center({ dues: [paymentDueRow({ paid_minor: 10000, outstanding_minor: 0, derived_status: "paid", entries: [rejected(52, 10000), paid] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-entry-0-reason")).toHaveTextContent("Размыто");
    expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("Принято");
    expect(screen.queryByText("Приложить чек")).toBeNull();
    expect(screen.queryByText("Заменить")).toBeNull();
  });

  it("отклонённый чек: «Заменить» у него, «Приложить чек» у непокрытого остатка", async () => {
    const { transport } = center({ dues: [paymentDueRow({ entries: [rejected(53, 4000)] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const replace = await screen.findByTestId("payment-0-entry-0-slot-replace");
    expect(replace).toHaveTextContent("Заменить");
    expect(replace.props.accessibilityLabel).toMatch(/^Заменить: 03\.11\.2026, .*40/);
    expect(screen.getByTestId("payment-0-entry-1-slot-attach")).toBeTruthy();
  });

  it("пока по платежу есть чек на проверке, «Заменить» у отклонённого нет", async () => {
    const { transport } = center({ dues: [paymentDueRow({ entries: [rejected(54, 2000), review(55, 4000)] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId("payment-0-entry-0");
    expect(screen.queryByText("Заменить")).toBeNull();
  });

  it("нет права загрузки (canUpload=false): ни одной кнопки чека, ни «Добавить платёж»; история видна", async () => {
    const { transport } = center({ can_upload: false, dues: [paymentDueRow({ entries: [rejected(56, 4000), paymentEntryRow({ kind: "payment", status: "accepted", entry_id: ENTRY_ID(57), file_kind: null, file_id: null, filename: null })] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId("payment-0-entry-0");
    expect(screen.queryByText("Приложить чек")).toBeNull();
    expect(screen.queryByText("Заменить")).toBeNull();
    expect(screen.queryByTestId("payments-add")).toBeNull();
    expect(screen.getByTestId("payment-0-entry-0-status")).toHaveTextContent("Принято");
    expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("Нужно исправить");
  });
});

describe("Оплата: чек у строки - только файл (D8)", () => {
  it("«Приложить чек» у остатка: сумма, валюта и дата не вводятся; отправка с полями строки, ключом, сообщение, перечитывание, озвучка", async () => {
    const { transport, calls } = center();
    const { io, attempts } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    const row = screen.getByTestId("payment-0-entry-1");
    expect(within(row).queryAllByDisplayValue(/.*/)).toHaveLength(0);
    expect(screen.queryByText("Фото или PDF чека")).toBeNull();
    expect(await screen.findByTestId("payment-0-entry-1-slot-file-name")).toHaveTextContent("chek.jpg");
    expect(screen.queryByTestId("payment-0-entry-1-slot-attach")).toBeNull();
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    // сумма - непокрытая часть остатка (20), валюта - платежа, день - сегодня по Бишкеку, платёж - строки
    expect(attempts[0]).toMatchObject({ mimeType: "image/jpeg", fields: { amount: "20.00", currency: "USD", paidOn: todayInBishkek(), obligationId: OBLIGATION_ID } });
    expect(await screen.findByTestId("payment-0-entry-1-slot-sent")).toHaveTextContent(RECEIPT_SENT);
    expect(announceMock).toHaveBeenCalledWith(RECEIPT_SENT);
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(1));
  });

  it("после перечитывания строка «Нет чека» заменяется строкой «На проверке» с файлом", async () => {
    const second = paymentEntryRow({ entry_id: ENTRY_ID(60), amount_minor: 2000, on_date: "2026-11-25", filename: "new.jpg" });
    const { transport } = changing({}, { dues: [paymentDueRow({ entries: [paymentEntryRow(), second] })] });
    const { io } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(screen.getByTestId("payment-0-entry-1-status")).toHaveTextContent("На проверке"));
    expect(screen.getByTestId("payment-0-entry-1-open")).toHaveTextContent("new.jpg");
    expect(screen.queryByText("Приложить чек")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-2")).toBeNull();
  });

  it("«Заменить»: поля отклонённого чека (его сумма и день), платёж строки; файл выбирается так же", async () => {
    const rejected = paymentEntryRow({ entry_id: REJECTED_ID, status: "rejected", reject_reason: "Не видна сумма", amount_minor: 4000, on_date: "2026-11-03" });
    const { transport } = center({ dues: [paymentDueRow({ entries: [rejected] })] });
    const { io, attempts } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-0-slot-replace", io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-0-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.fields).toEqual({ amount: "40.00", currency: "USD", paidOn: "2026-11-03", obligationId: OBLIGATION_ID });
  });

  it("файл можно убрать до отправки; «Сохранить» без файла нет", async () => {
    const { transport } = center();
    const { io, attempts } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-file-clear"));
    expect(screen.queryByTestId("payment-0-entry-1-slot-save")).toBeNull();
    expect(screen.getByTestId("payment-0-entry-1-slot-attach")).toBeTruthy();
    expect(attempts).toHaveLength(0);
  });

  it("не тот тип файла (HEIC): отказ сразу при выборе, как на сайте: файл не выбран, «Сохранить» нет, сеть не вызывается, читалка слышит причину", async () => {
    const { transport } = center();
    const { io, attempts } = makeIo([ACK], [], { uri: "file:///cache/a.heic", name: "a.heic", size: 2000, mimeType: "image/heic", source: "photo" });
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Выберите PDF, JPG или PNG.");
    expect(screen.queryByTestId("payment-0-entry-1-slot-save")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-1-slot-file-name")).toBeNull();
    expect(screen.getByTestId("payment-0-entry-1-slot-attach")).toBeTruthy();
    expect(attempts).toHaveLength(0);
    expect(announceQueuedMock).toHaveBeenCalledWith("Выберите PDF, JPG или PNG.", { queue: true });
  });

  it("файл больше 25 МБ или пустой: отказ при выборе", async () => {
    const { transport } = center();
    const big = makeIo([ACK], [], { ...PHOTO, size: 26 * 1024 * 1024 });
    await renderPortal(<PaymentsScreen io={big.io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", big.io);
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Файл больше 25 МБ или пустой.");
    expect(screen.queryByTestId("payment-0-entry-1-slot-save")).toBeNull();
    expect(big.attempts).toHaveLength(0);
  });

  it("после отказа можно выбрать другой, подходящий файл: причина уходит", async () => {
    const { transport } = center();
    const { io, attempts } = makeIo();
    (io.pick as jest.Mock).mockResolvedValueOnce({ kind: "picked", file: { ...PHOTO, name: "a.heic", mimeType: "image/heic" } });
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toBeTruthy();
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    expect(await screen.findByTestId("payment-0-entry-1-slot-file-name")).toHaveTextContent("chek.jpg");
    expect(screen.queryByTestId("payment-0-entry-1-slot-error")).toBeNull();
    expect(attempts).toHaveLength(0);
  });

  it("отказ сервера (409 дубликат): текст по коду, файл остаётся для повтора, сообщения об успехе нет", async () => {
    const { transport } = center();
    const { io, attempts } = makeIo([{ status: 409, body: { error: "receipt_duplicate" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Этот чек уже отправлен.");
    expect(attempts).toHaveLength(1);
    expect(screen.getByTestId("payment-0-entry-1-slot-file-name")).toHaveTextContent("chek.jpg");
    expect(screen.queryByTestId("payment-0-entry-1-slot-sent")).toBeNull();
  });
});

describe("Оплата: «Добавить платёж» вместо «Чеков без платежа» (G33)", () => {
  async function open(over: Record<string, unknown> = {}, io = makeIo()) {
    const { transport, calls } = center(over);
    await renderPortal(<PaymentsScreen io={io.io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("payments-add"));
    return { ...io, calls };
  }

  it("кнопка раскрывает форму и закрывает её; сумма пуста, валюта первая из платежей, день сегодня, поле файла и подсказка", async () => {
    await open();
    const button = screen.getByTestId("payments-add");
    expect(button.props.accessibilityState).toMatchObject({ expanded: true });
    expect(screen.getByTestId("payment-add-amount").props.value).toBe("");
    expect(screen.getByTestId("payment-add-currency").props.value).toBe("USD");
    const [year, month, day] = todayInBishkek().split("-");
    expect(screen.getByTestId("payment-add-date").props.value).toBe(`${day}.${month}.${year}`);
    expect(screen.getByTestId("payment-add-pick")).toHaveTextContent("Приложить чек");
    // под выбором файла - только ограничение файла; пояснение «После сохранения чек уйдёт куратору на проверку» снято (01.12.2026)
    expect(screen.getByTestId("payment-add-hint")).toHaveTextContent("JPG, PNG или PDF, до 25 МБ.");
    expect(screen.queryByText(/После сохранения чек уйдёт куратору/u)).toBeNull();
    await fireEvent.press(button);
    expect(screen.queryByTestId("payment-add-form")).toBeNull();
    expect(screen.getByTestId("payments-add").props.accessibilityState).toMatchObject({ expanded: false });
  });

  it("«Отмена» закрывает форму без отправки", async () => {
    const { attempts } = await open();
    await fireEvent.press(screen.getByTestId("payment-add-cancel"));
    expect(screen.queryByTestId("payment-add-form")).toBeNull();
    expect(attempts).toHaveLength(0);
  });

  it("сумма, валюта, день и файл: отправка без платежа (payment_obligation_id пуст), день как «дд.мм.гггг», сообщение на месте формы", async () => {
    const io = makeIo();
    const { attempts, calls } = await open({}, io);
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "1 000,5");
    await fireEvent.changeText(screen.getByTestId("payment-add-currency"), "kgs");
    await fireEvent.changeText(screen.getByTestId("payment-add-date"), "10.11.2026");
    await choosePhoto("payment-add-pick", io.io);
    expect(await screen.findByTestId("payment-add-file-name")).toHaveTextContent("chek.jpg");
    await fireEvent.press(screen.getByTestId("payment-add-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(attempts[0]).toMatchObject({ mimeType: "image/jpeg", fields: { amount: "1000.50", currency: "KGS", paidOn: "2026-11-10", obligationId: null } });
    expect(await screen.findByTestId("payment-add-sent")).toHaveTextContent(RECEIPT_SENT);
    expect(screen.queryByTestId("payment-add-form")).toBeNull();
    expect(announceMock).toHaveBeenCalledWith(RECEIPT_SENT);
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(1));
    // кнопка заголовка закрывает сообщение; новое открытие - чистая форма
    await fireEvent.press(screen.getByTestId("payments-add"));
    await fireEvent.press(screen.getByTestId("payments-add"));
    expect(screen.getByTestId("payment-add-amount").props.value).toBe("");
  });

  it("день «гггг-мм-дд» тоже принимается", async () => {
    const io = makeIo();
    const { attempts } = await open({}, io);
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "5");
    await fireEvent.changeText(screen.getByTestId("payment-add-date"), "2026-11-09");
    await choosePhoto("payment-add-pick", io.io);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.fields).toEqual({ amount: "5.00", currency: "USD", paidOn: "2026-11-09", obligationId: null });
  });

  it("проверки до отправки: без файла и суммы, валюта не из трёх букв (слова сайта), день в будущем; сеть не вызывается", async () => {
    const io = makeIo();
    const { attempts } = await open({}, io);
    await fireEvent.press(screen.getByTestId("payment-add-save"));
    expect(await screen.findByTestId("payment-add-error")).toHaveTextContent("Проверьте сумму, валюту, дату и файл.");
    await choosePhoto("payment-add-pick", io.io);
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await fireEvent.changeText(screen.getByTestId("payment-add-currency"), "us");
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    expect(await screen.findByTestId("payment-add-error")).toHaveTextContent("Проверьте сумму, валюту, дату и файл.");
    await fireEvent.changeText(screen.getByTestId("payment-add-currency"), "usd");
    await fireEvent.changeText(screen.getByTestId("payment-add-date"), "01.01.2999");
    await fireEvent.press(screen.getByTestId("payment-add-save"));
    expect(await screen.findByTestId("payment-add-error")).toHaveTextContent("Проверьте дату оплаты: она не может быть в будущем.");
    expect(attempts).toHaveLength(0);
  });

  it("отказ сервера: текст по коду, форма остаётся", async () => {
    const io = makeIo([{ status: 429, body: { error: "receipt_too_many" } }]);
    const { attempts } = await open({}, io);
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await choosePhoto("payment-add-pick", io.io);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    expect(await screen.findByTestId("payment-add-error")).toHaveTextContent("Слишком много чеков на проверке. Дождитесь решения куратора.");
    expect(attempts).toHaveLength(1);
    expect(screen.getByTestId("payment-add-form")).toBeTruthy();
    expect(screen.queryByTestId("payment-add-sent")).toBeNull();
  });

  it("валюты платежей и чеков - быстрые кнопки у поля валюты", async () => {
    const loose = paymentEntryRow({ entry_id: ENTRY_ID(70), currency: "KGS", amount_minor: 2500000 });
    await open({ unassigned: [loose] });
    expect(screen.getByTestId("payment-add-currency-USD").props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByTestId("payment-add-currency-KGS"));
    expect(screen.getByTestId("payment-add-currency").props.value).toBe("KGS");
    expect(screen.getByTestId("payment-add-currency-KGS").props.accessibilityState).toMatchObject({ selected: true });
  });

  it("одна валюта: быстрых кнопок нет, она уже стоит в поле", async () => {
    await open();
    expect(screen.getByTestId("payment-add-currency").props.value).toBe("USD");
    expect(screen.queryByTestId("payment-add-currency-USD")).toBeNull();
  });

  it("платежей и чеков нет: валюта по умолчанию - сом", async () => {
    await open({ dues: [], unassigned: [] });
    expect(screen.getByTestId("payment-add-currency").props.value).toBe("KGS");
  });
});

describe("Оплата: «Добавленные платежи» (чеки без платежа в графике)", () => {
  const loose = (n: number, over: Record<string, unknown> = {}) => paymentEntryRow({ entry_id: ENTRY_ID(n), amount_minor: 2500, ...over });

  it("отдельная группа под услугами: заголовок без строки-пояснения, статус, причина, «Заменить» у отклонённого", async () => {
    const { transport } = center({ unassigned: [loose(71, { status: "rejected", reject_reason: "Размыто", on_date: "2026-11-10" }), loose(72, { on_date: "2026-11-12" })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByText("Добавленные платежи")).toBeTruthy();
    expect(screen.queryByText("Куратор отнесёт их к нужному платежу.")).toBeNull();
    expect(screen.getByTestId("added-entry-0-date")).toHaveTextContent("10.11.2026");
    expect(screen.getByTestId("added-entry-0-status")).toHaveTextContent("Нужно исправить");
    expect(screen.getByTestId("added-entry-0-reason")).toHaveTextContent("Размыто");
    expect(screen.getByTestId("added-entry-0-slot-replace")).toBeTruthy();
    expect(screen.getByTestId("added-entry-1-status")).toHaveTextContent("На проверке");
    expect(screen.queryByTestId("added-entry-1-slot-replace")).toBeNull();
    expect(screen.queryByText("Чеки без платежа")).toBeNull();
  });

  it("«Заменить» у добавленного платежа: поля того же чека, платежа нет", async () => {
    const { transport } = center({ dues: [], unassigned: [loose(73, { status: "rejected", reject_reason: "Размыто", on_date: "2026-11-10", currency: "KGS", amount_minor: 150000 })] });
    const { io, attempts } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("added-entry-0-slot-replace", io);
    await fireEvent.press(await screen.findByTestId("added-entry-0-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.fields).toEqual({ amount: "1500.00", currency: "KGS", paidOn: "2026-11-10", obligationId: null });
  });
});

describe("Оплата: идущая отправка не обрывается (M1)", () => {
  const PAYMENT_KEY = ["portal", "user-test", "payment-center"] as const;

  /** Форма «Добавить платёж» заполнена, «Сохранить» нажато, отправка идёт (держится `hold`). */
  async function startAddPayment(io: ReturnType<typeof makeIo>, over: Record<string, unknown> = {}) {
    const { transport, calls } = center(over);
    const rendered = await renderPortal(<PaymentsScreen io={io.io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("payments-add"));
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await choosePhoto("payment-add-pick", io.io);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    await waitFor(() => expect(io.attempts).toHaveLength(1));
    return { ...rendered, calls };
  }

  it("пока идёт отправка из «Добавить платёж», кнопка в шапке и «Отмена» отключены; форма остаётся, отправка доходит до успеха, список перечитывается", async () => {
    const hold = gate();
    const io = makeIo([ACK], [], PHOTO, hold.promise);
    const { calls } = await startAddPayment(io);
    const toggle = screen.getByTestId("payments-add");
    expect(toggle.props.accessibilityState).toMatchObject({ disabled: true, expanded: true });
    expect(screen.getByTestId("payment-add-cancel").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(toggle);
    await fireEvent.press(screen.getByTestId("payment-add-cancel"));
    expect(screen.getByTestId("payment-add-form")).toBeTruthy();
    expect(io.attempts[0]?.signal.aborted).toBe(false);
    const before = paymentCenterCalls(calls);
    hold.open();
    expect(await screen.findByTestId("payment-add-sent")).toHaveTextContent(RECEIPT_SENT);
    expect(io.attempts[0]?.signal.aborted).toBe(false);
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(before));
    expect(screen.getByTestId("payments-add").props.accessibilityState).toMatchObject({ disabled: false });
  });

  it("отправка не удалась: кнопка в шапке снова работает, форму можно закрыть", async () => {
    const hold = gate();
    const io = makeIo([{ status: 409, body: { error: "receipt_duplicate" } }], [], PHOTO, hold.promise);
    await startAddPayment(io);
    expect(screen.getByTestId("payments-add").props.accessibilityState).toMatchObject({ disabled: true });
    hold.open();
    expect(await screen.findByTestId("payment-add-error")).toHaveTextContent("Этот чек уже отправлен.");
    await waitFor(() => expect(screen.getByTestId("payments-add").props.accessibilityState).toMatchObject({ disabled: false }));
    await fireEvent.press(screen.getByTestId("payments-add"));
    expect(screen.queryByTestId("payment-add-form")).toBeNull();
  });

  it("экран закрыт посреди отправки из «Добавить платёж»: отправка не обрывается, список помечается устаревшим", async () => {
    const hold = gate();
    const io = makeIo([ACK], [], PHOTO, hold.promise);
    const { unmount, client } = await startAddPayment(io);
    expect(client.getQueryState(PAYMENT_KEY)?.isInvalidated).toBe(false);
    await unmount();
    hold.open();
    await waitFor(() => expect(client.getQueryState(PAYMENT_KEY)?.isInvalidated).toBe(true));
    expect(io.attempts[0]?.signal.aborted).toBe(false);
  });

  it("то же у «Приложить чек» в строке: экран закрыт посреди отправки - отправка идёт до конца", async () => {
    const hold = gate();
    const io = makeIo([ACK], [], PHOTO, hold.promise);
    const { transport } = center();
    const { unmount, client } = await renderPortal(<PaymentsScreen io={io.io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io.io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(io.attempts).toHaveLength(1));
    await unmount();
    hold.open();
    await waitFor(() => expect(client.getQueryState(PAYMENT_KEY)?.isInvalidated).toBe(true));
    expect(io.attempts[0]?.signal.aborted).toBe(false);
  });

  it("строку заменили свежие данные посреди отправки: слот исчез, отправка не оборвана, после неё список перечитывается", async () => {
    const hold = gate();
    const io = makeIo([ACK], [], PHOTO, hold.promise);
    // свежие данные: остаток закрыт чеком, строки «Нет чека» (а с ней слота) больше нет
    const covering = paymentEntryRow({ entry_id: ENTRY_ID(80), amount_minor: 2000, on_date: "2026-11-24", filename: "other.jpg" });
    const { transport, calls } = changing({}, { dues: [paymentDueRow({ entries: [paymentEntryRow(), covering] })] });
    const { client } = await renderPortal(<PaymentsScreen io={io.io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io.io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(io.attempts).toHaveLength(1));
    await act(async () => {
      await client.refetchQueries({ queryKey: PAYMENT_KEY });
    });
    await waitFor(() => expect(screen.queryByTestId("payment-0-entry-1-slot-save")).toBeNull());
    expect(io.attempts[0]?.signal.aborted).toBe(false);
    const before = paymentCenterCalls(calls);
    hold.open();
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(before));
    expect(io.attempts[0]?.signal.aborted).toBe(false);
  });

  it("и у «Приложить чек» к принятой оплате: экран закрыт посреди отправки - не обрывается", async () => {
    const accepted = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: "d4444444-4444-4444-8444-444444444450", file_kind: null, file_id: null, filename: null });
    const hold = gate();
    const io = makeIo([ACK], [{ status: 201, body: { payment_receipt_file_id: RECEIPT_FILE_ID, original_filename: "chek.jpg" } }], PHOTO, hold.promise);
    const { transport } = center({ dues: [paymentDueRow({ entries: [accepted] })] });
    const { unmount, client } = await renderPortal(<PaymentsScreen io={io.io} />, testApi(transport));
    await choosePhoto("payment-0-entry-0-proof-attach", io.io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-0-proof-save"));
    await waitFor(() => expect(io.proofs).toHaveLength(1));
    await unmount();
    hold.open();
    await waitFor(() => expect(client.getQueryState(PAYMENT_KEY)?.isInvalidated).toBe(true));
    expect(io.proofs[0]?.signal.aborted).toBe(false);
  });
});

describe("Оплата: повтор после полуночи по Бишкеку уходит с тем же ключом и телом (L1)", () => {
  // 25.11.2026 23:59 в Бишкеке = 17:59 UTC; через две минуты в Бишкеке уже 26.11
  const BEFORE_MIDNIGHT = Date.UTC(2026, 10, 25, 17, 59, 0);
  const AFTER_MIDNIGHT = Date.UTC(2026, 10, 25, 18, 1, 0);
  const NETWORK_DOWN = new Error("network down");

  it("чек у строки: обрыв сети (исход неизвестен), полночь, «Сохранить» ещё раз - тот же Idempotency-Key и те же поля", async () => {
    jest.useFakeTimers({ now: BEFORE_MIDNIGHT });
    const { transport } = center();
    const { io, attempts } = makeIo([NETWORK_DOWN, ACK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Не получилось отправить чек. Проверьте соединение и попробуйте ещё раз.");
    jest.setSystemTime(AFTER_MIDNIGHT);
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[0]?.fields.paidOn).toBe("2026-11-25");
    expect(attempts[1]?.fields).toEqual(attempts[0]?.fields);
    expect(attempts[1]?.idempotencyKey).toBe(attempts[0]?.idempotencyKey);
    expect(await screen.findByTestId("payment-0-entry-1-slot-sent")).toBeTruthy();
  });

  it("другой файл после полуночи - уже другая попытка: день новый, ключ новый", async () => {
    jest.useFakeTimers({ now: BEFORE_MIDNIGHT });
    const { transport } = center();
    const { io, attempts } = makeIo([NETWORK_DOWN, ACK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    jest.setSystemTime(AFTER_MIDNIGHT);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-file-clear"));
    (io.pick as jest.Mock).mockResolvedValueOnce({ kind: "picked", file: { ...PHOTO, uri: "file:///cache/second.jpg", name: "second.jpg" } });
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[1]?.fields.paidOn).toBe("2026-11-26");
    expect(attempts[1]?.idempotencyKey).not.toBe(attempts[0]?.idempotencyKey);
  });

  it("«Добавить платёж»: день подставлен при открытии формы и дальше не меняется сам - повтор после полуночи с тем же ключом и телом", async () => {
    jest.useFakeTimers({ now: BEFORE_MIDNIGHT });
    const { transport } = center();
    const { io, attempts } = makeIo([NETWORK_DOWN, ACK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("payments-add"));
    expect(screen.getByTestId("payment-add-date").props.value).toBe("25.11.2026");
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await choosePhoto("payment-add-pick", io, true);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(await screen.findByTestId("payment-add-error")).toBeTruthy();
    jest.setSystemTime(AFTER_MIDNIGHT);
    await fireEvent.press(screen.getByTestId("payment-add-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[0]?.fields.paidOn).toBe("2026-11-25");
    expect(attempts[1]?.fields).toEqual(attempts[0]?.fields);
    expect(attempts[1]?.idempotencyKey).toBe(attempts[0]?.idempotencyKey);
  });
});

describe("Оплата: день чека у строки - сегодня на момент «Сохранить», как на сайте (N1)", () => {
  const BEFORE = Date.UTC(2026, 10, 25, 17, 0, 0); // 25.11, 23:00 в Бишкеке
  const AFTER = Date.UTC(2026, 10, 25, 18, 30, 0); // 26.11, 00:30 в Бишкеке

  it("файл выбран до полуночи, «Сохранить» нажато после: день - день нажатия, а не день выбора файла", async () => {
    jest.useFakeTimers({ now: BEFORE });
    const { transport } = center();
    const { io, attempts } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    jest.setSystemTime(AFTER);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(attempts[0]?.fields.paidOn).toBe("2026-11-26");
  });

  it("повтор после обрыва сети держит момент первого нажатия: день и ключ те же, хотя наступила полночь", async () => {
    jest.useFakeTimers({ now: BEFORE });
    const { transport } = center();
    const { io, attempts } = makeIo([new Error("network down"), ACK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toBeTruthy();
    jest.setSystemTime(AFTER);
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[0]?.fields.paidOn).toBe("2026-11-25");
    expect(attempts[1]?.fields).toEqual(attempts[0]?.fields);
    expect(attempts[1]?.idempotencyKey).toBe(attempts[0]?.idempotencyKey);
  });

  it("после окончательного отказа (ключ освобождён) следующее «Сохранить» - новая отправка: сегодняшний день и новый ключ", async () => {
    jest.useFakeTimers({ now: BEFORE });
    const { transport } = center();
    const { io, attempts } = makeIo([{ status: 409, body: { error: "receipt_duplicate" } }, ACK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Этот чек уже отправлен.");
    jest.setSystemTime(AFTER);
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    expect(attempts[0]?.fields.paidOn).toBe("2026-11-25");
    expect(attempts[1]?.fields.paidOn).toBe("2026-11-26");
    expect(attempts[1]?.idempotencyKey).not.toBe(attempts[0]?.idempotencyKey);
  });
});

describe("Оплата: отправка студента А не уходит с сессией студента Б (L-A)", () => {
  /**
   * Устройство со сменой студента. `device.user` - кто вошёл сейчас (единственный клиент Supabase на телефоне); токены берутся у
   * вошедшего, как в `(app)/_layout.tsx`. Отправка настоящая по устройству запроса: токен и один повтор после 401 (`sendWithRefresh`);
   * первый запрос висит, пока тест не ответит на него, повтор принимается сразу.
   */
  function twoStudentsDevice() {
    const device: { user: string | null } = { user: "user-A" };
    const posted: { bearer: string; file: string; obligation: string | null }[] = [];
    const first: ((response: ReceiptResponse) => void)[] = [];
    const post = (token: string, file: string, obligation: string | null) => {
      posted.push({ bearer: token, file, obligation });
      return posted.length === 1 ? new Promise<ReceiptResponse>((resolve) => first.push(resolve)) : Promise.resolve(ACK);
    };
    const io: PaymentsIo = {
      ...makeIo().io,
      liveUserId: async () => device.user,
      createReceiptSend: (_url, getToken, refreshToken) => (attempt) => sendWithRefresh((token) => post(token, attempt.file.name, attempt.fields.obligationId), getToken, refreshToken),
      createProofSend: (_url, getToken, refreshToken) => (attempt) => sendWithRefresh((token) => post(token, attempt.file.name, null), getToken, refreshToken),
    };
    const api = { userKey: "user-A", getAccessToken: async () => (device.user ? `token-${device.user}` : null), refreshAccessToken: async () => (device.user ? `renewed-${device.user}` : null) };
    return { device, posted, io, api, answerFirst: (response: ReceiptResponse) => first[0]?.(response) };
  }
  const later = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

  async function startAddPayment(s: ReturnType<typeof twoStudentsDevice>) {
    const { transport } = center();
    const view = await renderPortal(<PaymentsScreen io={s.io} />, testApi(transport, s.api));
    await fireEvent.press(await screen.findByTestId("payments-add"));
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await choosePhoto("payment-add-pick", s.io);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    await waitFor(() => expect(s.posted).toHaveLength(1));
    return view;
  }

  it("«Добавить платёж» (платежа нет, сервер не отличил бы чужой файл): А вышел, вошёл Б, 401 пришёл позже - повторного запроса нет", async () => {
    const s = twoStudentsDevice();
    const view = await startAddPayment(s);
    expect(s.posted[0]).toMatchObject({ bearer: "token-user-A", file: "chek.jpg", obligation: null });
    await view.unmount(); // А вышел
    s.device.user = "user-B"; // вошёл Б: живая сессия на устройстве теперь его
    s.answerFirst({ status: 401, body: null });
    await later();
    expect(s.posted).toHaveLength(1);
    expect(s.posted.some((request) => request.bearer.includes("user-B"))).toBe(false);
  });

  it("чек у строки: то же самое", async () => {
    const s = twoStudentsDevice();
    const { transport } = center();
    const view = await renderPortal(<PaymentsScreen io={s.io} />, testApi(transport, s.api));
    await choosePhoto("payment-0-entry-1-slot-attach", s.io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(s.posted).toHaveLength(1));
    expect(s.posted[0]).toMatchObject({ bearer: "token-user-A", obligation: OBLIGATION_ID });
    await view.unmount();
    s.device.user = "user-B";
    s.answerFirst({ status: 401, body: null });
    await later();
    expect(s.posted).toHaveLength(1);
  });

  it("чек к принятой оплате: то же самое", async () => {
    const s = twoStudentsDevice();
    const accepted = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: "d4444444-4444-4444-8444-444444444450", file_kind: null, file_id: null, filename: null });
    const { transport } = center({ dues: [paymentDueRow({ entries: [accepted] })] });
    const view = await renderPortal(<PaymentsScreen io={s.io} />, testApi(transport, s.api));
    await choosePhoto("payment-0-entry-0-proof-attach", s.io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-0-proof-save"));
    await waitFor(() => expect(s.posted).toHaveLength(1));
    await view.unmount();
    s.device.user = "user-B";
    s.answerFirst({ status: 401, body: null });
    await later();
    expect(s.posted).toHaveLength(1);
  });

  it("никто не вошёл (А вышел, Б ещё не вошёл): отправка тоже не повторяется", async () => {
    const s = twoStudentsDevice();
    const view = await startAddPayment(s);
    await view.unmount();
    s.device.user = null;
    s.answerFirst({ status: 401, body: null });
    await later();
    expect(s.posted).toHaveLength(1);
  });

  it("контроль: А остался в кабинете - на 401 сессия обновляется и отправка повторяется со свежим токеном А, успех виден", async () => {
    const s = twoStudentsDevice();
    await startAddPayment(s);
    s.answerFirst({ status: 401, body: null });
    expect(await screen.findByTestId("payment-add-sent")).toHaveTextContent(RECEIPT_SENT);
    expect(s.posted.map((request) => request.bearer)).toEqual(["token-user-A", "renewed-user-A"]);
  });
});

describe("Оплата: отказы слышит читалка (L2)", () => {
  const DUPLICATE = "Этот чек уже отправлен.";

  it("чек у строки: отказ сервера показан под кнопкой и объявлен в очереди за речью читалки", async () => {
    const { transport } = center();
    const { io } = makeIo([{ status: 409, body: { error: "receipt_duplicate" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent(DUPLICATE);
    await waitFor(() => expect(announceQueuedMock).toHaveBeenCalledWith(DUPLICATE, { queue: true }));
    expect(spoken().filter((text) => text === DUPLICATE)).toHaveLength(1);
  });

  it("«Добавить платёж»: и проверка до отправки, и отказ сервера объявляются", async () => {
    const { transport } = center();
    const { io } = makeIo([{ status: 429, body: { error: "receipt_too_many" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("payments-add"));
    await fireEvent.press(screen.getByTestId("payment-add-save"));
    await waitFor(() => expect(spoken()).toContain("Проверьте сумму, валюту, дату и файл."));
    await fireEvent.changeText(screen.getByTestId("payment-add-amount"), "10");
    await choosePhoto("payment-add-pick", io);
    await fireEvent.press(await screen.findByTestId("payment-add-save"));
    await waitFor(() => expect(spoken()).toContain("Слишком много чеков на проверке. Дождитесь решения куратора."));
  });

  it("чек к принятой оплате: отказ объявляется", async () => {
    const accepted = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: "d4444444-4444-4444-8444-444444444450", file_kind: null, file_id: null, filename: null });
    const { transport } = center({ dues: [paymentDueRow({ entries: [accepted] })] });
    const { io } = makeIo([ACK], [{ status: 413, body: { error: "file_too_large" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-0-proof-attach", io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-0-proof-save"));
    expect(await screen.findByTestId("payment-0-entry-0-proof-error")).toHaveTextContent("Файл больше 25 МБ или пустой.");
    await waitFor(() => expect(spoken()).toContain("Файл больше 25 МБ или пустой."));
  });

  it("нет доступа к камере и сбой выбора файла: причина объявляется", async () => {
    const { transport } = center();
    const denied = makeIo([ACK], [], PHOTO, undefined, { kind: "denied", canAskAgain: false });
    await renderPortal(<PaymentsScreen io={denied.io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", denied.io);
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toHaveTextContent("Нет доступа к камере. Разрешите его в настройках телефона.");
    await waitFor(() => expect(spoken()).toContain("Нет доступа к камере. Разрешите его в настройках телефона."));
  });

  it("тот же отказ во второй раз объявляется снова: между отправками причина пропадает", async () => {
    jest.useFakeTimers({ now: Date.UTC(2026, 10, 25, 10, 0, 0) });
    const { transport } = center();
    const { io, attempts } = makeIo([{ status: 409, body: { error: "receipt_duplicate" } }, { status: 409, body: { error: "receipt_duplicate" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await choosePhoto("payment-0-entry-1-slot-attach", io, true);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(1));
    expect(await screen.findByTestId("payment-0-entry-1-slot-error")).toBeTruthy();
    // окно «то же сообщение подряд» у `announce` - 0,8 с; настоящий повтор студента позже
    jest.setSystemTime(Date.UTC(2026, 10, 25, 10, 0, 5));
    await fireEvent.press(screen.getByTestId("payment-0-entry-1-slot-save"));
    await waitFor(() => expect(attempts).toHaveLength(2));
    await waitFor(() => expect(spoken().filter((text) => text === DUPLICATE)).toHaveLength(2));
  });
});

describe("Оплата: полоса для читалки не округляет вверх (L4)", () => {
  it("оплачено 99,7 %, остаток открыт: читалка слышит 99, а не 100", async () => {
    const { transport } = center({ dues: [paymentDueRow({ amount_minor: 100000, paid_minor: 99700, outstanding_minor: 300, entries: [] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const bar = await screen.findByTestId("payment-0-bar");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 100, now: 99 });
    expect(parseFloat(screen.getByTestId("payment-0-bar-paid").props.style.width)).toBeCloseTo(99.7);
  });

  it("оплачено целиком: 100", async () => {
    const { transport } = center({ dues: [paymentDueRow({ amount_minor: 100000, paid_minor: 100000, outstanding_minor: 0, derived_status: "paid", entries: [] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect((await screen.findByTestId("payment-0-bar")).props.accessibilityValue).toEqual({ min: 0, max: 100, now: 100 });
  });
});

describe("Оплата: «Как оплатить»", () => {
  it("нет реквизитов: блока нет", async () => {
    const { transport } = center({ details: null });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByText("Услуги EVO");
    expect(screen.queryByText("Как оплатить")).toBeNull();
    expect(screen.queryByTestId("how-to-pay")).toBeNull();
  });

  it("реквизиты с QR: текст и картинка из локального файла; QR качается как payment_details_qr", async () => {
    const details = { text: "Реквизиты: тестовый счёт 000", has_qr: true, qr_id: QR_ID, updated_at: "2026-11-01T08:00:00+00:00" };
    const { transport } = center({ details });
    const { io, downloads } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    expect(await screen.findByText("Как оплатить")).toBeTruthy();
    expect(screen.getByTestId("how-to-pay-text")).toHaveTextContent("Реквизиты: тестовый счёт 000");
    const qr = await screen.findByTestId("how-to-pay-qr");
    expect(qr.props.accessibilityLabel).toBe("QR-код для оплаты");
    expect(downloads).toEqual([`https://portal.example.test/api/portal/case-files/payment_details_qr/${QR_ID}/download`]);
  });

  it("реквизиты без QR: только текст, QR не качается", async () => {
    const details = { text: "Только текст", has_qr: false, qr_id: null, updated_at: "2026-11-01T08:00:00+00:00" };
    const { transport } = center({ details });
    const { io, downloads } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    expect(await screen.findByText("Только текст")).toBeTruthy();
    expect(screen.queryByTestId("how-to-pay-qr")).toBeNull();
    expect(downloads).toHaveLength(0);
  });
});

const BANK_TEXT = "Банк: KICB (Kyrgyz Commercial Bank)\nПолучатель: Test Recipient\nТелефон: +996 700 000 000\nСчёт: 0000 0000";
const withQr = { text: BANK_TEXT, has_qr: true, qr_id: QR_ID, updated_at: "2026-11-01T08:00:00+00:00" };

describe("Оплата: «Как оплатить» как на сайте (#1476)", () => {
  it("поля банк, получатель, телефон, сумма и остальной текст; сумма - остаток транша и срок", async () => {
    const { transport } = center({ details: withQr });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByText("Как оплатить")).toBeTruthy();
    expect(screen.getByTestId("how-to-pay-bank-value")).toHaveTextContent("KICB (Kyrgyz Commercial Bank)");
    expect(screen.getByTestId("how-to-pay-recipient-value")).toHaveTextContent("Test Recipient");
    expect(screen.getByTestId("how-to-pay-phone-value")).toHaveTextContent("+996 700 000 000");
    // остаток 60 USD минус чек на 40 на проверке = 20 к оплате; «до 01.12.2026»
    expect(screen.getByTestId("how-to-pay-amount-value").props.children).toContain("20");
    expect(screen.getByText("до 01.12.2026")).toBeTruthy();
    expect(screen.getByTestId("how-to-pay-text")).toHaveTextContent("Счёт: 0000 0000");
    expect(screen.getByText("Сумма к оплате")).toBeTruthy();
    // строки-пояснения под QR больше нет (владелец 01.12.2026): кнопка чека стоит в строке платежа
    expect(screen.queryByText(/Приложите чек к платежу/u)).toBeNull();
  });

  it("«Скопировать»: телефон без пробелов, сумма числом; подтверждение «Скопировано»", async () => {
    const { transport } = center({ details: withQr });
    const { io, copied } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("how-to-pay-phone-copy"));
    await waitFor(() => expect(copied).toEqual(["+996700000000"]));
    expect(await screen.findByTestId("how-to-pay-phone-feedback")).toHaveTextContent("Скопировано");
    await fireEvent.press(screen.getByTestId("how-to-pay-amount-copy"));
    await waitFor(() => expect(copied).toEqual(["+996700000000", "20"]));
    await fireEvent.press(screen.getByTestId("how-to-pay-bank-copy"));
    await waitFor(() => expect(copied[2]).toBe("KICB (Kyrgyz Commercial Bank)"));
    expect(screen.getByTestId("how-to-pay-bank-copy").props.accessibilityLabel).toBe("Скопировать банк");
  });

  it("система не дала записать в буфер: «Не удалось скопировать»", async () => {
    const { transport } = center({ details: withQr });
    const { io, copyResult } = makeIo();
    copyResult.ok = false;
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("how-to-pay-recipient-copy"));
    expect(await screen.findByTestId("how-to-pay-recipient-feedback")).toHaveTextContent("Не удалось скопировать");
  });

  it("крупный QR: подпись банка, «Скачать QR» открывает файл, «На весь экран» открывает окно с большим QR", async () => {
    const { transport } = center({ details: withQr });
    const { io, opened } = makeIo();
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    const qr = await screen.findByTestId("how-to-pay-qr");
    expect(qr.props.style.width).toBeGreaterThanOrEqual(220);
    expect(screen.getByTestId("how-to-pay-qr-brand")).toHaveTextContent("KICB");
    await fireEvent.press(screen.getByTestId("how-to-pay-qr-download"));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(opened[0]).toMatch(/payment-qr/);
    expect(screen.queryByTestId("how-to-pay-qr-large")).toBeNull();
    await fireEvent.press(screen.getByTestId("how-to-pay-qr-full"));
    expect(await screen.findByTestId("how-to-pay-qr-large")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("how-to-pay-qr-close"));
    await waitFor(() => expect(screen.queryByTestId("how-to-pay-qr-large")).toBeNull());
  });

  it("всё оплачено: строки «Сумма к оплате» нет", async () => {
    const paid = paymentDueRow({ paid_minor: 10000, outstanding_minor: 0, derived_status: "paid", entries: [] });
    const { transport } = center({ details: withQr, dues: [paid] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByText("Как оплатить");
    expect(screen.queryByTestId("how-to-pay-amount")).toBeNull();
    expect(screen.getByTestId("how-to-pay-bank")).toBeTruthy();
  });
});

describe("Оплата: чек к уже принятой оплате (#1458) и «Чек приложен» (G34)", () => {
  const ACCEPTED_ID = "d4444444-4444-4444-8444-444444444450";
  const acceptedNoFile = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: ACCEPTED_ID, file_kind: null, file_id: null, filename: null });
  const PROOF_OK: ReceiptResponse = { status: 201, body: { payment_receipt_file_id: RECEIPT_FILE_ID, original_filename: "chek.jpg" } };
  const dueWithProof = (entries: unknown[]) => ({ dues: [paymentDueRow({ entries })] });
  const attachedFile = { file_kind: "receipt", file_id: RECEIPT_FILE_ID, filename: "from-data.jpg" };

  async function saveProof(io: PaymentsIo) {
    await choosePhoto("payment-0-entry-0-proof-attach", io);
    expect(await screen.findByTestId("payment-0-entry-0-proof-file-name")).toHaveTextContent("chek.jpg");
    await fireEvent.press(screen.getByTestId("payment-0-entry-0-proof-save"));
  }

  it("кнопка только у принятой оплаты без файла и только при canUpload", async () => {
    const withFile = paymentEntryRow({ kind: "payment", status: "accepted", entry_id: "d4444444-4444-4444-8444-444444444451", file_kind: "receipt" });
    const review = paymentEntryRow({ kind: "receipt", status: "review", entry_id: "d4444444-4444-4444-8444-444444444452" });
    const { transport } = center(dueWithProof([acceptedNoFile, withFile, review]));
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const attach = await screen.findByTestId("payment-0-entry-0-proof-attach");
    expect(attach.props.accessibilityLabel).toMatch(/^Приложить чек: 03\.11\.2026, .*40/);
    expect(screen.queryByTestId("payment-0-entry-1-proof-attach")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-2-proof-attach")).toBeNull();
  });

  it("canUpload=false: кнопки нет", async () => {
    const { transport } = center({ can_upload: false, ...dueWithProof([acceptedNoFile]) });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId("payment-0-entry-0");
    expect(screen.queryByTestId("payment-0-entry-0-proof-attach")).toBeNull();
  });

  it("выбрать файл и «Сохранить»: POST с id оплаты и ключом повтора, затем ссылка на сохранённый файл и «Чек приложен», данные перечитаны", async () => {
    const { transport, calls } = center(dueWithProof([acceptedNoFile]));
    const { io, proofs } = makeIo([ACK], [PROOF_OK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    expect(await screen.findByTestId("payment-0-entry-0-proof-sent")).toHaveTextContent("Чек приложен");
    expect(screen.getByTestId("payment-0-entry-0-open")).toHaveTextContent("chek.jpg");
    expect(proofs).toHaveLength(1);
    expect(proofs[0]).toMatchObject({ paymentEventId: ACCEPTED_ID, mimeType: "image/jpeg" });
    expect(proofs[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(announceMock).toHaveBeenCalledWith("Чек приложен");
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(1));
  });

  it("ссылка ведёт на файл оплаты: case-files/receipt/{id}/download", async () => {
    const { transport } = center(dueWithProof([acceptedNoFile]));
    const { io, downloads, opened } = makeIo([ACK], [PROOF_OK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    await fireEvent.press(await screen.findByTestId("payment-0-entry-0-open"));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(downloads).toEqual([`https://portal.example.test/api/portal/case-files/receipt/${RECEIPT_FILE_ID}/download`]);
  });

  it("G34: перечитанные данные уже дали записи файл, слот исчез, а «Чек приложен» и ссылка остаются, пока страница открыта", async () => {
    const { transport, calls } = changing(dueWithProof([acceptedNoFile]), dueWithProof([{ ...acceptedNoFile, ...attachedFile }]));
    const { io } = makeIo([ACK], [PROOF_OK]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    await waitFor(() => expect(paymentCenterCalls(calls)).toBeGreaterThan(1));
    // ссылка теперь из данных (имя из ответа списка), слота «Приложить чек» нет, подтверждение на месте
    await waitFor(() => expect(screen.getByTestId("payment-0-entry-0-open")).toHaveTextContent("from-data.jpg"));
    expect(screen.queryByTestId("payment-0-entry-0-proof-attach")).toBeNull();
    expect(screen.getByTestId("payment-0-entry-0-proof-sent")).toHaveTextContent("Чек приложен");
  });

  it("ответ сервера не той формы: «Чек приложен» без ссылки, ссылка приходит с перечитанными данными", async () => {
    const { transport } = changing(dueWithProof([acceptedNoFile]), dueWithProof([{ ...acceptedNoFile, ...attachedFile }]));
    const { io } = makeIo([ACK], [{ status: 200, body: { unexpected: true } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    expect(await screen.findByTestId("payment-0-entry-0-proof-sent")).toHaveTextContent("Чек приложен");
    await waitFor(() => expect(screen.getByTestId("payment-0-entry-0-open")).toHaveTextContent("from-data.jpg"));
  });

  it("файл к оплате уже приложен (409 proof_exists): «Чек приложен» не говорится, строка просто обновляется и показывает файл", async () => {
    const { transport } = changing(dueWithProof([acceptedNoFile]), dueWithProof([{ ...acceptedNoFile, ...attachedFile }]));
    const { io } = makeIo([ACK], [{ status: 409, body: { error: "proof_exists" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    await waitFor(() => expect(screen.getByTestId("payment-0-entry-0-open")).toHaveTextContent("from-data.jpg"));
    expect(screen.queryByTestId("payment-0-entry-0-proof-sent")).toBeNull();
    expect(screen.queryByTestId("payment-0-entry-0-proof-attach")).toBeNull();
    expect(announceMock).not.toHaveBeenCalledWith("Чек приложен");
  });

  it("сервер отказал: понятная строка без текста ответа", async () => {
    const { transport } = center(dueWithProof([acceptedNoFile]));
    const { io } = makeIo([ACK], [{ status: 413, body: { error: "file_too_large" } }]);
    await renderPortal(<PaymentsScreen io={io} />, testApi(transport));
    await saveProof(io);
    expect(await screen.findByTestId("payment-0-entry-0-proof-error")).toHaveTextContent("Файл больше 25 МБ или пустой.");
    expect(screen.queryByTestId("payment-0-entry-0-proof-sent")).toBeNull();
  });
});

describe("Оплата: пусто, сбой, права", () => {
  it("пусто: объяснение, «Написать куратору» ведёт в чат, «Добавить платёж» доступен", async () => {
    const { transport } = center({ dues: [], unassigned: [] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByText("Платежей пока нет")).toBeTruthy();
    expect(screen.getByText("Если вам сказали оплатить, напишите куратору.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("payments-write-evo"));
    expect(navigate).toHaveBeenCalledWith("/messages/chat");
    await fireEvent.press(screen.getByTestId("payments-add"));
    expect(screen.getByTestId("payment-add-form")).toBeTruthy();
    expect(screen.queryByTestId("receipt-attach-loose")).toBeNull();
  });

  it("пусто без права загрузки: только объяснение и «Написать куратору»", async () => {
    const { transport } = center({ dues: [], unassigned: [], can_upload: false });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByText("Платежей пока нет")).toBeTruthy();
    expect(screen.queryByTestId("payments-add")).toBeNull();
    expect(screen.getByTestId("payments-write-evo")).toBeTruthy();
  });

  it("список не пуст: «Написать куратору» внизу страницы", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("payments-write-evo"));
    expect(navigate).toHaveBeenCalledWith("/messages/chat");
  });

  it("сбой чтения: плашка с повтором", async () => {
    const bad = fakeTransport({ student_portal_payment_center_v1: failure(null, 503) });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(bad.transport));
    expect(await screen.findByTestId("payments-error")).toBeTruthy();
    expect(screen.getByText("Не удалось загрузить платежи. Обновите страницу чуть позже.")).toBeTruthy();
  });

  it("чужая форма ответа тоже сбой чтения", async () => {
    const wrong = fakeTransport({ student_portal_payment_center_v1: { dues: [] } });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(wrong.transport));
    expect(await screen.findByTestId("payments-error")).toBeTruthy();
  });
});

describe("Оплата: новый вид (01.12.2026, как «Профиль» и «Учёба»)", () => {
  it("крупный заголовок 30 pt; услуга - белая карточка без рамки со скруглением 20; название услуги ступенью ниже заголовка раздела", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const card = await screen.findByTestId("payment-0");
    expect(flat(screen.getByTestId("title-payments"))).toMatchObject({ fontSize: 30, fontFamily: "GolosText-Bold" });
    expect(flat(card)).toMatchObject({ backgroundColor: lightTokens.surface, borderRadius: 20 });
    expect(flat(card).borderWidth).toBeUndefined();
    expect(flat(screen.getByTestId("payment-0-title"))).toMatchObject({ fontSize: 17, fontFamily: "GolosText-Bold" });
    expect(flat(screen.getByText("Платежи"))).toMatchObject({ fontSize: 19, fontFamily: "GolosText-Bold" });
  });

  it("сводка строками «подпись - сумма», полоса видом ProgressLine: 8 pt, зачтённое цветом текста, на проверке серым", async () => {
    const { transport } = center();
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const bar = await screen.findByTestId("payment-0-bar");
    expect(flat(bar)).toMatchObject({ height: 8, borderRadius: 4, backgroundColor: lightTokens.line });
    expect(flat(screen.getByTestId("payment-0-bar-paid")).backgroundColor).toBe(lightTokens.text);
    expect(flat(screen.getByTestId("payment-0-bar-review")).backgroundColor).toBe(lightTokens.text2);
    // суммы сводки - не плитки в ряд, а строки: «К оплате» и сумма в одной строке, сумма на проверке под «Оплачено»
    for (const key of ["toPay", "paid", "outstanding"]) expect(flat(screen.getByTestId(`amount-${key}-0`))).toMatchObject({ fontSize: 16, fontFamily: "JetBrainsMono-Bold" });
    expect(flat(screen.getByTestId("amount-paid-aside-0")).textAlign).toBe("right");
  });

  it("состояния словом: «Принято» зелёным чипом, «Нужно исправить» и «просрочено» - красным словом на мягком красном; остальное серым", async () => {
    const accepted = paymentEntryRow({ status: "accepted", kind: "payment", entry_id: ENTRY_ID(90), file_kind: "receipt" });
    const rejected = paymentEntryRow({ status: "rejected", reject_reason: "Не видна сумма", entry_id: ENTRY_ID(91), on_date: "2026-11-04" });
    const { transport } = center({ dues: [paymentDueRow({ overdue: true, derived_status: "overdue", entries: [accepted, rejected] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("payment-0-entry-0-status-tint")).toBeTruthy();
    for (const id of ["payment-0-entry-1-status", "payment-0-entry-2-overdue"]) {
      const chip = screen.getByTestId(id);
      expect(flat(chip).backgroundColor).toBe(lightTokens.accentSoft);
      expect(flat(within(chip).getByText(/Нужно исправить|просрочено/u)).color).toBe(lightTokens.error);
    }
    expect(flat(screen.getByTestId("payment-0-entry-2-status")).backgroundColor).toBe(lightTokens.bg);
    expect(screen.getByTestId("payment-0-entry-2-status")).toHaveTextContent("Нет чека");
  });

  it("кнопки без красного: «Добавить платёж» белая на сером фоне, «Приложить чек» и файл чека серые на карточке, «Скопировать» серым кругом", async () => {
    const { transport } = center({ details: withQr });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId("payment-0-entry-1-slot-attach");
    expect(flat(screen.getByTestId("payments-add"))).toMatchObject({ backgroundColor: lightTokens.surface, borderRadius: 14, minHeight: 44 });
    expect(flat(screen.getByTestId("payment-0-entry-1-slot-attach"))).toMatchObject({ backgroundColor: lightTokens.bg, borderRadius: 14, minHeight: 44 });
    expect(flat(screen.getByTestId("payment-0-entry-0-open"))).toMatchObject({ backgroundColor: lightTokens.bg, minHeight: 44 });
    expect(flat(screen.getByTestId("how-to-pay-phone-copy"))).toMatchObject({ backgroundColor: lightTokens.bg, width: 44, height: 44 });
  });

  it("«Как оплатить»: просроченная сумма - красным словом; QR на белой плашке (белой и в тёмной теме)", async () => {
    const { transport } = center({ details: withQr, dues: [paymentDueRow({ overdue: true, derived_status: "overdue", entries: [] })] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    expect(flat(await screen.findByText("просрочено, срок был 01.12.2026")).color).toBe(lightTokens.error);
    expect(flat(await screen.findByTestId("how-to-pay-qr-plate")).backgroundColor).toBe(lightTokens.photoPaper);
  });

  it("«Написать куратору» - строка-переход внизу страницы, и в пустом списке тоже", async () => {
    const { transport } = center({ dues: [], unassigned: [] });
    await renderPortal(<PaymentsScreen io={makeIo().io} />, testApi(transport));
    const row = await screen.findByTestId("payments-write-evo");
    expect(row.props.accessibilityRole).toBe("button");
    expect(row).toHaveAccessibleName("Написать куратору");
  });
});
