// «Чаты» (новый вид 30.11.2026): список бесед как в Telegram - «Команда EVO», «Что нового» и Эви (только где приложение пускает
// к Эви: согласие на ИИ не отозвано и ключ на сервере есть или не узнан).
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";

import { InboxScreen } from "@/features/inbox/InboxScreen";
import { MSG_A, MSG_B, chatMessage, chatPage } from "@/test-fixtures/inbox";
import { helpPageRow } from "@/test-fixtures/program-decisions";
import { NOTIFICATION_ROW } from "@/test-fixtures/rpc-rows";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
  usePathname: () => "/messages",
}));
const navigate = router.navigate as jest.Mock;
const AUTH = "11111111-1111-4111-8111-111111111111";

// Есть ли у сервера ключ Эви: GET маршрута Эви. Сети нет - подмена `fetch` на границе приложения (как в проверках «Профессий»).
const eviAnswer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });
let eviFetch: () => Promise<Response> = eviAnswer({ available: true });
const realFetch = globalThis.fetch;
const fetchMock = jest.fn((_url: string, _init?: RequestInit) => eviFetch());
beforeEach(() => {
  navigate.mockClear();
  eviFetch = eviAnswer({ available: true });
  fetchMock.mockClear();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
// Чтения, которых экран не дожидался (ключ Эви), доигрывают внутри act, пока экран ещё на месте.
afterEach(async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

const GRANTED = { status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-01T10:00:00Z", currentPolicyVersion: "2026-10-25" };
const DECLINED = { ...GRANTED, status: "declined" };
const CHAT_ROW = { ...NOTIFICATION_ROW, notification_id: "66666666-6666-4666-8666-666666666668", category: "case", event_code: "case_chat_message", subject_label: "текст по-русски", created_at: "2026-09-07T09:00:00+00:00" };
const handlers = (extra: Record<string, unknown> = {}) => ({
  student_portal_notifications_v2: [NOTIFICATION_ROW, CHAT_ROW],
  portal_case_chat_page_v1: chatPage([chatMessage(MSG_A, "11", false, "Принесите оригинал", "2020-01-01T08:00:00+00:00")]),
  case_help_workspace_v1: helpPageRow([]),
  portal_ai_consent_get_v1: GRANTED,
  ...extra,
});

describe("Чаты: список бесед", () => {
  it("заголовок «Чаты»; три беседы по порядку: команда, «Что нового», Эви", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    expect(await screen.findByText("Принесите оригинал")).toBeTruthy();
    expect(screen.getByTestId("title-messages")).toHaveTextContent("Чаты");
    expect(screen.queryByText("Входящие")).toBeNull();
    // список назван для читалки (веб: InboxList aria-label = listAria)
    const list = screen.getByLabelText("Переписка и новости");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(within(list).getAllByRole("button").map((row) => row.props.testID)).toEqual(["inbox-chat", "inbox-updates", "inbox-evi"]);
  });

  it("беседа с командой: последнее сообщение и его время за любой день; новые от команды - точка без числа, читалке - словами", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    expect(await screen.findByText("Принесите оригинал")).toBeTruthy();
    // время последнего сообщения стоит за любой день, не только за сегодняшний (веб: chatTime), 08:00 UTC = 14:00 в Бишкеке
    expect(screen.getAllByText("14:00").length).toBeGreaterThanOrEqual(1);
    // одно непрочитанное уведомление о сообщениях на дело: числа сообщений нет, поэтому точка, а не выдуманное число
    expect(await screen.findByTestId("inbox-chat-dot")).toBeTruthy();
    expect(screen.queryByTestId("inbox-chat-badge")).toBeNull();
    expect(screen.getByTestId("inbox-chat").props.accessibilityLabel).toBe("Команда EVO. Принесите оригинал. Есть новые сообщения");
    await fireEvent.press(screen.getByTestId("inbox-chat"));
    expect(navigate).toHaveBeenCalledWith("/messages/chat");
  });

  it("«Что нового»: число непрочитанных уведомлений и время последнего; без новых от команды у беседы точки нет", async () => {
    const readChat = { ...CHAT_ROW, read_at: "2026-09-07T10:00:00+00:00" };
    const { transport } = fakeTransport(handlers({ student_portal_notifications_v2: [readChat, NOTIFICATION_ROW] }));
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    // счётчик читается другим запросом (уведомления), чем последнее сообщение (чат): ждём его отдельно
    const badge = await screen.findByTestId("inbox-updates-badge");
    expect(badge).toHaveTextContent("1");
    // время самой новой новости (09:00 UTC = 15:00 в Бишкеке) у строки ленты
    expect(within(screen.getByTestId("inbox-updates")).getByText("15:00")).toBeTruthy();
    expect(screen.queryByTestId("inbox-chat-dot")).toBeNull();
    expect(screen.getByTestId("inbox-updates").props.accessibilityLabel).toContain("Новых: 1");
    await fireEvent.press(screen.getByTestId("inbox-updates"));
    expect(navigate).toHaveBeenCalledWith("/messages/updates");
  });

  it("своё последнее сообщение в превью беседы подписано «Вы: »; сообщение команды - без подписи", async () => {
    const page = chatPage([chatMessage(MSG_B, "12", true, "Спасибо, принесу", "2020-01-01T09:00:00+00:00"), chatMessage(MSG_A, "11", false, "Принесите оригинал", "2020-01-01T08:00:00+00:00")]);
    const { transport } = fakeTransport(handlers({ portal_case_chat_page_v1: page }));
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    const row = await screen.findByTestId("inbox-chat");
    expect(await within(row).findByText("Вы: Спасибо, принесу")).toBeTruthy();
    expect(within(row).queryByText("Принесите оригинал")).toBeNull();
    // точка «есть новые» читается другим запросом (уведомления): ждём её, прежде чем читать подпись целиком
    expect(await screen.findByTestId("inbox-chat-dot")).toBeTruthy();
    expect(screen.getByTestId("inbox-chat").props.accessibilityLabel).toBe("Команда EVO. Вы: Спасибо, принесу. Есть новые сообщения");
  });

  it("кыргызский язык: своё последнее сообщение подписано «Сиз: »", async () => {
    const page = chatPage([chatMessage(MSG_B, "12", true, "Рахмат", "2020-01-01T09:00:00+00:00")]);
    const { transport } = fakeTransport(handlers({ portal_case_chat_page_v1: page }));
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }), "ky");
    expect(await within(await screen.findByTestId("inbox-chat")).findByText("Сиз: Рахмат")).toBeTruthy();
  });

  it("Эви: имя с меткой «ИИ», под именем её роль, а не приветствие (оно читалось бы как последнее сообщение); ведёт в разговор с Эви", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    const row = await screen.findByTestId("inbox-evi");
    expect(within(row).getByText("Эви")).toBeTruthy();
    expect(within(row).getByText("ИИ")).toBeTruthy();
    expect(within(row).getByText("ИИ-профориентатор EVO")).toBeTruthy();
    expect(within(row).queryByText(/^Привет! Я Эви\./)).toBeNull();
    expect(row.props.accessibilityLabel).toBe("Эви, ИИ. ИИ-профориентатор EVO");
    await fireEvent.press(row);
    // `from=chats`: стрелка Эви подписана «Чаты» и возвращает сюда (app/(app)/professions/evi.tsx).
    expect(navigate).toHaveBeenCalledWith("/professions/evi?from=chats");
  });

  it("согласие на ИИ-помощников отозвано: строки Эви нет", async () => {
    const { transport, calls } = fakeTransport(handlers({ portal_ai_consent_get_v1: DECLINED }));
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    expect(await screen.findByText("Принесите оригинал")).toBeTruthy();
    await waitFor(() => expect(calls.some((call) => call.name === "portal_ai_consent_get_v1")).toBe(true));
    await waitFor(() => expect(screen.queryByTestId("inbox-evi")).toBeNull());
    expect(screen.getByTestId("inbox-updates")).toBeTruthy();
  });

  it("на сервере нет ключа Эви: строки Эви нет", async () => {
    eviFetch = eviAnswer({ available: false });
    const { transport } = fakeTransport(handlers());
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }));
    expect(await screen.findByText("Принесите оригинал")).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId("inbox-evi")).toBeNull());
  });

  it("кыргызский язык: заголовок и метка из словарей приложения", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<InboxScreen />, testApi(transport, { userKey: AUTH }), "ky");
    expect(await screen.findByTestId("inbox-evi")).toBeTruthy();
    expect(screen.getByTestId("title-messages")).toHaveTextContent("Чаттар");
    expect(within(screen.getByTestId("inbox-evi")).getByText("ЖИ")).toBeTruthy();
  });
});
