// Беседа в новом виде (30.11.2026): шапка, обои, пузыри с именем отправителя у первого входящего группы, карточка документа и поле
// ввода с панелью эмодзи. Поведение отправки, «прочитано» и читалки проверено в ChatScreen.test.tsx.
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { StyleSheet } from "react-native";

import { buildEntries, ChatScreen } from "@/features/inbox/ChatScreen";
import { EMOJI, insertEmoji } from "@/features/inbox/ChatComposer";
import { MSG_A, MSG_B, MSG_C, chatMessage, chatPage } from "@/test-fixtures/inbox";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";
import { tokensFor } from "@/theme/ThemeProvider";

jest.mock("@/features/inbox/useInboxBack", () => ({ useInboxBack: () => ({ label: "Назад", onPress: () => undefined }) }));
jest.mock("expo-router", () => ({
  router: { navigate: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
  usePathname: () => "/messages/chat",
}));
jest.mock("@/features/inbox/visibility", () => ({ useScreenVisible: jest.fn(() => true) }));
const navigate = router.navigate as jest.Mock;
beforeEach(() => navigate.mockClear());

const PAGE = chatPage([chatMessage(MSG_B, "12", false, "Принесите оригинал паспорта", "2026-09-07T08:30:00+00:00"), chatMessage(MSG_A, "11", true, "Здравствуйте", "2026-09-07T08:00:00+00:00")]);
const open = async (page: unknown = PAGE) => {
  const { transport, calls } = fakeTransport({ portal_case_chat_page_v1: page, mark_own_case_chat_notifications_read_v1: null });
  await renderPortal(<ChatScreen />, testApi(transport));
  return calls;
};

describe("Чат: шапка и обои", () => {
  it("шапка: стрелка «назад» и «Команда EVO» заголовком, подписи «Куратор и команда отвечают здесь» под ним нет; за лентой обои с узором", async () => {
    await open();
    await screen.findByText("Здравствуйте");
    expect(screen.getByTestId("chat-back").props.accessibilityLabel).toBe("Назад");
    expect(screen.getByRole("header")).toHaveTextContent("Команда EVO");
    expect(screen.queryByText("Куратор и команда отвечают здесь")).toBeNull();
    // обои - только рисунок: читалка его не видит, нажатия проходят к ленте
    const wallpaper = screen.getByTestId("chat-wallpaper", { includeHiddenElements: true });
    expect(wallpaper.props.pointerEvents).toBe("none");
    expect(wallpaper.props.accessibilityElementsHidden).toBe(true);
  });

  it("шапка без зазора сверху: экран и шапка цвета поверхности, без отступа над шапкой; снизу одна волосяная линия цвета линии", async () => {
    await open();
    await screen.findByText("Здравствуйте");
    const tokens = tokensFor("light");
    const chat = StyleSheet.flatten(screen.getByTestId("chat-screen").props.style);
    expect(chat.backgroundColor).toBe(tokens.surface);
    expect(chat.paddingTop ?? 0).toBe(0);
    expect(chat.marginTop ?? 0).toBe(0);
    const header = StyleSheet.flatten(screen.getByTestId("chat-header").props.style);
    expect(header.backgroundColor).toBe(tokens.surface);
    expect(header.marginTop ?? 0).toBe(0);
    expect(header.borderTopWidth ?? 0).toBe(0);
    expect(header.borderBottomWidth).toBe(StyleSheet.hairlineWidth);
    expect(header.borderBottomColor).toBe(tokens.line);
  });
});

describe("Чат: пузыри", () => {
  it("имя отправителя - только у первого входящего группы; группа рвётся на своём сообщении, смене автора и новом дне", () => {
    const curator = (id: string, seq: string, at: string) => ({ ...chatMessage(id, seq, false, "x", at), authorName: "Куратор EVO" });
    const messages = [
      curator(MSG_A, "11", "2026-09-07T08:00:00+00:00"),
      curator(MSG_B, "12", "2026-09-07T08:01:00+00:00"),
      chatMessage(MSG_C, "13", true, "мой", "2026-09-07T08:02:00+00:00"),
      curator("a0000000-0000-4000-8000-000000000004", "14", "2026-09-07T08:03:00+00:00"),
      chatMessage("a0000000-0000-4000-8000-000000000005", "15", false, "другой автор", "2026-09-07T08:04:00+00:00"),
      curator("a0000000-0000-4000-8000-000000000006", "16", "2026-09-08T08:00:00+00:00"),
    ];
    const flags = buildEntries(messages, [], "ru", "Сегодня", "2026-09-08T10:00:00+00:00").flatMap((entry) => (entry.kind === "message" ? [entry.groupStart] : []));
    expect(flags).toEqual([true, false, true, true, true, true]);
  });

  it("на экране имя автора стоит один раз на группу входящих, время - внутри пузыря", async () => {
    const page = chatPage([
      chatMessage(MSG_C, "13", false, "Второе от команды", "2026-09-07T08:40:00+00:00"),
      chatMessage(MSG_B, "12", false, "Первое от команды", "2026-09-07T08:30:00+00:00"),
      chatMessage(MSG_A, "11", true, "Здравствуйте", "2026-09-07T08:00:00+00:00"),
    ]);
    await open(page);
    await screen.findByText("Второе от команды");
    // заголовок шапки и одно имя на группу из двух входящих
    expect(screen.getAllByText("Команда EVO")).toHaveLength(2);
    expect(screen.getByText("14:40")).toBeTruthy();
  });

  it("документ в сообщении команды: карточка «Документ: …» ведёт в «Документы»; выдуманного статуса документа нет", async () => {
    const withDocument = { ...chatMessage(MSG_C, "13", false, "Посмотрите, пожалуйста", "2026-09-07T09:00:00+00:00"), attachmentKind: "document", attachmentLabel: "Фото" } as unknown as ReturnType<typeof chatMessage>;
    await open(chatPage([withDocument, ...PAGE.messages]));
    const card = await screen.findByTestId("chat-attachment");
    expect(card.props.accessibilityRole).toBe("link");
    expect(within(card).getByText("Документ: Фото")).toBeTruthy();
    expect(screen.queryByText("Нужно исправить")).toBeNull();
    await fireEvent.press(card);
    expect(navigate).toHaveBeenCalledWith("/documents");
  });
});

describe("Чат: эмодзи", () => {
  it("значок встаёт на место курсора или выделения; за предел длины текст не выходит", () => {
    expect(insertEmoji("Да", "👍", null)).toEqual({ text: "Да👍", caret: 4 });
    expect(insertEmoji("Добрый день", "🙂", { start: 6, end: 6 })).toEqual({ text: "Добрый🙂 день", caret: 8 });
    expect(insertEmoji("Добрый день", "🙂", { start: 7, end: 11 })).toEqual({ text: "Добрый 🙂", caret: 9 });
    expect(insertEmoji("x".repeat(1999), "🙂", null)).toBeNull(); // 1999 + 2 > 2000
    expect(EMOJI).toHaveLength(40);
    expect(new Set(EMOJI).size).toBe(40);
  });

  it("кнопка эмодзи открывает панель, нажатый значок попадает в черновик и появляется «Отправить»; повторное нажатие возвращает клавиатуру", async () => {
    await open();
    await screen.findByText("Здравствуйте");
    expect(screen.queryByTestId("chat-emoji-panel")).toBeNull();
    const toggle = screen.getByTestId("chat-emoji");
    expect(toggle.props.accessibilityLabel).toBe("Эмодзи");
    await fireEvent.press(toggle);
    expect(screen.getByTestId("chat-emoji-panel")).toBeTruthy();
    expect(screen.getByTestId("chat-emoji").props.accessibilityLabel).toBe("Клавиатура");
    await fireEvent.press(screen.getByTestId("chat-emoji-0"));
    expect(screen.getByTestId("chat-input").props.value).toBe(EMOJI[0]);
    expect(screen.getByTestId("chat-send")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("chat-emoji"));
    expect(screen.queryByTestId("chat-emoji-panel")).toBeNull();
  });

  it("нажатие на поле закрывает панель эмодзи", async () => {
    await open();
    await screen.findByText("Здравствуйте");
    await fireEvent.press(screen.getByTestId("chat-emoji"));
    expect(screen.getByTestId("chat-emoji-panel")).toBeTruthy();
    await fireEvent(screen.getByTestId("chat-input"), "focus");
    expect(screen.queryByTestId("chat-emoji-panel")).toBeNull();
  });

  it("эмодзи отправляются вместе с текстом", async () => {
    const { transport, calls } = fakeTransport({
      portal_case_chat_page_v1: PAGE,
      mark_own_case_chat_notifications_read_v1: null,
      portal_case_chat_post_v1: (args: Record<string, unknown> | undefined) => ({ requestId: String(args?.p_request_id), messageId: "c0000000-0000-4000-8000-0000000000aa", sequenceId: "13", createdAt: "2026-09-07T09:00:00+00:00", mode: "portal_post", studentCaseId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }),
    });
    await renderPortal(<ChatScreen />, testApi(transport));
    await screen.findByText("Здравствуйте");
    await fireEvent.changeText(screen.getByTestId("chat-input"), "Спасибо");
    await fireEvent.press(screen.getByTestId("chat-emoji"));
    await fireEvent.press(screen.getByTestId("chat-emoji-17")); // 👍
    await fireEvent.press(screen.getByTestId("chat-send"));
    await waitFor(() => expect(screen.queryByTestId("outbox-sending")).toBeNull());
    const post = calls.find((call) => call.name === "portal_case_chat_post_v1");
    expect(post?.args).toMatchObject({ p_body: `Спасибо${EMOJI[17]}` });
  });
});
