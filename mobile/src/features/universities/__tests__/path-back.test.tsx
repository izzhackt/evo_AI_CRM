// Стрелка пути «Университетов» (`PathRow`): экран-вход уходит из раздела туда, откуда его открыли («Учёба» или «Главная»), экран глубже
// входа возвращает на шаг назад (код-ревью 01.12, мутация N13: запасная ветка `router.back()` не проверялась, потому что общая подмена
// `useSectionEntry` в `jest.setup.ts` всегда отвечает «вход»). Здесь ответ хука задаёт тест; настоящий хук на настоящем expo-router
// проверен в `src/__tests__/section-back-routes.test.tsx`. Страница страны - первый попавшийся экран с настоящей `PathRow`.
import { fireEvent, screen } from "@testing-library/react-native";
import { router } from "expo-router";

import { CountryScreen } from "@/features/universities/CountryScreen";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";
import { indexBody } from "@/test-fixtures/university-index";

const mockEntry: { current: { entry: boolean; from: string | undefined } } = { current: { entry: true, from: undefined } };
const mockCanGoBack = jest.fn(() => true);
jest.mock("@/shell/useSectionEntry", () => ({ useSectionEntry: () => mockEntry.current }));
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ code: "cn" }),
  useNavigation: () => ({ getState: () => ({ routes: [{ name: "index" }] }) }),
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => mockCanGoBack(), setParams: jest.fn(), navigate: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock("@/features/universities/CatalogMap", () => ({ CatalogMap: () => null }));
jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-file-system", () => {
  class Directory {
    exists = false;
    create() {}
    delete() {}
  }
  class File {
    exists = false;
    async text() {
      return "";
    }
    create() {}
    write() {}
    delete() {}
  }
  return { Directory, File, Paths: { cache: "cache" } };
});

const navigate = router.navigate as jest.Mock;
const back = router.back as jest.Mock;
const push = router.push as jest.Mock;

beforeEach(() => {
  navigate.mockClear();
  back.mockClear();
  push.mockClear();
  mockCanGoBack.mockReset().mockReturnValue(true);
  mockEntry.current = { entry: true, from: undefined };
});

async function arrow() {
  const api = testApi(fakeTransport({ student_university_index_v1: indexBody(), student_university_favorites_v1: [] }).transport);
  await renderPortal(<CountryScreen />, api);
  return await screen.findByTestId("path-back");
}

describe("стрелка пути «Университетов»", () => {
  it("экран-вход: уходит из раздела - в «Учёбу» (вузы там с 02.12.2026), а у захода с «Главной» (`from=home`) на «Главную»; на шаг назад не возвращает", async () => {
    const toStudy = await arrow();
    expect(toStudy).toHaveAccessibleName("Назад: Учёба");
    await fireEvent.press(toStudy);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenLastCalledWith("/study");
    expect(back).not.toHaveBeenCalled();

    await screen.unmount();
    navigate.mockClear();
    mockEntry.current = { entry: true, from: "home" };
    const toHome = await arrow();
    expect(toHome).toHaveAccessibleName("Назад: Главная");
    await fireEvent.press(toHome);
    expect(navigate).toHaveBeenLastCalledWith("/home");
    expect(back).not.toHaveBeenCalled();
  });

  it("экран глубже входа: стрелка - шаг назад по стеку (`router.back()`), в «Учёбу» и на «Главную» она не уходит", async () => {
    mockEntry.current = { entry: false, from: undefined };
    const step = await arrow();
    expect(step).toHaveAccessibleName("Назад");
    await fireEvent.press(step);
    expect(back).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("экран глубже входа, а назад некуда (стек пуст): стрелка открывает «Все страны»", async () => {
    mockEntry.current = { entry: false, from: undefined };
    mockCanGoBack.mockReturnValue(false);
    await fireEvent.press(await arrow());
    expect(back).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledWith("/universities?all=1");
  });
});
