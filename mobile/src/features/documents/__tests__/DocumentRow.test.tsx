// Кнопка загрузки в строке чек-листа, как в списке веба (`pt-btn-ghost pt-doc-pick`, PortalDocumentControls.tsx): спокойная
// кнопка со стрелкой в любом статусе, а не сплошная красная у каждого документа. Сплошная красная «Загрузить» осталась только в
// листе «Пример» (на вебе - `pt-btn` в шторке). Данные синтетические.
import { fireEvent, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import { lightTokens } from "@/theme/tokens.generated";
import { DOCUMENT_ROW_EMPTY, S_PASSPORT, openGuide, renderDocs, slot } from "@/test-fixtures/document-guide";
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
/** Все статусы, у которых в строке есть загрузка: нужно загрузить, нужно исправить, отклонён, на проверке. */
const ROWS = [
  DOCUMENT_ROW_EMPTY,
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_CORRECTION, requirement_label: "Аттестат" },
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_REJECTED, requirement_label: "Фото", slot_status: "rejected", review_decision: "rejected" },
  { ...DOCUMENT_ROW_CORRECTION, document_slot_id: S_SUBMITTED, requirement_label: "Анкета", slot_status: "submitted", review_decision: null, rework_reason: null, reviewed_at: null },
];
const UPLOADS: readonly (readonly [string, string])[] = [
  [S_PASSPORT, "Загрузить"],
  [S_CORRECTION, "Заменить"],
  [S_REJECTED, "Заменить"],
  [S_SUBMITTED, "Заменить"],
];

type Node = ReturnType<typeof screen.getByTestId>;
const flat = (node: Node) => StyleSheet.flatten(node.props.style) as Record<string, unknown>;
const childTypes = (node: Node) => node.children.map((child) => (typeof child === "string" ? child : child.type));
/** Значок lucide рисуется хостом `RNSVGSvgView`; своего testID у него нет. */
const icons = (node: Node) => node.queryAll((child) => child.type === "RNSVGSvgView");

describe("Документы: кнопка загрузки в строке", () => {
  it("в любом статусе спокойная кнопка со стрелкой загрузки, а не сплошная красная; подпись прежняя", async () => {
    await renderDocs(ROWS);
    await screen.findByTestId(`upload-${S_PASSPORT}`);
    for (const [id, label] of UPLOADS) {
      const button = screen.getByTestId(`upload-${id}`);
      expect(flat(button)).toMatchObject({ backgroundColor: lightTokens.surface, borderColor: lightTokens.line, minHeight: 44 });
      expect(button).toHaveTextContent(label);
      // значок lucide «Upload» перед подписью, её цветом
      expect(childTypes(button)).toEqual(["RNSVGSvgView", "Text"]);
      expect(icons(button)[0]?.props).toMatchObject({ className: "lucide lucide-upload", width: 16, strokeWidth: 1.6, stroke: lightTokens.text });
    }
  });

  it("нажатие, как и раньше, открывает лист «файл, фото, камера» своего документа", async () => {
    await renderDocs(ROWS);
    await fireEvent.press(await screen.findByTestId(`upload-${S_REJECTED}`));
    const sheet = screen.getByTestId("source-sheet");
    expect(within(sheet).getByText("Фото")).toBeTruthy();
    for (const id of ["pick-file", "pick-photo", "pick-camera"]) expect(within(sheet).getByTestId(id)).toBeTruthy();
  });

  it("в листе «Пример» «Загрузить» остаётся сплошной красной, как `pt-btn` в шторке веба", async () => {
    await renderDocs([DOCUMENT_ROW_EMPTY]);
    await openGuide(S_PASSPORT);
    const action = await screen.findByTestId(`guide-upload-${S_PASSPORT}`);
    expect(flat(action)).toMatchObject({ backgroundColor: lightTokens.accent, borderColor: lightTokens.accent });
    expect(action).toHaveTextContent("Загрузить");
  });
});
