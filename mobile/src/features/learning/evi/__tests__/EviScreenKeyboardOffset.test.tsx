// Эви: смещение клавиатуры на iPhone равно отступу безопасной зоны (верхней полосы с ☰ больше нет, новый вид 30.11.2026)
// плюс карточка «Не удалось обновить уведомления», пока она стоит в потоке над экраном (`shell/top-chrome.ts`).
import { screen } from "@testing-library/react-native";
import { Platform } from "react-native";

import type { EviApi } from "@/features/learning/evi/api";
import { EviScreen } from "@/features/learning/evi/EviScreen";
import { reportTopNoticeHeight } from "@/shell/top-chrome";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn(), dismissTo: jest.fn(), canGoBack: () => false, back: jest.fn() },
  useRouter: () => ({ canGoBack: () => false, back: jest.fn(), navigate: jest.fn() }),
}));
jest.mock("@/ui/useReduceMotion", () => ({ useReduceMotion: () => true }));
jest.mock("@/features/learning/evi/EviRobot", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    ...jest.requireActual("@/features/learning/evi/EviRobot"),
    EviRobot: (props: { testID?: string }) => React.createElement(View, { testID: props.testID ?? "evi-robot", accessibilityElementsHidden: true }),
  };
});
// Настоящий `KeyboardAvoidingView` в дереве испытаний - не виден (только его вложенный `View`), поэтому заменён: он отдаёт смещение
// наружу обычным свойством.
jest.mock("react-native/Libraries/Components/Keyboard/KeyboardAvoidingView", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement(View, props as never, children),
  };
});

const GRANTED = { status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-01T10:00:00Z", currentPolicyVersion: "2026-10-25" };
const api: EviApi = { ask: async () => ({ ok: false, code: "unavailable" }) as never, available: async () => true };

afterEach(() => reportTopNoticeHeight(0));

describe("Эви: смещение клавиатуры", () => {
  it("iPhone: смещение - отступ безопасной зоны (47), верхней полосы нет", async () => {
    const { transport } = fakeTransport({ portal_ai_consent_get_v1: GRANTED });
    await renderPortal(<EviScreen api={api} />, testApi(transport));
    expect(Platform.OS).toBe("ios");
    expect((await screen.findByTestId("evi-screen")).props.keyboardVerticalOffset).toBe(47);
  });

  it("карточка «Не удалось обновить уведомления» стоит в потоке над экраном: её высота входит в смещение", async () => {
    reportTopNoticeHeight(60);
    const { transport } = fakeTransport({ portal_ai_consent_get_v1: GRANTED });
    await renderPortal(<EviScreen api={api} />, testApi(transport));
    expect((await screen.findByTestId("evi-screen")).props.keyboardVerticalOffset).toBe(47 + 60);
  });
});
