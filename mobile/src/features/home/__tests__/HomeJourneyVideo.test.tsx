// Видео в шагах пути (миграция 390, 03.12.2026): ссылка у пункта видна, только когда ролик опубликован
// (`portal_timeline_videos_v1`), и ведёт на страницу плеера сайта (`portalBaseUrl`) в браузере. Не опубликован, RPC
// ещё нет или ответ кривой - ссылки нет, мёртвой кнопки нет; ссылка lxbx.net у того же пункта остаётся.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";

import { HomeScreen } from "@/features/home/HomeScreen";
import { homeHandlers, restoreNow, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
  // Кнопка карточки CSCA открывает шаг с начала стека раздела (`useEnterSection`).
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
}));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());

const VIDEO = Object.freeze({
  video_key: "cn-insurance-buy", title_ru: "Как оплатить страховку", title_ky: "Камсыздандырууну төлөө", source_kind: "youtube",
  object_path: null, external_url: null, youtube_id: "dQw4w9WgXcQ",
});

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear();
  await AsyncStorage.clear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(() => {
  restoreNow();
  jest.restoreAllMocks();
});

/** Раскрывает путь Китая и шаг 7 (виза и сборы): там пункт cn-7-04 со ссылкой lxbx.net и видео. */
async function openVisaStep(extra: Record<string, unknown>) {
  const { transport, calls } = fakeTransport(homeHandlers("CN", extra));
  await renderPortal(<HomeScreen />, testApi(transport));
  await fireEvent.press(await screen.findByTestId("journey-now"));
  await fireEvent.press(await screen.findByTestId("step-toggle-cn-7-visa"));
  await screen.findByTestId("link-insurance");
  return calls;
}

describe("видео в шагах пути", () => {
  it("ролик опубликован: ссылка у пункта открывает страницу плеера сайта в браузере", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const calls = await openVisaStep({ portal_timeline_videos_v1: [VIDEO] });
    const link = await screen.findByTestId("link-insurance-video");
    expect(link).toHaveTextContent("Видео: как оплатить страховку");
    expect(link.props.accessibilityLabel).toMatch(/^Видео: как оплатить страховку \(/u);
    // Второй ключ не опубликован: его ссылки нет и на шаге 8.
    await fireEvent.press(screen.getByTestId("step-toggle-cn-8-arrival"));
    expect(screen.queryByTestId("link-treatment-video")).toBeNull();
    await fireEvent.press(link);
    expect(open).toHaveBeenCalledWith("https://portal.example.test/videos/cn-insurance-buy?lang=ru");
    expect(calls.find((call) => call.name === "portal_timeline_videos_v1")?.args ?? {}).toEqual({});
  });

  it.each([
    ["ничего не опубликовано", []],
    ["RPC ещё нет (миграция не применена)", undefined],
    ["сбой чтения", failure(null, 503)],
    ["кривая строка", [{ ...VIDEO, youtube_id: "bad" }]],
  ])("%s: видео-ссылки нет, ссылка lxbx.net остаётся", async (_label, answer) => {
    const calls = await openVisaStep(answer === undefined ? {} : { portal_timeline_videos_v1: answer });
    await waitFor(() => expect(calls.map((call) => call.name)).toContain("portal_timeline_videos_v1"));
    expect(screen.getByTestId("link-insurance")).toBeTruthy();
    expect(screen.queryByTestId("link-insurance-video")).toBeNull();
  });
});
