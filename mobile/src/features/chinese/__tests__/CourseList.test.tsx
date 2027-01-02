// Курсы китайского в приложении: настоящий путь (чтение, запись, отмена через RPC) на поддельном транспорте. Синтетика.
import { fireEvent, screen } from "@testing-library/react-native";

import { getPortalStrings } from "@web/lib/portal/i18n";

import { ChineseScreen } from "@/features/chinese/ChineseScreen";
import { renderPortal, testApi } from "@/test-fixtures/render";
import { failure, fakeTransport } from "@/test-fixtures/universities";

jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn().mockResolvedValue(true) }));
jest.mock("expo-router", () => ({
  useNavigation: () => ({ getState: () => undefined, getParent: () => undefined, dispatch: jest.fn() }),
  router: { navigate: jest.fn(), dismissTo: jest.fn() },
  useRouter: () => ({ back: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
}));

const c = getPortalStrings("chinese", "ru");
const COURSE_ID = "51300000-0000-4000-8000-000000000001";
const course = (patch: Record<string, unknown> = {}) => ({
  id: COURSE_ID, title: "Вечерняя группа HSK 1", level: "hsk1", forWhom: "Начинающим", schedule: null, seats: 10,
  program: ["Пиньинь и тоны", "Приветствия"], open: true, signedUp: false, ...patch,
});
const list = (...courses: unknown[]) => ({ audience: "prospect", courses });
const NO_LESSON = { audience: "prospect", lesson: null, recordings: [] };

async function render(handlers: Record<string, unknown>) {
  const fake = fakeTransport({ portal_chinese_lesson_v1: NO_LESSON, ...handlers });
  await renderPortal(<ChineseScreen />, testApi(fake.transport, { tier: "approved" }));
  return fake;
}

it("курс без расписания: уровень, места, «Расписание уточняется», программа по нажатию; пустой карточки урока нет", async () => {
  await render({ portal_chinese_courses_v1: list(course()) });
  expect(await screen.findByText("Вечерняя группа HSK 1")).toBeTruthy();
  expect(screen.getByText("HSK 1")).toBeTruthy();
  expect(screen.getByText(c.scheduleLater)).toBeTruthy();
  expect(screen.queryByText("1. Пиньинь и тоны")).toBeNull();
  await fireEvent.press(screen.getByTestId("chinese-program-toggle"));
  expect(screen.getByText("1. Пиньинь и тоны")).toBeTruthy();
  expect(screen.queryByTestId("chinese-lesson-card")).toBeNull();
  expect(screen.queryByTestId("chinese-empty")).toBeNull();
});

it("«Записаться» — одно нажатие: один вызов с id курса, затем «Вы записаны, с вами свяжутся» и отмена", async () => {
  const fake = await render({
    portal_chinese_courses_v1: list(course()),
    portal_chinese_course_sign_up_v1: list(course({ signedUp: true })),
  });
  await fireEvent.press(await screen.findByTestId("chinese-course-sign-up"));
  expect(await screen.findByTestId("chinese-course-signed")).toHaveTextContent(c.courseSigned);
  expect(screen.getByTestId("chinese-course-cancel")).toBeTruthy();
  const writes = fake.calls.filter((call) => call.name === "portal_chinese_course_sign_up_v1");
  expect(writes).toHaveLength(1);
  expect(writes[0].args).toMatchObject({ p_course_id: COURSE_ID });
});

it("набор закрыли, пока экран был открыт: сообщение, курс пропал из списка", async () => {
  let reads = 0;
  await render({
    portal_chinese_courses_v1: () => (++reads === 1 ? list(course()) : list()),
    portal_chinese_course_sign_up_v1: failure("PT409", 409),
  });
  await fireEvent.press(await screen.findByTestId("chinese-course-sign-up"));
  expect(await screen.findByTestId("chinese-course-error")).toBeTruthy();
  expect(screen.queryByText("Вечерняя группа HSK 1")).toBeNull();
});

it("нет ни урока, ни курсов: одно честное пустое состояние", async () => {
  await render({ portal_chinese_courses_v1: list() });
  expect(await screen.findByTestId("chinese-empty")).toBeTruthy();
  expect(screen.queryByTestId("chinese-courses")).toBeNull();
});
