// Чат: смещение клавиатуры на iPhone равно отступу безопасной зоны (верхней полосы с ☰ больше нет, новый вид 30.11.2026)
// плюс карточка «Не удалось обновить уведомления», пока она стоит в потоке над экраном (`shell/top-chrome.ts`).
import { screen } from "@testing-library/react-native";
import { Platform } from "react-native";

import { ChatScreen } from "@/features/inbox/ChatScreen";
import { reportTopNoticeHeight } from "@/shell/top-chrome";
import { MSG_A, chatMessage, chatPage } from "@/test-fixtures/inbox";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

// Стрелка «назад» (`useInboxBack`) читает состояние настоящего навигатора, которого в этом тесте нет: она проверена на настоящем
// expo-router в `src/__tests__/app-layout-inbox-back.test.tsx` (подмена состояния навигации прежде и скрывала ошибку подписи).
// Здесь нужна только кнопка, поэтому хук заменён.
jest.mock("@/features/inbox/useInboxBack", () => ({ useInboxBack: () => ({ label: "Назад", onPress: () => undefined }) }));
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
  usePathname: () => "/messages/chat",
}));
jest.mock("@/features/inbox/visibility", () => ({ useScreenVisible: jest.fn(() => true) }));
// Настоящий `KeyboardAvoidingView` в дереве испытаний не виден (только его вложенный `View`), поэтому заменён: он отдаёт смещение наружу
// обычным свойством.
jest.mock("react-native/Libraries/Components/Keyboard/KeyboardAvoidingView", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    __esModule: true,
    default: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement(View, props as never, children),
  };
});

afterEach(() => reportTopNoticeHeight(0));

describe("Чат: смещение клавиатуры", () => {
  it("iPhone: смещение - отступ безопасной зоны (47), верхней полосы нет", async () => {
    const { transport } = fakeTransport({ portal_case_chat_page_v1: chatPage([chatMessage(MSG_A, "11", false, "Здравствуйте")]), mark_own_case_chat_notifications_read_v1: null });
    await renderPortal(<ChatScreen />, testApi(transport));
    expect(Platform.OS).toBe("ios");
    expect((await screen.findByTestId("chat-screen")).props.keyboardVerticalOffset).toBe(47);
  });

  it("карточка «Не удалось обновить уведомления» стоит в потоке над экраном: её высота входит в смещение (иначе поле ввода остаётся под клавиатурой)", async () => {
    reportTopNoticeHeight(60);
    const { transport } = fakeTransport({ portal_case_chat_page_v1: chatPage([chatMessage(MSG_A, "11", false, "Здравствуйте")]), mark_own_case_chat_notifications_read_v1: null });
    await renderPortal(<ChatScreen />, testApi(transport));
    expect((await screen.findByTestId("chat-screen")).props.keyboardVerticalOffset).toBe(47 + 60);
  });
});
