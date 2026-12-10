// Вкладка «Ещё» нового вида (30.11.2026): карточка профиля (буква имени, имя, страна и набор как в шапке «Главной»), «Оплата» со
// следующим платежом только у сопровождаемого, группа «Выбор»: профессии с «Подбор с Эви», где Эви доступна («Университеты» с 02.12.2026
// - на «Учёбе», замечание шефа). Чтения идут по настоящему пути приложения на поддельном транспорте (ключ Эви - подменённый `fetch`);
// данные синтетические.
import { act, fireEvent, screen, within } from "@testing-library/react-native";
import { router } from "expo-router";
import { Alert, StyleSheet } from "react-native";
import * as studentJourney from "@web/lib/portal/student-journey";

import { MoreScreen } from "@/features/hub/MoreScreen";
import { lightTokens } from "@/theme/tokens.generated";
import { restoreNow, saved, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { paymentCenterRow, paymentDueRow } from "@/test-fixtures/rpc-rows";
import { fakeTransport } from "@/test-fixtures/universities";

let mockSignOut: jest.Mock = jest.fn(async () => undefined);
// «Сейчас» экрана - `useHomeNow` (часы сервера); по умолчанию он отдаёт настоящие часы теста, а одна проверка подменяет его значение.
const mockUseHomeNow = jest.fn();
jest.mock("@/features/home/useHomeNow", () => {
  const actual = jest.requireActual<typeof import("@/features/home/useHomeNow")>("@/features/home/useHomeNow");
  return { ...actual, useHomeNow: (...args: Parameters<typeof actual.useHomeNow>) => mockUseHomeNow(...args) };
});
jest.mock("@/session/SessionProvider", () => ({ useSession: () => ({ signOut: (...args: unknown[]) => mockSignOut(...args) }) }));
jest.mock("expo-router", () => ({
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
  router: { navigate: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;
const GRANTED = { status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-01T10:00:00Z", currentPolicyVersion: "2026-10-25" };
const DECLINED = { ...GRANTED, status: "declined" };

// Есть ли у сервера ключ Эви: ответ GET маршрута Эви. Сети нет - подмена `fetch` на границе приложения.
let eviAvailable: unknown = true;
const realFetch = globalThis.fetch;
beforeEach(() => {
  mockUseHomeNow.mockImplementation(() => new Date("2026-09-08T05:00:00Z"));
  setNow("2026-09-08T05:00:00Z");
  eviAvailable = true;
  jest.mocked(router.navigate).mockClear();
  globalThis.fetch = jest.fn(async () => new Response(JSON.stringify({ available: eviAvailable }), { status: 200 })) as unknown as typeof fetch;
});
afterEach(async () => {
  // Запросы, которые экран не дожидался (ключ Эви), доигрывают внутри act, пока экран ещё на месте.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  globalThis.fetch = realFetch;
  restoreNow();
});

function handlers(extra: Record<string, unknown> = {}) {
  return {
    student_country_choice_v1: saved("CN"),
    student_portal_payment_center_v1: paymentCenterRow(),
    portal_ai_consent_get_v1: GRANTED,
    ...extra,
  };
}

async function open(extra: Record<string, unknown> = {}, tier: "assisted" | "approved" = "assisted", lang: "ru" | "ky" = "ru") {
  const fake = fakeTransport(handlers(extra));
  const view = await renderPortal(<MoreScreen />, testApi(fake.transport, { tier }), lang);
  await screen.findByTestId("more-profile-sub");
  return { ...fake, ...view };
}

describe("оглавление «Ещё»", () => {
  it("крупный заголовок «Ещё»; язык и три варианта темы - в «Профиле», здесь только кнопка темы и «Выйти»", async () => {
    await open();
    expect(screen.getByTestId("title-more")).toHaveTextContent("Ещё");
    expect(flat(screen.getByTestId("title-more"))).toMatchObject({ fontSize: 30, fontFamily: "GolosText-Bold" });
    // «Выйти» только здесь, строкой `more-sign-out` (в «Профиле» её нет с 10.12.2026).
    expect(screen.queryByTestId("sign-out")).toBeNull();
    expect(screen.getByTestId("more-sign-out")).toBeTruthy();
    expect(screen.getByTestId("theme-toggle")).toBeTruthy();
  });

  it("профиль: имя и «Китай · набор на …» как в шапке «Главной», без буквы имени в круге; ведёт в «Профиль»", async () => {
    await open();
    const card = screen.getByTestId("more-profile");
    // Решение владельца 07.12.2026: инициалов нет - ни буквы имени отдельно от имени, даже скрытой от читалки.
    expect(within(card).queryByText("Т", { includeHiddenElements: true })).toBeNull();
    expect(screen.getByTestId("more-profile-name")).toHaveTextContent("Тест Студентов");
    expect(screen.getByTestId("more-profile-sub")).toHaveTextContent(/^Китай · набор на сентябрь 2027 года$/);
    expect(card.props.accessibilityLabel).toBe("Профиль. Тест Студентов. Китай · набор на сентябрь 2027 года");
    await fireEvent.press(card);
    expect(router.navigate).toHaveBeenCalledWith("/profile");
  });
});

describe("«Оплата» (только сопровождаемый)", () => {
  it("сумма к оплате и срок следующего транша, как в «Как оплатить»; ведёт в «Оплату»", async () => {
    await open();
    const next = within(await screen.findByTestId("more-payments-next"));
    // Остаток 60 USD минус чек на 40 на проверке = 20 к оплате.
    // сумма - моноширинным (JetBrains Mono), как все суммы приложения; срок под ней - обычный текст
    expect(flat(next.getByText(/^20\s\$$/))).toMatchObject({ fontFamily: "JetBrainsMono-Medium" });
    expect(next.getByText("до 01.12.2026")).toBeTruthy();
    expect(flat(next.getByText("до 01.12.2026")).color).toBe(lightTokens.text2);
    await fireEvent.press(screen.getByTestId("more-payments"));
    expect(router.navigate).toHaveBeenCalledWith("/payments");
  });

  it("просрочено: срок словом «просрочено» цветом ошибки", async () => {
    await open({ student_portal_payment_center_v1: paymentCenterRow({ dues: [paymentDueRow({ overdue: true })] }) });
    const due = within(await screen.findByTestId("more-payments-next")).getByText("просрочено, срок был 01.12.2026");
    expect(flat(due).color).toBe(lightTokens.error);
  });

  it("платежей нет: строка остаётся переходом без суммы", async () => {
    await open({ student_portal_payment_center_v1: paymentCenterRow({ dues: [] }) });
    expect(screen.getByTestId("more-payments")).toBeTruthy();
    expect(screen.queryByTestId("more-payments-next")).toBeNull();
  });

  it("approved: строки «Оплата» нет и платежи не читаются", async () => {
    const { calls } = await open({}, "approved");
    expect(screen.queryByTestId("more-payments")).toBeNull();
    expect(calls.some((call) => call.name === "student_portal_payment_center_v1")).toBe(false);
  });
});

describe("«Выбор»", () => {
  it("«Профессии»: «Подбор с Эви», строка ведёт в раздел; «Университетов» в «Ещё» нет и избранное не читается (с 02.12.2026 они на «Учёбе»)", async () => {
    const { calls } = await open();
    expect(screen.getByText("Выбор").props.accessibilityRole).toBe("header");
    const professions = screen.getByTestId("more-professions");
    expect(await within(professions).findByText("Подбор с Эви")).toBeTruthy();
    expect(professions.props.accessibilityLabel).toBe("Профессии. Подбор с Эви");
    expect(screen.queryByTestId("more-universities")).toBeNull();
    expect(screen.queryByText("Университеты")).toBeNull();
    expect(calls.some((call) => call.name === "student_university_favorites_v1")).toBe(false);
    await fireEvent.press(professions);
    expect(router.navigate).toHaveBeenCalledWith("/professions");
  });

  it("значение стоит справа от названия, а на узком экране (320 pt) уходит строкой под него, не разрываясь посередине", async () => {
    await open();
    await within(screen.getByTestId("more-professions")).findByText("Подбор с Эви");
    expect(flat(screen.getByTestId("more-professions-text"))).toMatchObject({ flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" });
    expect(flat(within(screen.getByTestId("more-professions")).getByText("Подбор с Эви")).textAlign).toBeUndefined();
  });

  it("согласие на ИИ отозвано или у сервера нет ключа Эви: «Подбор с Эви» не обещается", async () => {
    await open({ portal_ai_consent_get_v1: DECLINED });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(within(screen.getByTestId("more-professions")).queryByText("Подбор с Эви")).toBeNull();
    eviAvailable = false;
    await open();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(within(screen.getByTestId("more-professions")).queryByText("Подбор с Эви")).toBeNull();
  });

  it("кыргызский: подписи из словарей", async () => {
    await open({}, "assisted", "ky");
    expect(screen.getByTestId("title-more")).toHaveTextContent("Дагы");
    expect(screen.getByText("Тандоо").props.accessibilityRole).toBe("header");
    expect(within(screen.getByTestId("more-professions")).getByText("Кесиптер")).toBeTruthy();
  });
});

describe("«Выйти» и тема в «Ещё» (#1360, решение 02.10)", () => {
  it("«Выйти» - последняя строка, без стрелки; сначала окно «Выйти из портала?», «Отмена» ничего не делает (10.12.2026)", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await open();
    const row = screen.getByTestId("more-sign-out");
    expect(row).toHaveAccessibleName("Выйти");
    await fireEvent.press(row);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe("Выйти из портала?");
    expect(buttons?.map((b) => [b.text, b.style])).toEqual([
      ["Отмена", "cancel"],
      ["Выйти", "destructive"],
    ]);
    buttons?.[0]?.onPress?.();
    expect(mockSignOut).not.toHaveBeenCalled();
    alert.mockRestore();
  });

  it("подтверждённый выход: «Выходим…», и второе нажатие ничего не делает", async () => {
    let finish: () => void = () => undefined;
    mockSignOut = jest.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await open();
    await act(async () => fireEvent.press(screen.getByTestId("more-sign-out")));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("more-sign-out")).toHaveAccessibleName("Выходим…");
    await fireEvent.press(screen.getByTestId("more-sign-out"));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(screen.getByTestId("more-sign-out")).toHaveAccessibleName("Выйти");
    alert.mockRestore();
  });

  it("у заголовка кнопка темы: одно нажатие - тёмная тема, без захода в «Профиль»", async () => {
    await open();
    const toggle = screen.getByTestId("theme-toggle");
    expect(toggle).toHaveAccessibleName("Тёмная тема");
    expect(toggle.props.accessibilityState).toMatchObject({ checked: false });
    await fireEvent.press(toggle);
    expect(screen.getByTestId("theme-toggle").props.accessibilityState).toMatchObject({ checked: true });
  });
});

describe("«Ещё»: набор считается по часам сервера, а не по часам при отрисовке (код-ревью #1633)", () => {
  it("в расчёт набора уходит `Date`, который держит `useHomeNow`, а не новый `new Date()` с каждой отрисовкой", async () => {
    const held = new Date("2026-09-08T05:00:00Z");
    mockUseHomeNow.mockReturnValue(held);
    const spy = jest.spyOn(studentJourney, "selectStudentJourney");
    try {
      await open();
      const nows = spy.mock.calls.map(([input]) => input.now);
      expect(nows.length).toBeGreaterThan(0);
      for (const now of nows) expect(now).toBe(held);
    } finally {
      spy.mockRestore();
    }
  });
});
