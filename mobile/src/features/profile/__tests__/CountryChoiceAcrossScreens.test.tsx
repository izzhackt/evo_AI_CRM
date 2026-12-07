// Страну меняют только в «Профиле → Настройки» (владелец, 07.12.2026), а «Главная» читает тот же выбор: после сохранения в
// «Настройках» строка «страна · набор», заголовок пути и метка в шапке «Профиля» меняются без перезагрузки и без второго запроса.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";

import { HomeScreen } from "@/features/home/HomeScreen";
import { ProfileScreen } from "@/features/profile/ProfileScreen";
import { homeHandlers, restoreNow, saved, setNow } from "@/test-fixtures/home";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

const mockSession = {
  state: { kind: "active", session: { authority: { displayName: "Тест Студентов" } } },
  portalAuth: { changeOwnPassword: jest.fn() },
  signOut: jest.fn(async () => undefined),
};
jest.mock("@/session/SessionProvider", () => ({ useSession: () => mockSession }));
jest.mock("@/config", () => ({ getConfig: () => ({ supabaseUrl: "http://localhost:46421", supabasePublishableKey: "k", portalBaseUrl: "http://localhost:46430" }) }));
jest.mock("expo-router", () => ({ router: { navigate: jest.fn() }, useLocalSearchParams: jest.fn(() => ({})) }));
jest.mock("expo-file-system", () => jest.requireActual("@/test-fixtures/memory-file-system").memoryFileSystem());
jest.mock("expo-constants", () => ({ __esModule: true, default: { expoConfig: { version: "2.0.0" } } }));
jest.mock("@/shell/TabBar", () => ({ TAB_BAR_CLEARANCE: 0 }));

const PROFILE = { displayName: "Тест Студентов", email: "student@example.test", portalLanguage: "ru", caseState: "active", deletionRequestedAt: null };
const CONSENT = { status: null, policyVersion: null, decidedAt: null, currentPolicyVersion: "2026-10-25" };

beforeEach(async () => {
  jest.requireMock("expo-file-system").__files.clear();
  await AsyncStorage.clear();
  setNow("2026-09-08T05:00:00Z");
});
afterEach(restoreNow);

describe("страна, сохранённая в «Настройках», видна на «Главной» и в шапке «Профиля»", () => {
  it("«Главная» (шапка и путь) и «Профиль» читают один выбор: после смены обе части экрана показывают новую страну", async () => {
    let choice: unknown = saved("MY");
    const { transport, calls } = fakeTransport(
      homeHandlers("MY", {
        student_country_choice_v1: () => choice,
        set_student_country_choice_v1: (args: Record<string, unknown> | undefined) => (choice = saved(args?.p_country as string)),
        get_own_portal_profile_v1: PROFILE,
        own_student_login_v1: "test.student",
        own_portal_consultation_requests_v1: [],
        portal_ai_consent_get_v1: CONSENT,
        own_account_deletion_request_v1: null,
      }),
    );
    await renderPortal(
      <>
        <HomeScreen />
        <ProfileScreen />
      </>,
      testApi(transport),
    );
    expect(await screen.findByTestId("hero-sub")).toHaveTextContent(/^Малайзия · /);
    expect(screen.getByTestId("journey-heading")).toHaveTextContent("Путь поступления: Малайзия");
    // на «Главной» менять страну нечем
    expect(screen.queryByText("Сменить страну")).toBeNull();

    await fireEvent.press(await screen.findByTestId("profile-part-settings"));
    await fireEvent.press(await screen.findByLabelText("Страна поступления: Малайзия"));
    await fireEvent.press(await screen.findByTestId("country-AE"));

    await waitFor(() => expect(screen.getByTestId("hero-sub")).toHaveTextContent(/^ОАЭ · /));
    expect(screen.getByTestId("journey-heading")).toHaveTextContent("Путь поступления: ОАЭ");
    expect(screen.getByTestId("profile-chips")).toHaveTextContent(/^ОАЭ/);
    expect(screen.getByLabelText("Страна поступления: ОАЭ")).toBeTruthy();
    expect(calls.filter((c) => c.name === "set_student_country_choice_v1")).toHaveLength(1);
  });
});
