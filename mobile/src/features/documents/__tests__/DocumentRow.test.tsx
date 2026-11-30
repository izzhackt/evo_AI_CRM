// Строка чек-листа, новый вид (вариант B «Живой EVO», 30.11.2026): круглая кнопка загрузки 48×48 справа, спокойная на
// сером; у строк «исправить» (нужно исправить, отклонён) карточка тёплая, а кнопка красная с белой стрелкой. Миниатюра
// образца открывает справку «Пример»; сплошная красная «Загрузить» в справке осталась. Данные синтетические.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { tint } from "@/features/learning/csca/tint";
import { lightTokens } from "@/theme/tokens.generated";
import { DOCUMENT_ROW_EMPTY, S_PASSPORT, SAMPLES, openGuide, renderDocs, row, slot } from "@/test-fixtures/document-guide";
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
