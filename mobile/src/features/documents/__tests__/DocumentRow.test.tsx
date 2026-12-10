// Строка чек-листа, новый вид (вариант B «Живой EVO», 30.11.2026): круглая кнопка загрузки 48×48 справа, спокойная на
// сером; у строк «исправить» (нужно исправить, отклонён) карточка тёплая, а кнопка красная с белой стрелкой. Миниатюра
// образца открывает справку «Пример»; сплошная красная «Загрузить» в справке осталась. Данные синтетические.
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { formatPortalDeadline } from "@/domain/presentation";
import { tint } from "@/features/learning/csca/tint";
import { lightTokens } from "@/theme/tokens.generated";
import { DOCUMENT_ROW_EMPTY, PHOTO, S_PASSPORT, S_PHOTO, SAMPLES, openGuide, renderDocs, row, slot } from "@/test-fixtures/document-guide";
import { moveNow, restoreNow, setNow } from "@/test-fixtures/home";
import { DOCUMENT_ROW_CORRECTION } from "@/test-fixtures/rpc-rows";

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

const S_CORRECTION = slot(81);
const S_REJECTED = slot(82);
const S_SUBMITTED = slot(83);
const S_OWN = slot(84);
/** Все статусы, у которых в строке есть загрузка: нужно загрузить, нужно исправить, отклонён, на проверке. */
const ROWS = [
  DOCUMENT_ROW_EMPTY,
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_CORRECTION, requirement_label: "Аттестат" },
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_REJECTED, requirement_label: "Фото", slot_status: "rejected", review_decision: "rejected" },
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_SUBMITTED, requirement_label: "Анкета", slot_status: "submitted", review_decision: null, rework_reason: null, reviewed_at: null },
];
/** Слот, имя кнопки, красная ли она. */
const UPLOADS: readonly (readonly [string, string, boolean])[] = [
  [S_PASSPORT, "Загрузить Загранпаспорт", false],
  [S_CORRECTION, "Заменить Аттестат", true],
  [S_REJECTED, "Заменить Фото", true],
  [S_SUBMITTED, "Заменить Анкета", false],
];

type Node = ReturnType<typeof screen.getByTestId>;
const flat = (node: Node) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
/** Значок lucide рисуется хостом `RNSVGSvgView`; своего testID у него нет. */
const icons = (node: Node) => node.queryAll((child) => child.type === "RNSVGSvgView");

describe("Документы: строка нового вида", () => {
  it("круглая кнопка 48×48 со стрелкой загрузки и именем «действие + документ»; у «исправить» и «отклонён» она красная", async () => {
    await renderDocs(ROWS);
    await screen.findByTestId(`upload-${S_PASSPORT}`);
    for (const [id, label, red] of UPLOADS) {
      const button = screen.getByTestId(`upload-${id}`);
      expect(button.props.accessibilityLabel).toBe(label);
      expect(flat(button)).toMatchObject({ width: 48, height: 48, borderRadius: 16, backgroundColor: red ? lightTokens.accent : lightTokens.bg });
      expect(icons(button)[0]?.props).toMatchObject({ className: "lucide lucide-upload", stroke: red ? lightTokens.onAccent : lightTokens.text });
    }
  });

  it("строка «исправить» лежит на тёплой карточке с тёплой рамкой; остальные - белые без рамки", async () => {
    await renderDocs(ROWS);
    await screen.findByTestId(`document-${S_CORRECTION}`);
    expect(flat(screen.getByTestId(`document-${S_CORRECTION}`))).toMatchObject({ borderRadius: 18, backgroundColor: tint(lightTokens.warn, 8), borderWidth: 1, borderColor: tint(lightTokens.warn, 30) });
    expect(flat(screen.getByTestId(`document-${S_PASSPORT}`))).toMatchObject({ borderRadius: 18, backgroundColor: lightTokens.surface, borderWidth: 0 });
    // счётчик группы «Нужно исправить» тёплый, остальные серые
    expect(flat(screen.getByTestId("group-fix-count"))).toMatchObject({ backgroundColor: tint(lightTokens.warn, 16) });
    expect(flat(screen.getByTestId("group-missing-count"))).toMatchObject({ backgroundColor: lightTokens.line });
  });

  it("нажатие открывает лист «Как добавить файл» своего документа", async () => {
    await renderDocs(ROWS);
    await fireEvent.press(await screen.findByTestId(`upload-${S_REJECTED}`));
    const sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByRole("header", { name: "Фото" })).toBeTruthy();
    for (const id of ["pick-file", "pick-photo", "pick-camera"]) expect(within(sheet).getByTestId(id)).toBeTruthy();
    // главная кнопка листа - красная «Снять камерой», две другие - обведённые
    expect(flat(within(sheet).getByTestId("pick-camera"))).toMatchObject({ backgroundColor: lightTokens.accent, minHeight: 52 });
    expect(flat(within(sheet).getByTestId("pick-photo"))).toMatchObject({ backgroundColor: lightTokens.surface, borderWidth: 1, minHeight: 50 });
  });

  it("миниатюра - образец справки по адресу портала и кнопка «Пример: {название}»; без справки миниатюра не нажимается", async () => {
    await renderDocs([DOCUMENT_ROW_EMPTY, row(S_OWN, "Особый пункт куратора", { instructions: "Принесите оригинал. Копия не подойдёт." })]);
    const button = await screen.findByTestId(`guide-${S_PASSPORT}-open`);
    expect(button.props.accessibilityLabel).toBe("Пример: Загранпаспорт");
    // миниатюра для читалки скрыта: кнопку вокруг называет подпись
    const image = screen.getByTestId(`thumb-${S_PASSPORT}-image`, { includeHiddenElements: true });
    expect((image.props.source as { uri: string }[])[0]!.uri).toBe(`${SAMPLES}/passport-1-t.jpg`);
    expect(screen.queryByTestId(`guide-${S_OWN}-open`)).toBeNull();
    expect(screen.getByTestId(`thumb-${S_OWN}`, { includeHiddenElements: true })).toBeTruthy();
    // своя инструкция куратора: первая фраза в строке, целиком - в листе
    expect(screen.getByTestId(`line-${S_OWN}`)).toHaveTextContent("Принесите оригинал.");
    await fireEvent.press(screen.getByTestId(`upload-${S_OWN}`));
    expect(screen.getByTestId("source-sheet-hint")).toHaveTextContent("Принесите оригинал. Копия не подойдёт.");
    expect(screen.queryByTestId("source-sheet-sample")).toBeNull();
  });

  it("в листе «Пример» «Загрузить» остаётся сплошной красной, как `pt-btn` в шторке веба", async () => {
    await renderDocs([DOCUMENT_ROW_EMPTY]);
    await openGuide(S_PASSPORT);
    const action = await screen.findByTestId(`guide-upload-${S_PASSPORT}`);
    expect(flat(action)).toMatchObject({ backgroundColor: lightTokens.accent, borderColor: lightTokens.accent });
    expect(action).toHaveTextContent("Загрузить");
  });
});

describe("Документы: правки QA нового вида (30.11.2026)", () => {
  const S_REVIEW_LATER = slot(85);
  const S_ACCEPTED = slot(86);
  /** Срок через месяц от настоящего «сейчас»: тест не стареет. Срок фикстуры (20.09.2026) уже прошёл. */
  const FUTURE = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const FUTURE_LABEL = formatPortalDeadline(FUTURE)!;
  const submitted = { slot_status: "submitted", review_decision: null, rework_reason: null, reviewed_at: null };

  it("срок в серой строке: «До …» у непринятого, прошедший у ждущего файла - тёплым «Просрочено», на проверке после срока - дата загрузки, у принятого срока нет", async () => {
    await renderDocs([
      { ...DOCUMENT_ROW_EMPTY, deadline: FUTURE },
      { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_CORRECTION, requirement_label: "Аттестат" },
      { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_SUBMITTED, requirement_label: "Анкета", ...submitted },
      { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_REVIEW_LATER, requirement_label: "Справка", ...submitted, deadline: FUTURE },
      { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_ACCEPTED, requirement_label: "Диплом", slot_status: "approved", review_decision: "approved", rework_reason: null },
    ]);
    const line = async (id: string) => screen.findByTestId(`line-${id}`);
    expect(await line(S_PASSPORT)).toHaveTextContent(`До ${FUTURE_LABEL}`);
    expect(flat(await line(S_PASSPORT)).color).toBe(lightTokens.text2);
    expect(await line(S_CORRECTION)).toHaveTextContent("Просрочено, срок был 20.09.2026");
    expect(flat(await line(S_CORRECTION)).color).toBe(lightTokens.warn);
    // файл на проверке прислан: прошедший срок не тревожит, строка - дата загрузки; впереди срок - он
    expect(await line(S_SUBMITTED)).toHaveTextContent("Загружен 05.09.2026");
    expect(await line(S_REVIEW_LATER)).toHaveTextContent(`До ${FUTURE_LABEL}`);
    expect(await line(S_ACCEPTED)).toHaveTextContent("Загружен 05.09.2026");
    // серая строка - срок или дата; причина исправления не в ней, а отдельным блоком карточки (10.12.2026, как на сайте)
    expect(await line(S_SUBMITTED)).not.toHaveTextContent("Фото не видно");
  });

  it("лист: статус словом (у отклонённого тоже «Нужно исправить», 10.12.2026), «Решение EVO», если оно не повторяет статус; у загруженного над способами «Заменить файл»", async () => {
    await renderDocs([
      DOCUMENT_ROW_EMPTY,
      ROWS[2]!,
      { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_CORRECTION, requirement_label: "Аттестат", review_decision: "rejected" },
    ]);
    await fireEvent.press(await screen.findByTestId(`upload-${S_REJECTED}`));
    let sheet = screen.getByTestId("source-sheet");
    const pill = within(sheet).getByTestId("source-sheet-status");
    expect(pill).toHaveTextContent("Нужно исправить");
    expect(flat(pill)).toMatchObject({ borderColor: lightTokens.error });
    // решение повторило бы статус - отдельной строки нет
    expect(within(sheet).queryByTestId("source-sheet-decision")).toBeNull();
    expect(within(sheet).getByRole("header", { name: "Заменить файл" })).toBeTruthy();
    await fireEvent.press(within(sheet).getByTestId("pick-cancel"));

    await fireEvent.press(screen.getByTestId(`upload-${S_CORRECTION}`));
    sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByTestId("source-sheet-status")).toHaveTextContent("Нужно исправить");
    // решение «отклонён» для студента тоже «нужно исправить»: оно повторило бы статус - отдельной строки нет
    expect(within(sheet).queryByTestId("source-sheet-decision")).toBeNull();
    expect(flat(within(sheet).getByTestId("source-sheet-deadline")).color).toBe(lightTokens.warn);
    await fireEvent.press(within(sheet).getByTestId("pick-cancel"));

    // первая загрузка: «Не загружен», заголовка замены нет
    await fireEvent.press(screen.getByTestId(`upload-${S_PASSPORT}`));
    sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByTestId("source-sheet-status")).toHaveTextContent("Не загружен");
    expect(within(sheet).queryByTestId("source-sheet-replace")).toBeNull();
  });

  it("миниатюра: образец только у незагруженного («что загрузить»); у загруженного - нейтральный значок файла, и она всё так же открывает «Пример»", async () => {
    await renderDocs(ROWS);
    await screen.findByTestId(`guide-${S_PASSPORT}-open`);
    expect(screen.getByTestId(`thumb-${S_PASSPORT}-image`, { includeHiddenElements: true })).toBeTruthy();
    for (const id of [S_CORRECTION, S_REJECTED, S_SUBMITTED]) {
      const thumb = within(screen.getByTestId(`guide-${id}-open`)).getByTestId(`thumb-${id}`, { includeHiddenElements: true });
      expect(screen.queryByTestId(`thumb-${id}-image`, { includeHiddenElements: true })).toBeNull();
      expect(icons(thumb)[0]?.props).toMatchObject({ className: "lucide lucide-file-text", stroke: lightTokens.text2 });
    }
  });

  it("рамка образца в листе - по пропорциям картинки: страница паспорта альбомная, схема фото во всю рамку", async () => {
    await renderDocs([DOCUMENT_ROW_EMPTY, PHOTO]);
    await fireEvent.press(await screen.findByTestId(`upload-${S_PASSPORT}`));
    // passport-1.jpg 1300×926: рамка 112 по ширине, страница целиком
    expect(flat(screen.getByTestId("source-sheet-thumb", { includeHiddenElements: true }))).toMatchObject({ width: 112, height: 80 });
    expect(flat(screen.getByTestId("source-sheet-thumb-image", { includeHiddenElements: true }))).toMatchObject({ width: 110, height: 78 });
    await fireEvent.press(screen.getByTestId("pick-cancel"));
    // у фото страниц-образцов нет: схема 640×400 заполняет рамку 112×70, а не стоит маленькой в высокой
    await fireEvent.press(screen.getByTestId(`upload-${S_PHOTO}`));
    expect(flat(screen.getByTestId("source-sheet-thumb", { includeHiddenElements: true }))).toMatchObject({ width: 112, height: 70 });
    const scheme = screen.getByTestId("source-sheet-thumb-scheme", { includeHiddenElements: true });
    expect([scheme.props.width, scheme.props.height]).toEqual([110, 68]);
  });
});

describe("Документы: срок идёт по часам сервера, а не по случайной перерисовке (код-ревью #1633: часы читались при отрисовке)", () => {
  afterEach(restoreNow);

  it("срок через секунду: сначала «До …», когда время пришло - «Просрочено» появляется само, без новых данных и перерисовки родителя", async () => {
    setNow("2026-09-08T05:00:00Z");
    await renderDocs([{ ...DOCUMENT_ROW_EMPTY, deadline: "2026-09-08T05:00:01Z" }]);
    const line = () => screen.getByTestId(`line-${S_PASSPORT}`);
    expect(await screen.findByTestId(`line-${S_PASSPORT}`)).toHaveTextContent("До 08.09.2026");
    moveNow("2026-09-08T05:00:03Z");
    await waitFor(() => expect(line()).toHaveTextContent("Просрочено, срок был 08.09.2026"), { timeout: 4000 });
    expect(flat(line()).color).toBe(lightTokens.warn);
  });
});
