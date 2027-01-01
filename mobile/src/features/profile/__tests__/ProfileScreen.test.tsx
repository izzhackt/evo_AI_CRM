import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { router, useLocalSearchParams } from "expo-router";
import { AccessibilityInfo, Linking, ScrollView } from "react-native";

import { getPortalStrings } from "@web/lib/portal/i18n";

import { ProfileScreen } from "@/features/profile/ProfileScreen";
import { saved } from "@/test-fixtures/home";
import { PortalShell, renderPortal, testApi } from "@/test-fixtures/render";
import { validDraft } from "@/test-fixtures/registration";
import { OVERVIEW_ROW, PAYMENT_ROW } from "@/test-fixtures/rpc-rows";
import { failure, fakeTransport } from "@/test-fixtures/universities";

const mockSession = {
  state: { kind: "active", session: { authority: { displayName: "Тест Студентов" } } },
  portalAuth: { changeOwnPassword: jest.fn() },
  signOut: jest.fn(async () => undefined),
};
jest.mock("@/session/SessionProvider", () => ({ useSession: () => mockSession }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { version: "2.0.0" } } }));
jest.mock("@/shell/TabBar", () => ({ TAB_BAR_CLEARANCE: 0 }));

const PROFILE = { displayName: "Тест Студентов", email: "student@example.test", portalLanguage: "ru", caseState: "active", deletionRequestedAt: null };
const CONSENT = { status: null, policyVersion: null, decidedAt: null, currentPolicyVersion: "2026-10-25" };
const GRANTED = { ...CONSENT, status: "granted", policyVersion: "2026-10-25", decidedAt: "2026-11-02T10:00:00+00:00" };

/** Своя анкета студента: ответы только для чтения в «Профиле» (веб: «Ваша анкета»). */
const APPLICATION = {
  id: "33333333-3333-4333-8333-333333333333",
  status: "approved",
  revision: 2,
  email: "student@example.test",
  questionnaire: validDraft(),
  submitted_at: "2026-11-08T10:00:00Z",
  decided_at: "2026-11-09T10:00:00Z",
  decision_reason: null,
};

function handlers(extra: Record<string, unknown> = {}) {
  return {
    own_student_application_v1: null,
    student_country_choice_v1: { country: null, source: "none", savedAt: null },
    own_portal_consultation_requests_v1: [],
    get_own_portal_profile_v1: PROFILE,
    own_student_login_v1: "test.student",
    portal_ai_consent_get_v1: CONSENT,
    own_account_deletion_request_v1: null,
    set_own_portal_language_v1: (args: Record<string, unknown> | undefined) => ({ portalLanguage: args?.p_language }),
    ...extra,
  };
}

type JsonNode = { props?: { testID?: string }; children?: (JsonNode | string)[] | null };
/** Узел дерева с таким `testID` (разметка без обёрток тестового рендерера). */
function findNode(node: JsonNode | string | null, testID: string): JsonNode | null {
  if (node === null || typeof node === "string") return null;
  if (node.props?.testID === testID) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, testID);
    if (found) return found;
  }
  return null;
}
const flat = (node: { props: { style?: unknown } }) => Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;

/** В каком порядке сверху вниз стоят узлы с этими `testID` (обход только по детям: в самом дереве есть циклические ссылки контекстов). */
function orderOf(ids: readonly string[]): string[] {
  const seen: string[] = [];
  const walk = (node: JsonNode | string | null): void => {
    if (node === null || typeof node === "string") return;
    const id = node.props?.testID;
    if (id !== undefined && ids.includes(id)) seen.push(id);
    (node.children ?? []).forEach(walk);
  };
  const root = screen.toJSON() as unknown as JsonNode | JsonNode[] | null;
  (Array.isArray(root) ? root : [root]).forEach(walk);
  return seen;
}

/** «Настройки» - вторая часть «Профиля» (новый вид, 30.11.2026): язык, тема, страна, пароль, конфиденциальность, «Выйти», версия. */
async function openSettings() {
  await fireEvent.press(await screen.findByTestId("profile-part-settings"));
}

/** «Конфиденциальность» - отдельный экран из «Настроек» (замечание владельца 01.12.2026). */
async function openPrivacy() {
  await openSettings();
  await fireEvent.press(screen.getByTestId("profile-privacy-row"));
  await screen.findByTestId("privacy-screen");
}

let openURL: jest.SpyInstance;
beforeEach(async () => {
  await AsyncStorage.clear();
  mockSession.signOut.mockClear();
  (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();
  (useLocalSearchParams as jest.Mock).mockReturnValue({});
  openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
});
afterEach(() => openURL.mockRestore());

describe("ProfileScreen", () => {
  it("«Мои данные»: имя, почта и логин для входа только для чтения; версия приложения", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    expect(await screen.findByLabelText("Почта: student@example.test")).toBeTruthy();
    expect(screen.getByLabelText("Логин для входа: test.student")).toBeTruthy();
    expect(screen.getByLabelText("Имя: Тест Студентов")).toBeTruthy();
    await openSettings();
    expect(screen.getByText("Версия 2.0.0")).toBeTruthy();
    // на вебе телефона в профиле нет: поля ввода телефона тоже нет
    expect(screen.queryByLabelText(/телефон/i)).toBeNull();
  });

  it("ссылка «к консультации» из чата Эви: «Данные» и прокрутка к карточке один раз, повторное нажатие - снова", async () => {
    const params = useLocalSearchParams as jest.Mock;
    const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
    const api = testApi(fakeTransport(handlers()).transport, { tier: "approved" });
    const { rerender, client } = await renderPortal(<ProfileScreen />, api);
    await openSettings();
    const open = async (at: string, y: number) => {
      params.mockReturnValue({ to: "consultation", at });
      await rerender(<PortalShell api={api} client={client}><ProfileScreen /></PortalShell>);
      await fireEvent(await screen.findByTestId("profile-consultation-mark"), "layout", { nativeEvent: { layout: { x: 0, y, width: 358, height: 0 } } });
    };
    scrollTo.mockClear();
    await open("1", 420);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 420, animated: false });
    // открыта часть «Данные» с карточкой, отметка убрана: прокрутка не повторяется сама
    expect(screen.getByTestId("consult-cta")).toBeTruthy();
    expect(screen.queryByTestId("profile-consultation-mark")).toBeNull();
    await open("2", 500);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 500, animated: false });
  });

  it("«Мои данные» (#1360): у клиента на сопровождении телефон и имя меняет куратор, ссылка ведёт в чат", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    expect(await screen.findByText("Телефон и имя меняет куратор: напишите ему, и он исправит.")).toBeTruthy();
    expect(screen.getByTestId("profile-data-note")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("profile-write-evo"));
    expect(router.navigate).toHaveBeenLastCalledWith("/messages/chat");
  });

  it("«Мои данные» без сопровождения (approved): строки «Телефон и имя меняет менеджер: запишитесь на консультацию ниже…» нет (владелец 02.12.2026); данные, ссылка на тесты и карточка «Консультация» на месте", async () => {
    const approved = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(approved.transport, { tier: "approved" }));
    expect(await screen.findByLabelText("Почта: student@example.test")).toBeTruthy();
    expect(screen.queryByText(/Телефон и имя меняет менеджер/)).toBeNull();
    expect(screen.queryByText(/запишитесь на консультацию ниже/)).toBeNull();
    expect(screen.queryByTestId("profile-data-note")).toBeNull();
    // ссылки на чат или поддержку в «Моих данных» у самостоятельного студента не было и нет
    expect(screen.queryByTestId("profile-write-evo")).toBeNull();
    expect(screen.queryByTestId("profile-data-support")).toBeNull();
    // остаётся: имя и почта, переход к тестам, «Консультация» с кнопкой записи
    expect(screen.getByLabelText("Имя: Тест Студентов")).toBeTruthy();
    expect(screen.getByTestId("profile-tests-link")).toBeTruthy();
    expect(await screen.findByTestId("consult-cta")).toBeTruthy();
    expect(screen.getByText("Консультация")).toBeTruthy();
    // от убранной строки не осталось пустого блока с отрицательным отступом, который сдвинул бы карточки
    const negativeMargin = (node: JsonNode | string | null): number => {
      if (node === null || typeof node === "string") return 0;
      const style = flat(node as { props: { style?: unknown } });
      return (style.marginTop === -6 ? 1 : 0) + (node.children ?? []).reduce<number>((sum, child) => sum + negativeMargin(child), 0);
    };
    expect(negativeMargin(screen.toJSON() as unknown as JsonNode)).toBe(0);
  });

  it("«Мои данные» на KY: строки веба «…менеджер өзгөртөт: төмөндө консультацияга жазылыңыз…» у approved нет", async () => {
    const ky = getPortalStrings("profile", "ky");
    const approved = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(approved.transport, { tier: "approved" }), "ky");
    expect(await screen.findByTestId("consult-cta")).toBeTruthy();
    expect(screen.queryByText(ky.dataNoteApproved)).toBeNull();
    expect(screen.queryByTestId("profile-data-note")).toBeNull();
  });

  it("язык: сохраняется в БД (set_own_portal_language_v1), интерфейс меняется после ответа", async () => {
    const { transport, calls } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    // строка «Язык портала» со значением открывает окно выбора; выбор закрывает его
    expect(screen.getByTestId("profile-lang-row")).toHaveAccessibleName("Язык портала. Русский");
    await fireEvent.press(screen.getByTestId("profile-lang-row"));
    await fireEvent.press(await screen.findByTestId("profile-lang-ky"));
    expect(await screen.findByText("Порталдын тили")).toBeTruthy();
    expect(screen.queryByTestId("profile-lang-sheet")).toBeNull();
    expect(calls.find((c) => c.name === "set_own_portal_language_v1")?.args).toEqual({ p_language: "ky" });
  });

  it("язык: сбой записи оставляет прежний язык и показывает строку веба", async () => {
    const { transport } = fakeTransport(handlers({ set_own_portal_language_v1: failure("XX000", 500) }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    await fireEvent.press(screen.getByTestId("profile-lang-row"));
    await fireEvent.press(await screen.findByTestId("profile-lang-ky"));
    expect(await screen.findByText("Не удалось сохранить язык. Повторите.")).toBeTruthy();
    expect(screen.getByTestId("profile-privacy-row")).toBeTruthy();
  });

  it("политика и поддержка открываются в браузере, лицензии — экраном со списком", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    await fireEvent.press(await screen.findByTestId("profile-privacy"));
    expect(openURL).toHaveBeenCalledWith("https://evoadmissions.com/ru/privacy/");
    await fireEvent.press(screen.getByTestId("profile-support"));
    expect(openURL).toHaveBeenCalledWith("https://evoadmissions.com/ru/support/");
    await fireEvent.press(screen.getByTestId("profile-licenses"));
    expect(await screen.findByTestId("licenses-screen")).toBeTruthy();
    expect(screen.getByText(/Записей: \d+/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("licenses-search"), "openstreetmap");
    await fireEvent.press(await screen.findByTestId("license-row-OpenStreetMap (данные карты)"));
    expect(screen.getByTestId("license-text").props.children).toContain("Open Database License");
  });

  it("ссылка не открылась — сообщение, а не тишина", async () => {
    openURL.mockRejectedValueOnce(new Error("no handler"));
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    await fireEvent.press(await screen.findByTestId("profile-privacy"));
    expect(await screen.findByText("Не удалось открыть ссылку.")).toBeTruthy();
  });

  it("конфиденциальность (решения владельца 14.11 и 01.12.2026): на «Настройках» поддержка и строка; политика, согласие на ИИ и удаление - на её экране, без объяснений", async () => {
    const { transport } = fakeTransport(handlers({ portal_ai_consent_get_v1: GRANTED }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    // «Настройки»: поддержка и строка «Конфиденциальность»; ни согласия на ИИ, ни удаления, ни политики здесь нет
    expect(screen.getByText("Поддержка EVO")).toBeTruthy();
    expect(screen.getByTestId("profile-privacy-row")).toBeTruthy();
    expect(screen.queryByTestId("ai-consent-row")).toBeNull();
    expect(screen.queryByTestId("deletion-start")).toBeNull();
    expect(screen.queryByTestId("profile-privacy")).toBeNull();
    await fireEvent.press(screen.getByTestId("profile-privacy-row"));
    await screen.findByTestId("privacy-screen");
    // экран «Конфиденциальность»: политика, «Отозвать согласие на ИИ» (согласие дано), «Удалить аккаунт»
    await screen.findByTestId("ai-consent-revoke");
    expect(screen.getByText("Политика конфиденциальности")).toBeTruthy();
    expect(screen.getByText("Отозвать согласие на ИИ")).toBeTruthy();
    expect(screen.getByText("Удалить аккаунт")).toBeTruthy();
    // Объяснений о данных на рабочем экране нет: ни про чтение ИИ, ни про срок удаления и хранение записей.
    for (const phrase of [/читают вашу переписку/, /Anthropic/, /Не разрешать/, /в течение 30 дней/, /хранятся обезличенно/, /Условия обновились/, /стёрты/]) {
      expect(screen.queryByText(phrase)).toBeNull();
    }
  });

  it("согласие на ИИ и удаление аккаунта - на экране «Конфиденциальность»", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    await screen.findByTestId("ai-consent-row");
    await screen.findByTestId("deletion-start");
  });

  it("«Выйти» в «Профиле» нет ни в «Данных», ни в «Настройках»: выход только в «Ещё» (10.12.2026)", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await screen.findByTestId("profile-hero");
    expect(screen.queryByTestId("sign-out")).toBeNull();
    await openSettings();
    expect(screen.queryByTestId("sign-out")).toBeNull();
    expect(screen.queryByText("Выйти")).toBeNull();
  });
});

describe("две части и «‹ Ещё» (новый вид, 30.11.2026)", () => {
  it("сначала «Данные»; «Настройки» - отдельная часть; «‹ Ещё» ведёт на вкладку «Ещё»", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    expect(await screen.findByLabelText("Почта: student@example.test")).toBeTruthy();
    expect(screen.getByTestId("profile-part-data").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.queryByTestId("profile-lang-row")).toBeNull();
    await openSettings();
    expect(screen.getByTestId("profile-part-settings").props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.queryByLabelText("Почта: student@example.test")).toBeNull();
    expect(screen.getByTestId("profile-theme-row")).toHaveAccessibleName("Тема оформления. Светлая");
    await fireEvent.press(screen.getByTestId("profile-back"));
    expect(router.navigate).toHaveBeenLastCalledWith("/more");
  });

  it("тема: строка открывает окно, выбор «Тёмная» меняет тему и значение строки", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    await fireEvent.press(screen.getByTestId("profile-theme-row"));
    expect(screen.getByTestId("theme-light").props.accessibilityState).toMatchObject({ checked: true });
    await fireEvent.press(screen.getByTestId("theme-dark"));
    expect(screen.getByTestId("profile-theme-row")).toHaveAccessibleName("Тема оформления. Тёмная");
  });

  it("пароль: строка «Сменить пароль» сразу открывает форму, «Свернуть» убирает её", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    expect(screen.queryByTestId("password-form")).toBeNull();
    await fireEvent.press(screen.getByTestId("password-open"));
    expect(screen.getByTestId("password-form")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("password-cancel"));
    expect(screen.queryByTestId("password-form")).toBeNull();
    expect(screen.getByTestId("password-open")).toBeTruthy();
  });
});

describe("«Страна поступления» в «Настройках»: единственное место смены страны (владелец, 07.12.2026)", () => {
  const SET = "set_student_country_choice_v1";
  /** Выбор, который «сервер» помнит между чтениями: запись его меняет, следующее чтение отдаёт новый. */
  function liveChoice(start: unknown, extra: Record<string, unknown> = {}) {
    let choice = start;
    return handlers({
      student_country_choice_v1: () => choice,
      [SET]: (args: Record<string, unknown> | undefined) => (choice = saved(args?.p_country as string)),
      ...extra,
    });
  }
  /** Экран «Настроек» со строкой страны (страна уже прочитана) и её узел. */
  async function openCountryRow(label: string, lang: "ru" | "ky" = "ru") {
    const { transport, calls } = fakeTransport(liveChoice(saved("MY")));
    await renderPortal(<ProfileScreen />, testApi(transport), lang);
    await openSettings();
    return { calls, row: await screen.findByLabelText(label) };
  }

  it("строка стоит в первой карточке «Настроек» между «Темой» и «Паролем»; в ней страна, читалка слышит «Страна поступления: Малайзия»", async () => {
    const { row } = await openCountryRow("Страна поступления: Малайзия");
    expect(orderOf(["profile-lang-row", "profile-theme-row", "profile-country-row", "password-open"])).toEqual(["profile-lang-row", "profile-theme-row", "profile-country-row", "password-open"]);
    expect(row).toBe(screen.getByTestId("profile-country-row"));
    expect(within(row).getByText("Малайзия")).toBeTruthy();
    expect(row.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByTestId("country-MY")).toBeNull(); // свёрнуто, пока студент не нажал
    // в «Данных» строки смены страны нет
    await fireEvent.press(screen.getByTestId("profile-part-data"));
    expect(screen.queryByTestId("profile-country-row")).toBeNull();
  });

  it("смена: строка раскрывает выбор, запрос уходит, строка и метка в шапке получают новую страну, читалка её называет", async () => {
    const { calls, row } = await openCountryRow("Страна поступления: Малайзия");
    await fireEvent.press(row);
    expect(screen.getByTestId("profile-country-row").props.accessibilityState).toMatchObject({ expanded: true });
    expect((await screen.findByTestId("country-MY")).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByText("Путь обновится сразу после выбора.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("country-AE"));
    expect(await screen.findByLabelText("Страна поступления: ОАЭ")).toBeTruthy();
    expect(screen.queryByTestId("country-AE")).toBeNull(); // выбор закрылся
    expect(screen.getByTestId("profile-country-row").props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.getByTestId("profile-chips")).toHaveTextContent("ОАЭ"); // метка шапки читает тот же кэш
    expect(calls.find((c) => c.name === SET)?.args).toMatchObject({ p_country: "AE" });
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith("Страна поступления: ОАЭ");
  });

  it("«Отмена» и повторное нажатие на строку закрывают выбор, ничего не записывая", async () => {
    const { calls, row } = await openCountryRow("Страна поступления: Малайзия");
    await fireEvent.press(row);
    await fireEvent.press(await screen.findByTestId("country-cancel"));
    expect(screen.queryByTestId("country-MY")).toBeNull();
    await fireEvent.press(screen.getByTestId("profile-country-row"));
    expect(await screen.findByTestId("country-MY")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("profile-country-row"));
    expect(screen.queryByTestId("country-MY")).toBeNull();
    expect(calls.map((c) => c.name)).not.toContain(SET);
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });

  it("повторный выбор уже сохранённой страны ничего не пишет", async () => {
    const { calls, row } = await openCountryRow("Страна поступления: Малайзия");
    await fireEvent.press(row);
    await fireEvent.press(await screen.findByTestId("country-MY"));
    expect(screen.queryByTestId("country-MY")).toBeNull();
    expect(calls.map((c) => c.name)).not.toContain(SET);
    expect(screen.getByLabelText("Страна поступления: Малайзия")).toBeTruthy();
  });

  it.each([
    ["application", "Страна из вашей анкеты."],
    ["case", "Страна из вашего дела."],
  ])("страна из %s: подпись источника стоит в подсказке выбора; выбор той же страны всё же сохраняется", async (source, note) => {
    const { transport, calls } = fakeTransport(handlers({ student_country_choice_v1: { country: "MY", source, savedAt: null }, [SET]: saved("MY") }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    expect(screen.queryByText(note)).toBeNull(); // на самой строке подписи нет
    await fireEvent.press(await screen.findByLabelText("Страна поступления: Малайзия"));
    expect(await screen.findByText(`${note} Путь обновится сразу после выбора.`)).toBeTruthy();
    await fireEvent.press(await screen.findByTestId("country-MY"));
    await waitFor(() => expect(calls.map((c) => c.name)).toContain(SET));
    await waitFor(() => expect(screen.queryByTestId("country-MY")).toBeNull());
  });

  it("страны ещё нет: у строки нет значения; первый выбор из «Настроек» пишется и появляется в строке и в шапке", async () => {
    const { transport, calls } = fakeTransport(liveChoice({ country: null, source: "none", savedAt: null }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    const row = await screen.findByTestId("profile-country-row");
    expect(row).toHaveAccessibleName("Страна поступления");
    await fireEvent.press(row);
    await fireEvent.press(await screen.findByTestId("country-CN"));
    expect(await screen.findByLabelText("Страна поступления: Китай")).toBeTruthy();
    expect(screen.getByTestId("profile-chips")).toHaveTextContent("Китай");
    expect(calls.find((c) => c.name === SET)?.args).toMatchObject({ p_country: "CN" });
  });

  it("«Пока не решил»: в строке это название, в шапке метки страны нет", async () => {
    const { transport } = fakeTransport(handlers({ student_country_choice_v1: saved("UNDECIDED") }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    expect(await screen.findByLabelText("Страна поступления: Пока не решил")).toBeTruthy();
    expect(screen.queryByTestId("profile-chips")).toBeNull();
  });

  it("сбой записи: строка со словом веба, выбор остаётся открытым, страна прежняя; повтор проходит", async () => {
    let fail = true;
    const { transport } = fakeTransport(liveChoice(saved("MY"), { [SET]: (args: Record<string, unknown> | undefined) => (fail ? failure("XX000", 500) : saved(args?.p_country as string)) }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    await fireEvent.press(await screen.findByLabelText("Страна поступления: Малайзия"));
    await fireEvent.press(await screen.findByTestId("country-AE"));
    expect(await screen.findByText("Не удалось сохранить выбор, попробуйте ещё раз.")).toBeTruthy();
    expect(screen.getByTestId("country-AE")).toBeTruthy();
    expect(screen.getByTestId("profile-country-row")).toHaveAccessibleName("Страна поступления: Малайзия");
    fail = false;
    await fireEvent.press(screen.getByTestId("country-AE"));
    expect(await screen.findByLabelText("Страна поступления: ОАЭ")).toBeTruthy();
  });

  it("у самостоятельного студента (approved) строка тоже есть: веб показывает карточку всем", async () => {
    const { transport } = fakeTransport(handlers({ student_country_choice_v1: saved("CN") }));
    await renderPortal(<ProfileScreen />, testApi(transport, { tier: "approved" }));
    await openSettings();
    expect(await screen.findByLabelText("Страна поступления: Китай")).toBeTruthy();
  });

  it("KY: название строки и страны на кыргызском, выбор тоже", async () => {
    const { row } = await openCountryRow("Тапшыра турган өлкө: Малайзия", "ky");
    await fireEvent.press(row);
    expect(await screen.findByText("Тандагандан кийин жол дароо жаңырат.")).toBeTruthy();
    expect(screen.getByTestId("country-MY")).toBeTruthy();
  });
});

describe("карточка студента наверху «Профиля» (G16)", () => {
  it("у студента на сопровождении имя и страна, служебного этапа нет (10.12.2026); круга с буквой имени нет", async () => {
    const { transport } = fakeTransport(
      handlers({ student_country_choice_v1: saved("MY"), student_portal_overview_v2: [OVERVIEW_ROW], student_portal_finance_v2: [PAYMENT_ROW], student_portal_tasks: [] }),
    );
    await renderPortal(<ProfileScreen />, testApi(transport));
    expect(await screen.findByText("Малайзия")).toBeTruthy();
    expect(screen.queryByText(/Этап/)).toBeNull();
    expect(screen.getByTestId("profile-hero-name")).toHaveTextContent("Тест Студентов");
    // решение владельца 07.12.2026: инициалов нет нигде - ни круга, ни одной буквы имени отдельно от имени
    expect(screen.queryByTestId("profile-avatar", { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText("Т", { includeHiddenElements: true })).toBeNull();
  });

  it("у самостоятельного студента страна есть, обзор дела не читается", async () => {
    const { transport, calls } = fakeTransport(handlers({ student_country_choice_v1: saved("CN") }));
    await renderPortal(<ProfileScreen />, testApi(transport, { tier: "approved" }));
    expect(await screen.findByText("Китай")).toBeTruthy();
    expect(screen.queryByText(/^Этап:/)).toBeNull();
    expect(calls.some((c) => c.name === "student_portal_overview_v2")).toBe(false);
  });

  it("страна не выбрана или чтение упало: без метки, экран цел", async () => {
    const { transport } = fakeTransport(handlers({ student_country_choice_v1: failure("XX000", 500) }));
    await renderPortal(<ProfileScreen />, testApi(transport, { tier: "approved" }));
    await screen.findByTestId("profile-hero");
    expect(screen.queryByTestId("profile-chips")).toBeNull();
  });

  it("KY: название страны на кыргызском, этапа нет", async () => {
    const { transport } = fakeTransport(
      handlers({ student_country_choice_v1: saved("MY"), student_portal_overview_v2: [OVERVIEW_ROW], student_portal_finance_v2: [PAYMENT_ROW], student_portal_tasks: [] }),
    );
    await renderPortal(<ProfileScreen />, testApi(transport), "ky");
    expect(await screen.findByTestId("profile-chips")).toHaveTextContent(/^Малайзия$/);
    expect(screen.queryByText(/Этап/)).toBeNull();
  });

  it("«Личные результаты тестов» ведёт на экран тестов", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await fireEvent.press(await screen.findByTestId("profile-tests-link"));
    expect(router.navigate).toHaveBeenLastCalledWith("/tests");
  });
});

describe("«Ваша анкета» в «Профиле» (G15)", () => {
  it("у студента с анкетой: заголовок и 12 ответов только для чтения", async () => {
    const { transport, calls } = fakeTransport(handlers({ own_student_application_v1: APPLICATION }));
    await renderPortal(<ProfileScreen />, testApi(transport, { tier: "approved" }));
    const answers = await screen.findByTestId("profile-application");
    expect(screen.getByText("Ваша анкета")).toBeTruthy();
    expect(within(answers).getByLabelText("Имя и фамилия: Тест Студентов")).toBeTruthy();
    expect(within(answers).getByLabelText("Телефон: +996 555 000 111")).toBeTruthy();
    expect(within(answers).getAllByLabelText(/: /)).toHaveLength(12);
    expect(calls.some((c) => c.name === "own_student_application_v1")).toBe(true);
    // только чтение: ни полей ввода, ни кнопки исправления
    expect(screen.queryByTestId("application-fix")).toBeNull();
  });

  it("у студента на сопровождении блок тоже есть, на кыргызском подписи кыргызские", async () => {
    const { transport } = fakeTransport(handlers({ own_student_application_v1: APPLICATION }));
    await renderPortal(<ProfileScreen />, testApi(transport), "ky");
    const answers = await screen.findByTestId("profile-application");
    expect(screen.getByText("Сиздин анкетаңыз")).toBeTruthy();
    expect(within(answers).getAllByLabelText(/: /)).toHaveLength(12);
  });

  it("анкеты нет (студента завели вручную): блока нет", async () => {
    const { transport } = fakeTransport(handlers({ own_student_application_v1: null }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await screen.findByTestId("profile-hero");
    await waitFor(() => expect(screen.queryByTestId("profile-application-loading")).toBeNull());
    expect(screen.queryByTestId("profile-application")).toBeNull();
    expect(screen.queryByText("Ваша анкета")).toBeNull();
  });

  it("сбой чтения: честная строка веба и повтор, а не пустое место", async () => {
    let attempt = 0;
    const { transport } = fakeTransport(
      handlers({
        own_student_application_v1: () => {
          attempt += 1;
          return attempt === 1 ? failure("XX000", 500) : APPLICATION;
        },
      }),
    );
    await renderPortal(<ProfileScreen />, testApi(transport));
    expect(await screen.findByText("Не удалось загрузить анкету. Обновите страницу.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Повторить"));
    expect(await screen.findByTestId("profile-application")).toBeTruthy();
  });
});

describe("язык (G17)", () => {
  it("ложной фразы о том, что язык сохраняется на всех устройствах, нет ни на RU, ни на KY", async () => {
    const { transport } = fakeTransport(handlers());
    const ru = await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    await fireEvent.press(screen.getByTestId("profile-lang-row"));
    await screen.findByTestId("profile-lang-ky");
    expect(screen.queryByText("Язык сохраняется в вашем аккаунте и на всех устройствах.")).toBeNull();
    await ru.unmount();
    await renderPortal(<ProfileScreen />, testApi(transport), "ky");
    await openSettings();
    await fireEvent.press(screen.getByTestId("profile-lang-row"));
    await screen.findByTestId("profile-lang-ky");
    expect(screen.queryByText("Тил аккаунтуңузда жана бардык түзмөктөрдө сакталат.")).toBeNull();
  });
});

describe("запись на консультацию в «Профиле» (G14)", () => {
  it("у самостоятельного студента и у студента на сопровождении: карточка «Консультация» после «Моих данных», запрос уходит в RPC", async () => {
    for (const tier of ["approved", "assisted"] as const) {
      const { transport, calls } = fakeTransport(
        handlers({
          create_portal_consultation_request_v1: {
            requestId: "11111111-1111-4111-8111-111111111111",
            status: "requested",
            institutionId: null,
            institutionName: null,
            note: null,
            requestedAt: "2026-11-09T08:00:00+00:00",
            handledAt: null,
          },
          own_portal_consultation_requests_v1: () => (calls.some((c) => c.name === "create_portal_consultation_request_v1") ? [{ requestId: "11111111-1111-4111-8111-111111111111", status: "requested", institutionId: null, institutionName: null, note: null, requestedAt: "2026-11-09T08:00:00+00:00", handledAt: null }] : []),
        }),
      );
      const view = await renderPortal(<ProfileScreen />, testApi(transport, { tier }));
      await fireEvent.press(await screen.findByTestId("consult-cta"));
      await fireEvent.press(screen.getByTestId("consult-submit"));
      expect(await screen.findByTestId("consult-sent")).toBeTruthy();
      expect(calls.some((c) => c.name === "create_portal_consultation_request_v1")).toBe(true);
      await view.unmount();
    }
  });

  it("карточка «Консультация» - в «Данных» после «Моих данных»; язык - в «Настройках», не здесь", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await screen.findByTestId("consult-cta");
    // тексты экрана по порядку сверху вниз (в самом дереве есть циклические ссылки контекстов, поэтому обходим только детей)
    const texts: string[] = [];
    const walk = (node: unknown): void => {
      if (typeof node === "string") texts.push(node);
      else if (node && typeof node === "object") {
        const children = (node as { children?: unknown }).children;
        if (Array.isArray(children)) children.forEach(walk);
      }
    };
    const root = screen.toJSON();
    (Array.isArray(root) ? root : [root]).forEach(walk);
    const text = texts.join("\n");
    const at = (needle: string) => text.indexOf(needle);
    expect(at("Тест Студентов")).toBeGreaterThan(-1);
    // заголовок карточки «Консультация» и её кнопка записи (подсказки «Задайте вопрос о поступлении…» в приложении больше нет)
    expect(at("student@example.test")).toBeLessThan(at("Записаться на консультацию"));
    expect(at("Задайте вопрос о поступлении")).toBe(-1);
    expect(at("Язык портала")).toBe(-1);
  });
});

// QA#2, D6: «Сопровождаемый» ломалось посреди слова рядом с «Выйти». В новом виде «Выйти» в «Настройках», рядом с именем ничего нет
// (круг с буквой убран 07.12.2026). Раскладку в Jest не померить, поэтому проверяются правила, на которых она держится; на самом крупном шрифте - устройство.
describe("шапка с именем: у имени своя колонка, кнопок рядом нет (QA#2, D6)", () => {
  const LONG_NAME = "Сопровождаемый";
  const withName = (displayName: string) => handlers({ get_own_portal_profile_v1: { ...PROFILE, displayName } });

  it("в шапке только колонка имени; она растёт на остаток строки и сжимается", async () => {
    const { transport } = fakeTransport(withName(LONG_NAME));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await screen.findByTestId("profile-hero");
    const hero = findNode(screen.toJSON() as unknown as JsonNode, "profile-hero")!;
    const kids = (hero.children ?? []).filter((child): child is JsonNode => typeof child !== "string");
    expect(kids).toHaveLength(1);
    expect(flat(kids[0] as never)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(findNode(hero, "sign-out")).toBeNull();
  });

  it("правило для имени: не больше двух рядов, ужимание не мельче 60%, рост шрифта не больше 1,4 раза", async () => {
    const { transport } = fakeTransport(withName(LONG_NAME));
    await renderPortal(<ProfileScreen />, testApi(transport));
    const name = await screen.findByTestId("profile-hero-name");
    expect(name).toHaveTextContent(LONG_NAME);
    expect(name.props.numberOfLines).toBe(2);
    expect(name.props.adjustsFontSizeToFit).toBe(true);
    expect(name.props.minimumFontScale).toBe(0.6);
    expect(name.props.maxFontSizeMultiplier).toBe(1.4);
  });
});

describe("«Конфиденциальность» - отдельный экран (замечание владельца 01.12.2026)", () => {
  it("на «Настройках» нет согласия на ИИ и удаления; строка открывает экран с политикой, согласием и удалением по порядку; ✕ закрывает", async () => {
    const { transport } = fakeTransport(handlers({ portal_ai_consent_get_v1: GRANTED }));
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openSettings();
    expect(screen.queryByTestId("ai-consent-row")).toBeNull();
    expect(screen.queryByTestId("deletion-start")).toBeNull();
    expect(screen.getByTestId("profile-privacy-row")).toHaveAccessibleName("Конфиденциальность");
    await fireEvent.press(screen.getByTestId("profile-privacy-row"));
    expect(await screen.findByTestId("privacy-screen")).toBeTruthy();
    expect(screen.getByTestId("profile-privacy")).toBeTruthy();
    expect(await screen.findByTestId("ai-consent-revoke")).toBeTruthy();
    expect(screen.getByTestId("ai-consent-row")).toBeTruthy();
    expect(await screen.findByTestId("deletion-start")).toBeTruthy();
    // сверху вниз: политика, согласие на ИИ, удаление аккаунта - последним и отдельно
    expect(orderOf(["profile-privacy", "ai-consent-row", "deletion-start"])).toEqual(["profile-privacy", "ai-consent-row", "deletion-start"]);
    await fireEvent.press(screen.getByTestId("privacy-close"));
    expect(screen.queryByTestId("privacy-screen")).toBeNull();
    expect(screen.queryByTestId("ai-consent-row")).toBeNull();
    expect(screen.queryByTestId("deletion-start")).toBeNull();
  });

  it("«Назад» Android (onRequestClose) закрывает лист так же, как ✕", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    // системная «Назад» и жест вниз приходят в `onRequestClose` окна, на нём держится закрытие листа без ✕
    await fireEvent(screen.getByTestId("privacy-modal"), "requestClose");
    expect(screen.queryByTestId("privacy-screen")).toBeNull();
    expect(screen.getByTestId("profile-privacy-row")).toBeTruthy();
  });

  it("читалка: заголовок листа - заголовок, ✕ - кнопка с подписью «Закрыть» (без текста её нечем назвать)", async () => {
    const { transport } = fakeTransport(handlers());
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    const title = screen.getByRole("header", { name: "Конфиденциальность" });
    expect(within(screen.getByTestId("privacy-screen")).getByText("Конфиденциальность")).toBe(title);
    const close = screen.getByTestId("privacy-close");
    expect(close.props.accessibilityRole).toBe("button");
    expect(close).toHaveAccessibleName("Закрыть");
  });

  it("отзыв через лист: «Настройки» → «Конфиденциальность» → «Отозвать согласие на ИИ» пишет отказ, та же строка даёт «Разрешить ИИ-помощников»", async () => {
    const { transport, calls } = fakeTransport(
      handlers({
        portal_ai_consent_get_v1: GRANTED,
        portal_ai_consent_set_v1: (args: Record<string, unknown> | undefined) => ({ ...GRANTED, status: args?.p_status }),
      }),
    );
    await renderPortal(<ProfileScreen />, testApi(transport));
    await openPrivacy();
    const revoke = await screen.findByTestId("ai-consent-revoke");
    expect(screen.getByText("Разрешено")).toBeTruthy();
    await fireEvent.press(revoke);
    expect(await screen.findByText("Отказ сохранён.")).toBeTruthy();
    const writes = calls.filter((c) => c.name === "portal_ai_consent_set_v1");
    expect(writes).toHaveLength(1);
    expect(writes[0]?.args).toMatchObject({ p_status: "declined", p_policy_version: "2026-10-25" });
    expect(screen.getByText("Не разрешено")).toBeTruthy();
    expect(screen.queryByTestId("ai-consent-revoke")).toBeNull();
    expect(screen.getByTestId("ai-consent-allow")).toBeTruthy();
  });
});
