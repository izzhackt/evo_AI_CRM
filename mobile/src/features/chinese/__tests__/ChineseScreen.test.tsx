// «Китайский» в приложении: карточка следующего урока по настоящему пути приложения (чтение, запись, отмена через RPC) на поддельном
// транспорте. Данные синтетические; проверяется поведение: что видит студент и какие вызовы уходят.
import { act, fireEvent, screen } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import { Linking, Text } from "react-native";

import { ChineseScreen } from "@/features/chinese/ChineseScreen";
import { useChineseAccess } from "@/features/chinese/queries";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock("expo-router", () => ({
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
  router: { navigate: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const LESSON_ID = "41700000-0000-4000-8000-000000000001";
const URL_OK = "https://zoom.example.invalid/j/1234567890";
const lesson = (patch: Record<string, unknown> = {}) => ({
  id: LESSON_ID, startsAt: "2026-12-12T05:00:00Z", title: "Урок 4 · Время и даты", signedUp: false, signedUpAt: null, joinUrl: null, ...patch,
});
const open = { audience: "prospect", lesson: lesson() };
const signed = { audience: "prospect", lesson: lesson({ signedUp: true, signedUpAt: "2026-12-10T08:00:00Z", joinUrl: URL_OK }) };

async function render(handlers: Record<string, unknown>, tier: "approved" | "assisted" = "approved") {
  // Курсов в этих проверках нет: раздел с одним уроком.
  const fake = fakeTransport({ portal_chinese_courses_v1: { audience: "prospect", courses: [] }, ...handlers });
  const view = await renderPortal(<ChineseScreen />, testApi(fake.transport, { tier }));
  return { ...fake, ...view };
}

beforeEach(() => jest.mocked(Clipboard.setStringAsync).mockClear());

describe("карточка следующего урока", () => {
  it("без записи: название, время по Бишкеку, «Бесплатно» и «Записаться»; ссылки на урок на экране нет", async () => {
    await render({ portal_chinese_lesson_v1: open });
    expect(await screen.findByText("Урок 4 · Время и даты")).toBeTruthy();
    expect(screen.getByTestId("chinese-lesson-when")).toHaveTextContent(/11:00/u);
    expect(screen.getByText("Бесплатно")).toBeTruthy();
    expect(screen.getByTestId("chinese-sign-up")).toHaveTextContent("Записаться");
    expect(screen.queryByTestId("chinese-join")).toBeNull();
    expect(screen.queryByText(/zoom\.example/u)).toBeNull();
  });

  it("запись: одна запись с id урока, затем «Вы записаны», красная «Перейти к уроку» и строка ссылки", async () => {
    const { calls } = await render({ portal_chinese_lesson_v1: open, portal_chinese_lesson_sign_up_v1: signed });
    await fireEvent.press(await screen.findByTestId("chinese-sign-up"));
    expect(await screen.findByTestId("chinese-signed")).toHaveTextContent("Вы записаны");
    const writes = calls.filter((call) => call.name === "portal_chinese_lesson_sign_up_v1");
    expect(writes).toHaveLength(1);
    expect(writes[0].args).toMatchObject({ p_lesson_id: LESSON_ID });
    expect(typeof writes[0].args?.p_request_id).toBe("string");
    expect(screen.getByTestId("chinese-join")).toHaveTextContent("Перейти к уроку");
    expect(screen.getByTestId("chinese-link-text")).toHaveTextContent("zoom.example.invalid/j/1234567890");
    expect(screen.queryByTestId("chinese-sign-up")).toBeNull();
  });

  it("записан: «Перейти к уроку» открывает ссылку, «Скопировать» кладёт её в буфер", async () => {
    const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render({ portal_chinese_lesson_v1: signed });
    await fireEvent.press(await screen.findByTestId("chinese-join"));
    expect(openUrl).toHaveBeenCalledWith(URL_OK);
    await act(async () => { await fireEvent.press(screen.getByTestId("chinese-copy")); });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(URL_OK);
    expect(await screen.findByText("Скопировано")).toBeTruthy();
    openUrl.mockRestore();
  });

  it("«Отменить запись» возвращает «Записаться» и убирает ссылку", async () => {
    const { calls } = await render({ portal_chinese_lesson_v1: signed, portal_chinese_lesson_cancel_v1: open });
    await fireEvent.press(await screen.findByTestId("chinese-cancel"));
    expect(await screen.findByTestId("chinese-sign-up")).toBeTruthy();
    expect(screen.queryByTestId("chinese-join")).toBeNull();
    expect(calls.filter((call) => call.name === "portal_chinese_lesson_cancel_v1")).toHaveLength(1);
  });

  it("урок сняли, пока экран был открыт (конфликт): показывается актуальная карточка и подпись об этом", async () => {
    const fresh = { audience: "prospect", lesson: lesson({ id: "41700000-0000-4000-8000-000000000002", title: "Урок 5" }) };
    let reads = 0;
    await render({
      portal_chinese_lesson_v1: () => (++reads === 1 ? open : fresh),
      portal_chinese_lesson_sign_up_v1: failure("PT409", 409),
    });
    await fireEvent.press(await screen.findByTestId("chinese-sign-up"));
    expect(await screen.findByText("Урок 5")).toBeTruthy();
    expect(screen.getByTestId("chinese-changed")).toBeTruthy();
  });

  it("сбой записи не выдаётся за успех: остаётся «Записаться» и сообщение", async () => {
    await render({ portal_chinese_lesson_v1: open, portal_chinese_lesson_sign_up_v1: failure("XX000", 500) });
    await fireEvent.press(await screen.findByTestId("chinese-sign-up"));
    expect(await screen.findByTestId("chinese-error")).toBeTruthy();
    expect(screen.queryByTestId("chinese-signed")).toBeNull();
  });

  it("ответ базы неверной формы не рисуется половинной карточкой", async () => {
    await render({ portal_chinese_lesson_v1: { audience: "prospect", lesson: { id: "bad" } } });
    expect(await screen.findByTestId("chinese-load-error")).toBeTruthy();
    expect(screen.queryByTestId("chinese-lesson-card")).toBeNull();
  });
});

describe("без урока и записи уроков", () => {
  const recording = (n: number, patch: Record<string, unknown> = {}) => ({
    id: `42200000-0000-4000-8000-00000000010${n}`, title: `Урок ${n} · Приветствие`, url: `https://rec.example.invalid/${n}`, addedAt: "2026-12-10T08:00:00Z", ...patch,
  });

  it("ни урока, ни курсов: одно пустое состояние; пока записей нет, раздела «Записи уроков» на экране нет вовсе", async () => {
    await render({ portal_chinese_lesson_v1: { audience: "prospect", lesson: null, recordings: [] } });
    expect(await screen.findByTestId("chinese-empty")).toBeTruthy();
    expect(screen.queryByTestId("chinese-lesson-card")).toBeNull();
    expect(screen.queryByText("Записи уроков")).toBeNull();
    expect(screen.queryByTestId("chinese-recordings")).toBeNull();
    expect(screen.queryByTestId("chinese-sign-up")).toBeNull();
  });

  it("ответ без ключа записей (старая база) читается как «записей нет»", async () => {
    await render({ portal_chinese_lesson_v1: open });
    expect(await screen.findByText("Урок 4 · Время и даты")).toBeTruthy();
    expect(screen.queryByTestId("chinese-recordings")).toBeNull();
  });

  it("записи показаны списком (тема и дата) даже без записи на урок; нажатие открывает ссылку", async () => {
    const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render({ portal_chinese_lesson_v1: { ...open, recordings: [recording(2), recording(1), recording(3, { url: "http://rec.example.invalid/3" })] } });
    expect(await screen.findByText("Записи уроков")).toBeTruthy();
    const rows = screen.getAllByTestId("chinese-recording");
    // Запись с небезопасной ссылкой отброшена, порядок базы (новые первыми) сохранён.
    expect(rows).toHaveLength(2);
    expect(screen.getByText("Урок 2 · Приветствие")).toBeTruthy();
    expect(screen.getAllByText("10.12.2026")).toHaveLength(2);
    expect(screen.queryByTestId("chinese-join")).toBeNull();
    await fireEvent.press(rows[0]);
    expect(openUrl).toHaveBeenCalledWith("https://rec.example.invalid/2");
    openUrl.mockRestore();
  });
});

function Probe() {
  const access = useChineseAccess();
  return <Text>{access.pending ? "pending" : access.available ? "available" : "closed"}</Text>;
}

describe("кому виден раздел", () => {
  const choice = (country: string | null) => ({ student_country_choice_v1: country ? { country, source: "saved", savedAt: "2026-12-01T00:00:00Z" } : { country: null, source: "none", savedAt: null } });
  const probe = async (tier: "approved" | "assisted", handlers: Record<string, unknown>) => {
    const fake = fakeTransport(handlers);
    await renderPortal(<Probe />, testApi(fake.transport, { tier }));
    return fake;
  };

  it("не клиент видит всегда, что бы ни было с выбором страны", async () => {
    await probe("approved", { student_country_choice_v1: failure("XX000", 500) });
    expect(await screen.findByText("available")).toBeTruthy();
  });

  it("клиент с Китаем видит; с другой страной, без выбора и при сбое чтения выбора - нет", async () => {
    await probe("assisted", choice("CN"));
    expect(await screen.findByText("available")).toBeTruthy();
  });
  it.each([["MY", choice("MY")], ["без выбора", choice(null)], ["сбой", { student_country_choice_v1: failure("XX000", 500) }]])("клиент: %s - закрыт", async (_name, handlers) => {
    await probe("assisted", handlers);
    expect(await screen.findByText("closed")).toBeTruthy();
  });
});
