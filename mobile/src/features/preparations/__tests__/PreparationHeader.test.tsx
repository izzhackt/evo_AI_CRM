// «Набор» и срок подачи заявки в шапке программы: только для чтения, пустое не рисуется (решение владельца 04.12.2026).
import { screen } from "@testing-library/react-native";

import { parseCatalogPreparations } from "@web/lib/portal/catalog-preparations";
import { getPortalStrings } from "@web/lib/portal/i18n";

import { PreparationHeader } from "@/features/preparations/PreparationHeader";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { STUDENT_CASE_ID, fakeTransport, preparationRow } from "@/test-fixtures/universities";

const strings = getPortalStrings("preparations", "ru");
function saved(extra: Record<string, unknown>) {
  const items = parseCatalogPreparations([{ ...preparationRow(1), ...extra }], STUDENT_CASE_ID);
  if (!items) throw new Error("fixture does not parse");
  return items[0];
}

describe("PreparationHeader", () => {
  it("shows the application «Набор» and deadline the counselor filled", async () => {
    await renderPortal(<PreparationHeader saved={saved({ intakeLabel: "сентябрь 2027", universityDeadlineOn: "2027-05-31" })} strings={strings} />, testApi(fakeTransport({}).transport));
    expect(screen.getByTestId("prep-intake").props.children).toBe("Набор: сентябрь 2027");
    expect(screen.getByTestId("prep-deadline").props.children).toMatch(/^Срок подачи: 31 мая 2027/u);
  });

  it("draws nothing for fields the counselor has not filled", async () => {
    await renderPortal(<PreparationHeader saved={saved({})} strings={strings} />, testApi(fakeTransport({}).transport));
    expect(screen.queryByTestId("prep-intake")).toBeNull();
    expect(screen.queryByTestId("prep-deadline")).toBeNull();
  });
});
