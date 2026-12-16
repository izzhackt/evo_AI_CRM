import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import type { DocumentsIo } from "@/features/documents/io";
import type { UploadAttempt, UploadResponse } from "@/features/documents/upload-controller";
import { DocumentsScreen } from "@/features/documents/DocumentsScreen";
import { CASE_FILE_ROW, DOCUMENT_ROW_CORRECTION, DOCUMENT_ROW_EMPTY, FILE_ID, SLOT_ID, VERSION_ID } from "@/test-fixtures/rpc-rows";
import { renderPortal, testApi } from "@/test-fixtures/render";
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

const navigate = router.navigate as jest.Mock;
const SLOT_2 = "44444444-4444-4444-8444-444444444445";
const SLOT_3 = "44444444-4444-4444-8444-444444444446";
const APPROVED = { ...DOCUMENT_ROW_CORRECTION, document_slot_id: SLOT_2, requirement_label: "Фото", slot_status: "approved", review_decision: "approved", rework_reason: null, instructions: null, deadline: null };
const receipt = { document: { documentSlotId: SLOT_ID, documentVersionId: VERSION_ID, versionNumber: 3, originalFilename: "new.pdf", declaredMimeType: "application/pdf", byteSize: 1000 } };

function makeIo(over: Partial<DocumentsIo> = {}, responses: UploadResponse[] = [{ status: 201, body: receipt }]) {
  const attempts: UploadAttempt[] = [];
  const opened: string[] = [];
  const io: DocumentsIo = {
    pick: jest.fn(async () => ({ kind: "picked" as const, file: { uri: "file:///cache/new.pdf", name: "new.pdf", size: 1000, mimeType: "application/pdf", source: "file" as const } })),
    createUploadSend: () => async (attempt) => {
      attempts.push(attempt);
      return responses.shift() ?? { status: 503, body: null };
    },
    createDownloadDeps: () => ({
      baseUrl: "https://portal.example.test",
      getToken: async () => "t",
      fetchImpl: async () => ({ status: 200, ok: true, headers: new Headers({ "content-type": "application/pdf" }), arrayBuffer: async () => new Uint8Array([1]).buffer }),
      writeFile: async (name) => `file:///cache/${name}`,
    }),
    openLocalFile: jest.fn(async (uri: string) => void opened.push(uri)),
    ...over,
  };
  return { io, attempts, opened };
}

const handlers = (docs: unknown[], files: unknown[] = []) => ({ student_portal_documents: docs, student_portal_case_files_v1: files });

beforeEach(() => navigate.mockClear());

const ATTESTAT = { ...DOCUMENT_ROW_EMPTY, document_slot_id: SLOT_3, requirement_key: null, requirement_label: "Аттестат или транскрипт" };

describe("Документы: чек-лист", () => {
  it("шапка: крупный заголовок и колокольчик «Что нового» на круглой подложке", async () => {
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_EMPTY]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("title-documents")).toHaveTextContent("Документы");
    expect(screen.getByTestId("notification-bell")).toBeTruthy();
    // подзаголовка прежней шапки нет
    expect(screen.queryByText("Команда EVO проверяет каждый файл перед подачей в вуз.")).toBeNull();
  });

  it("сводка кольцом: по дуге на документ (принято, исправить, не загружено), «1/3» в центре и легенда из трёх строк", async () => {
    const { transport, calls } = fakeTransport(handlers([DOCUMENT_ROW_CORRECTION, ATTESTAT, APPROVED]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    const share = await screen.findByTestId("checklist-share");
    expect(share.props.accessibilityLabel).toBe("Принято 1 из 3");
    expect(within(share).getByText("1/3")).toBeTruthy();
    expect(within(share).getByText("принято")).toBeTruthy();
    // кольцо читалке не видно (его читает подпись центра), поэтому ищем со скрытыми
    expect(screen.getAllByTestId(/^ring-arc-/, { includeHiddenElements: true }).map((node) => node.props.testID)).toEqual(["ring-arc-approved", "ring-arc-fix", "ring-arc-missing"]);
    expect(screen.getByTestId("legend-review").props.accessibilityLabel).toBe("На проверке: 0");
    expect(screen.getByTestId("legend-fix").props.accessibilityLabel).toBe("Нужно исправить: 1");
    expect(screen.getByTestId("legend-missing").props.accessibilityLabel).toBe("Не загружено: 1");
    expect(calls.find((c) => c.name === "student_portal_documents")?.get).toBe(true);
  });

  it("подпись в кольце - одна строка текста с точкой внутри: длинная KY «кабыл алынды» переносится по центру круга, а не в кольцо", async () => {
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_CORRECTION, ATTESTAT]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport), "ky");
    const label = await screen.findByTestId("checklist-share-label");
    expect(label).toHaveTextContent("кабыл алынды");
    expect(label.props.numberOfLines).toBe(2);
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({ maxWidth: 68, textAlign: "center" });
    // точка - вложенный View той же строки, поэтому она держится у первого слова, а не стоит сбоку от двух строк
    expect(StyleSheet.flatten(within(label).getByTestId("checklist-share-dot").props.style)).toMatchObject({ width: 7, height: 7 });
  });

  it("группы со счётчиками по порядку, пустая не рисуется; в строке одна серая строка и круглая кнопка; замечание - в карточке, как на сайте", async () => {
    // без срока: срок занял бы серую строку (его правила - в DocumentRow.test.tsx)
    const { transport } = fakeTransport(handlers([ATTESTAT, APPROVED, { ...DOCUMENT_ROW_CORRECTION, deadline: null }]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    const checklist = await screen.findByTestId("checklist");
    expect(within(checklist).getAllByTestId(/^group-[a-z]+$/).map((node) => node.props.accessibilityLabel)).toEqual(["Нужно исправить, 1", "Не загружено, 1", "Принято, 1"]);
    // загруженный - «Загружен дата» (по Бишкеку), не загруженный - первая фраза подсказки
    expect(screen.getByTestId(`line-${SLOT_ID}`)).toHaveTextContent("Загружен 05.09.2026");
    expect(screen.getByTestId(`line-${SLOT_3}`)).toHaveTextContent("Все страницы с оценками.");
    expect(screen.queryByText(/Если ещё учитесь/)).toBeNull();
    // плашки статуса, повторяющие группу, «Пример» под названием и формат из строк убраны
    expect(screen.queryByTestId(`status-${SLOT_ID}`)).toBeNull();
    // замечание куратора видно прямо в карточке «исправить», как на сайте (10.12.2026); у других строк его нет
    expect(screen.getByTestId(`reason-${SLOT_ID}`).props.accessibilityLabel).toBe("Что нужно исправить: Фото не видно");
    expect(screen.getAllByText("Фото не видно")).toHaveLength(1);
    expect(screen.queryByTestId(`reason-${SLOT_3}`)).toBeNull();
    expect(screen.queryByTestId(`reason-${SLOT_2}`)).toBeNull();
    expect(screen.queryByText("PDF, JPG, PNG или Word, до 25 МБ.")).toBeNull();
    expect(screen.queryByText("Принятый документ доступен только для скачивания.")).toBeNull();
    // справа: «Заменить» у загруженного, «Загрузить» у пустого, у принятого вместо загрузки «Скачать»
    expect(screen.getByTestId(`upload-${SLOT_ID}`).props.accessibilityLabel).toBe("Заменить Загранпаспорт");
    expect(screen.getByTestId(`upload-${SLOT_3}`).props.accessibilityLabel).toBe("Загрузить Аттестат или транскрипт");
    expect(screen.queryByTestId(`upload-${SLOT_2}`)).toBeNull();
    expect(screen.getByTestId(`download-${SLOT_2}`).props.accessibilityLabel).toBe("Скачать passport.pdf");
  });

  it("лист загрузки документа «исправить»: название, замечание куратора, образец, полная подсказка, формат и три способа", async () => {
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_CORRECTION]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId(`upload-${SLOT_ID}`));
    const sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByRole("header", { name: "Загранпаспорт" })).toBeTruthy();
    expect(within(sheet).getByTestId("source-sheet-reason").props.accessibilityLabel).toBe("Что нужно исправить: Фото не видно");
    expect(within(sheet).getByText("Фото не видно")).toBeTruthy();
    // срок 20.09.2026 прошёл, а исправленный файл ещё ждут: просроченный срок словами и тёплым
    expect(within(sheet).getByTestId("source-sheet-deadline")).toHaveTextContent("Просрочено, срок был 20.09.2026");
    expect(within(sheet).getByTestId("source-sheet-sample").props.accessibilityLabel).toBe("Пример: Загранпаспорт");
    expect(within(sheet).getByTestId("source-sheet-hint")).toHaveTextContent("Разворот с фото");
    expect(within(sheet).getByText("PDF, JPG, PNG или Word, до 25 МБ.")).toBeTruthy();
    expect(within(sheet).getByTestId("pick-camera")).toHaveTextContent("Снять камерой");
    expect(within(sheet).getByTestId("pick-photo")).toHaveTextContent("Фото из галереи");
    expect(within(sheet).getByTestId("pick-file")).toHaveTextContent("Выбрать файл");
    expect(within(sheet).getByTestId(`download-${SLOT_ID}`)).toBeTruthy();
    await fireEvent.press(within(sheet).getByTestId("pick-cancel"));
    expect(screen.queryByTestId("source-sheet")).toBeNull();
  });

  it("нажимается вся карточка: у непринятого открывает лист загрузки, у принятого - справку «Пример» (10.12.2026)", async () => {
    const { transport } = fakeTransport(handlers([APPROVED, DOCUMENT_ROW_CORRECTION]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId(`document-${SLOT_ID}`));
    const sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByRole("header", { name: "Загранпаспорт" })).toBeTruthy();
    expect(within(sheet).getByTestId("source-sheet-reason")).toBeTruthy();
    await fireEvent.press(within(sheet).getByTestId("pick-cancel"));
    expect(screen.queryByTestId("source-sheet")).toBeNull();
    await fireEvent.press(screen.getByTestId(`document-${SLOT_2}`));
    expect(screen.queryByTestId("source-sheet")).toBeNull();
    expect(await screen.findByTestId(`guide-${SLOT_2}-sheet`)).toBeTruthy();
  });

  it("образец в листе загрузки закрывает лист и открывает справку «Пример» этого документа", async () => {
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_EMPTY]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    jest.useFakeTimers();
    try {
      await fireEvent.press(await screen.findByTestId(`upload-${SLOT_ID}`));
      expect(screen.queryByTestId("source-sheet-reason")).toBeNull();
      await fireEvent.press(screen.getByTestId("source-sheet-sample"));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      expect(screen.queryByTestId("source-sheet")).toBeNull();
      expect(await screen.findByTestId(`guide-${SLOT_ID}-sheet`)).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("пустой список не тупик: объяснение и «Написать EVO» ведёт в чат", async () => {
    const { transport } = fakeTransport(handlers([]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByText("Список документов пока пуст")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("documents-empty-action"));
    expect(navigate).toHaveBeenCalledWith("/messages/chat");
  });

  it("сбой чтения: плашка с повтором, без текста сервера", async () => {
    const { transport } = fakeTransport({ student_portal_documents: failure(null, 503), student_portal_case_files_v1: [] });
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("documents-error")).toBeTruthy();
    expect(screen.getByText("Сервис временно недоступен. Повторите позже.")).toBeTruthy();
  });

  it("битая строка ответа отклоняется целиком", async () => {
    const { transport } = fakeTransport(handlers([{ ...DOCUMENT_ROW_EMPTY, slot_status: "weird" }]));
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    expect(await screen.findByTestId("documents-error")).toBeTruthy();
  });
});

describe("Документы: загрузка из строки", () => {
  async function openSheet(io: DocumentsIo) {
    const { transport, calls } = fakeTransport(handlers([DOCUMENT_ROW_EMPTY]));
    await renderPortal(<DocumentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId(`upload-${SLOT_ID}`));
    return calls;
  }

  it("один вход: лист с тремя способами; выбор файла отправляет с Bearer-ключом идемпотентности и обновляет список", async () => {
    jest.useFakeTimers();
    try {
      const { io, attempts } = makeIo();
      const calls = await openSheet(io);
      for (const id of ["pick-file", "pick-photo", "pick-camera"]) expect(screen.getByTestId(id)).toBeTruthy();
      await fireEvent.press(screen.getByTestId("pick-file"));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      await waitFor(() => expect(attempts).toHaveLength(1));
      expect(io.pick).toHaveBeenCalledWith("file");
      expect(attempts[0]).toMatchObject({ slotId: SLOT_ID, mimeType: "application/pdf" });
      expect(attempts[0]?.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
      await waitFor(() => expect(screen.getByText("Файл «new.pdf» загружен.")).toBeTruthy());
      // после успеха чек-лист читается заново
      await waitFor(() => expect(calls.filter((c) => c.name === "student_portal_documents").length).toBeGreaterThan(1));
    } finally {
      jest.useRealTimers();
    }
  });

  it("камера отказана: понятное сообщение и ссылка в настройки, загрузки нет", async () => {
    jest.useFakeTimers();
    try {
      const { io, attempts } = makeIo({ pick: jest.fn(async () => ({ kind: "denied" as const, canAskAgain: false })) });
      await openSheet(io);
      await fireEvent.press(screen.getByTestId("pick-camera"));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      expect(await screen.findByText("Нет доступа к камере. Разрешите его в настройках телефона.")).toBeTruthy();
      expect(screen.getByTestId(`settings-${SLOT_ID}`)).toBeTruthy();
      expect(attempts).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("неподходящий файл (HEIC) не уходит на сервер", async () => {
    jest.useFakeTimers();
    try {
      const { io, attempts } = makeIo({ pick: jest.fn(async () => ({ kind: "picked" as const, file: { uri: "file:///c/a.heic", name: "a.heic", size: 10, mimeType: "image/heic", source: "photo" as const } })) });
      await openSheet(io);
      await fireEvent.press(screen.getByTestId("pick-photo"));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      expect(await screen.findByText("Подходят только PDF, JPG, PNG и Word (.docx).")).toBeTruthy();
      expect(attempts).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it("сбой сети: «Повторить загрузку» шлёт тот же ключ", async () => {
    jest.useFakeTimers();
    try {
      const { io, attempts } = makeIo({}, [{ status: 503, body: null }, { status: 201, body: receipt }]);
      await openSheet(io);
      await fireEvent.press(screen.getByTestId("pick-file"));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      await screen.findByText("Загрузка сейчас недоступна. Попробуйте позже.");
      await fireEvent.press(screen.getByTestId(`retry-${SLOT_ID}`));
      await waitFor(() => expect(attempts).toHaveLength(2));
      expect(attempts[1]?.idempotencyKey).toBe(attempts[0]?.idempotencyKey);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Документы: скачивание", () => {
  it("свой файл из листа загрузки: лист закрывается, затем bearer-скачивание и открытие", async () => {
    const { io, opened } = makeIo();
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_CORRECTION]));
    await renderPortal(<DocumentsScreen io={io} />, testApi(transport));
    jest.useFakeTimers();
    try {
      await fireEvent.press(await screen.findByTestId(`upload-${SLOT_ID}`));
      await fireEvent.press(screen.getByTestId(`download-${SLOT_ID}`));
      await act(async () => {
        jest.advanceTimersByTime(800);
      });
      expect(screen.queryByTestId("source-sheet")).toBeNull();
    } finally {
      jest.useRealTimers();
    }
    await waitFor(() => expect(opened).toEqual(["file:///cache/passport.pdf"]));
  });

  it("принятый: круглая «Скачать» в строке скачивает сразу", async () => {
    const { io, opened } = makeIo();
    const { transport } = fakeTransport(handlers([APPROVED]));
    await renderPortal(<DocumentsScreen io={io} />, testApi(transport));
    await fireEvent.press(await screen.findByTestId(`download-${SLOT_2}`));
    await waitFor(() => expect(opened).toEqual(["file:///cache/passport.pdf"]));
  });
});

describe("Договор и чеки", () => {
  it("показываются, если есть, и скачиваются по виду файла", async () => {
    const { io, opened } = makeIo();
    const { transport } = fakeTransport(handlers([DOCUMENT_ROW_EMPTY], [CASE_FILE_ROW, { ...CASE_FILE_ROW, file_kind: "receipt", file_id: "77777777-7777-4777-8777-777777777778", original_filename: "receipt.pdf" }]));
    await renderPortal(<DocumentsScreen io={io} />, testApi(transport));
    expect(await screen.findByText("Договор и чеки")).toBeTruthy();
    expect(screen.queryByText("Эти файлы только для просмотра: новые добавляет команда EVO.")).toBeNull(); // под заголовком пояснения нет
    expect(screen.getByText("Учтён в оплате")).toBeTruthy();
    await fireEvent.press(screen.getByTestId(`case-file-download-contract-${FILE_ID}`));
    await waitFor(() => expect(opened).toEqual(["file:///cache/contract.pdf"]));
  });
  it("нет файлов: блока нет; сбой чтения не роняет чек-лист", async () => {
    const { transport } = fakeTransport({ student_portal_documents: [DOCUMENT_ROW_EMPTY], student_portal_case_files_v1: failure(null, 503) });
    await renderPortal(<DocumentsScreen io={makeIo().io} />, testApi(transport));
    await screen.findByTestId(`upload-${SLOT_ID}`);
    expect(screen.queryByText("Договор и чеки")).toBeNull();
  });
});
