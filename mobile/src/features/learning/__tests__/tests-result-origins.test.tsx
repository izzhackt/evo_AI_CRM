// Результат теста при разных входах (`from`) на настоящем стеке expo-router: подпись стрелки в шапке и нижней кнопки и куда они ведут
// (`tests/exit.ts`, `AssessmentScreen`, `AssessmentResults`). С 03.12.2026 профориентации нет в списке «Тестов», поэтому результат,
// открытый с «Профессий», закрывается обратно в «Профессии» (подпись «Профессии»), а у английского с «Учёбы» и без `from` нижняя кнопка
// по-прежнему «Вернуться к тестам» (код-ревью, nit: эти подписи не были закреплены). Данные синтетические, без сети.
import { Stack, Tabs, router } from "expo-router";
import { act, fireEvent, renderRouter, screen, waitFor } from "expo-router/testing-library";
import type { ReactNode } from "react";
import { Text } from "react-native";

import AssessmentRoute from "@/app/(app)/tests/[key]";
import { ATTEMPT_ID, catalogFixture, completedFixture } from "@/test-fixtures/assessment";
import { PortalShell, testApi, testClient } from "@/test-fixtures/render";
import { fakeTransport } from "@/test-fixtures/universities";

const stackLayout = { default: () => <Stack screenOptions={{ headerShown: false }} />, unstable_settings: { anchor: "index" } };
const ROUTES = {
  "(app)/_layout": () => (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="home" />
      <Tabs.Screen name="study" />
      <Tabs.Screen name="professions" />
      <Tabs.Screen name="english" />
      <Tabs.Screen name="tests" />
    </Tabs>
  ),
  "(app)/home": () => <Text testID="home">home</Text>,
  "(app)/study": () => <Text testID="study">study</Text>,
  "(app)/english": () => <Text testID="english">english</Text>,
  "(app)/professions/_layout": stackLayout,
  "(app)/professions/index": () => <Text testID="professions">professions</Text>,
  "(app)/tests/_layout": stackLayout,
  "(app)/tests/index": () => <Text testID="tests-catalogue">catalogue</Text>,
  "(app)/tests/[key]": AssessmentRoute,
};

type RouteState = { name: string; state?: { routes: RouteState[] } };
function find(routes: RouteState[] | undefined, name: string): RouteState | undefined {
  for (const route of routes ?? []) {
    if (route.name === name) return route;
    const inner = find(route.state?.routes, name);
    if (inner) return inner;
  }
  return undefined;
}
type View = Awaited<ReturnType<typeof renderRouter>>;
/** Экраны стека раздела, снизу вверх. */
const stack = (view: View, section: string) => (find((view.getRouterState() as { routes: RouteState[] }).routes, section)?.state?.routes ?? []).map((route) => route.name);

async function mount(key: "english36" | "orvis92", lang: "ru" | "ky" = "ru") {
  const fake = fakeTransport({
    student_assessments_v1: catalogFixture(key, { completed: ATTEMPT_ID }),
    student_assessment_attempt_v1: completedFixture(key),
  });
  const api = testApi(fake.transport);
  const client = testClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <PortalShell api={api} client={client} lang={lang}>
      {children}
    </PortalShell>
  );
  return renderRouter(ROUTES, { initialUrl: "/home", wrapper });
}
const openResult = (key: "english36" | "orvis92", from?: string) =>
  act(async () => router.navigate({ pathname: "/tests/[key]", params: from ? { key, attempt: ATTEMPT_ID, from } : { key, attempt: ATTEMPT_ID } }));

describe("результат теста: подписи и переходы по входам", () => {
  it("из «Учёбы» (`from=study`, английский): стрелка «Учёба», нижняя кнопка «Вернуться к тестам» ведёт в «Тесты», а не на «Учёбу»", async () => {
    const view = await mount("english36");
    await act(async () => router.navigate("/study"));
    await openResult("english36", "study");
    const bottom = await screen.findByTestId("assessment-back-to-tests");
    expect(bottom).toHaveTextContent("Вернуться к тестам");
    expect(screen.getByTestId("assessment-title-back").props.accessibilityLabel).toBe("Учёба");
    await fireEvent.press(bottom);
    await waitFor(() => expect(view.getPathname()).toBe("/tests"));
    expect(stack(view, "tests")).toEqual(["index"]);
  });

  it("без `from` (из «Английского»): стрелка «Все тесты», нижняя кнопка «Вернуться к тестам» ведёт в «Тесты»", async () => {
    const view = await mount("english36");
    await act(async () => router.navigate("/english"));
    await openResult("english36");
    const bottom = await screen.findByTestId("assessment-back-to-tests");
    expect(bottom).toHaveTextContent("Вернуться к тестам");
    expect(screen.getByTestId("assessment-title-back").props.accessibilityLabel).toBe("Все тесты");
    await fireEvent.press(bottom);
    await waitFor(() => expect(view.getPathname()).toBe("/tests"));
    expect(stack(view, "tests")).toEqual(["index"]);
  });

  it("с «Профессий» по-кыргызски: стрелка и нижняя кнопка «Кесиптер», обе ведут на «Профессии»", async () => {
    const view = await mount("orvis92", "ky");
    await act(async () => router.navigate("/professions"));
    await openResult("orvis92", "professions");
    const bottom = await screen.findByTestId("assessment-back-to-tests");
    expect(bottom).toHaveTextContent("Кесиптер");
    expect(screen.getByTestId("assessment-title-back").props.accessibilityLabel).toBe("Кесиптер");
    await fireEvent.press(bottom);
    await waitFor(() => expect(view.getPathname()).toBe("/professions"));
    expect(stack(view, "tests")).toEqual(["index"]);
  });

  it("с «Профессий»: стрелка в шапке результата ведёт туда же, куда нижняя кнопка", async () => {
    const view = await mount("orvis92");
    await act(async () => router.navigate("/professions"));
    await openResult("orvis92", "professions");
    await screen.findByTestId("assessment-back-to-tests");
    await fireEvent.press(screen.getByTestId("assessment-title-back"));
    await waitFor(() => expect(view.getPathname()).toBe("/professions"));
    expect(stack(view, "tests")).toEqual(["index"]);
  });

  it("«Пройти заново» с результата профориентации остаётся на экране теста, стрелка по-прежнему подписана «Профессии» и ведёт туда", async () => {
    const view = await mount("orvis92");
    await act(async () => router.navigate("/professions"));
    await openResult("orvis92", "professions");
    await fireEvent.press(await screen.findByTestId("assessment-restart"));
    await screen.findByTestId("assessment-begin");
    expect(view.getPathname()).toBe("/tests/orvis92");
    expect(screen.getByTestId("assessment-title-back").props.accessibilityLabel).toBe("Профессии");
    await fireEvent.press(screen.getByTestId("assessment-title-back"));
    await waitFor(() => expect(view.getPathname()).toBe("/professions"));
  });
});
