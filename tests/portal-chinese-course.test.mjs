// Курсы китайского: правила контракта (чтение терпимое, запись строгая).
// Офлайн-проверка поведения: права и лид держит база (supabase/tests/platform_chinese_courses.sql).
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHINESE_COURSE_LEVELS,
  CHINESE_COURSE_STEP_LIMIT,
  CHINESE_COURSE_STEPS_LIMIT,
  CHINESE_PROGRAM_TEMPLATES,
  chineseCourseLevelLabel,
  parseChineseCourseList,
  parseChineseStaffCourses,
  validateChineseCourseInput,
} from "../src/lib/portal/chinese-course.ts";

const id = (n) => `51300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const course = (patch = {}) => ({
  id: id(1), title: "Вечерняя группа HSK 1", level: "hsk1", forWhom: "Начинающим", schedule: "По вторникам, 19:00",
  seats: 10, program: ["Пиньинь и тоны"], open: true, signedUp: false, ...patch,
});

test("уровни подписаны как HSK 1–6", () => {
  assert.deepEqual(CHINESE_COURSE_LEVELS.map(chineseCourseLevelLabel), ["HSK 1", "HSK 2", "HSK 3", "HSK 4", "HSK 5", "HSK 6"]);
});

test("чтение терпимо: лишние ключи не мешают, курс незнакомой формы не прячет остальные", () => {
  const list = parseChineseCourseList({
    audience: "prospect",
    extra: true,
    courses: [course({ surprise: 1 }), course({ id: "не uuid" }), course({ id: id(2), level: "hsk9" }), course({ id: id(3), seats: null, forWhom: null, schedule: null, program: [] })],
  });
  assert.equal(list.audience, "prospect");
  assert.deepEqual(list.courses.map((item) => item.id), [id(1), id(3)]);
  assert.equal(list.courses[1].seats, null);
});

test("неполный ответ не выдаётся за пустой список", () => {
  for (const value of [null, [], {}, { audience: "guest", courses: [] }, { audience: "client" }]) {
    assert.equal(parseChineseCourseList(value), null);
  }
});

test("у сотрудника список строгий: непонятная запись — ошибка, а не тихий пропуск", () => {
  const signups = { count: 1, items: [{ name: "Тестовый Студент", isClient: false, leadId: id(9), caseId: id(8), signedUpAt: "2026-12-31T05:00:00Z" }] };
  const courses = parseChineseStaffCourses({ courses: [{ ...course(), signups }] });
  assert.equal(courses[0].signups.items[0].leadId, id(9));
  // Пометка «лид закрыт»: без ключа (старая база) читается как «открыт».
  assert.equal(courses[0].signups.items[0].leadClosed, false);
  const closed = parseChineseStaffCourses({ courses: [{ ...course(), signups: { count: 1, items: [{ ...signups.items[0], leadClosed: true }] } }] });
  assert.equal(closed[0].signups.items[0].leadClosed, true);
  assert.equal(parseChineseStaffCourses({ courses: [{ ...course(), signups: { count: 1, items: [{ name: 1 }] } }] }), null);
  assert.equal(parseChineseStaffCourses({}), null);
});

test("форма курса: пределы, пустые поля — null, программа по шагам в строке", () => {
  const form = { id: "", title: "  Группа   HSK 2 ", level: "hsk2", forWhom: " ", schedule: "", seats: "12", program: " Тема 1 \r\n\n Тема 2 " };
  const checked = validateChineseCourseInput(form);
  assert.deepEqual(checked, {
    ok: true,
    value: { id: null, title: "Группа HSK 2", level: "hsk2", forWhom: null, schedule: null, seats: 12, program: ["Тема 1", "Тема 2"] },
  });
});

test("форма курса отклоняет плохое и называет поле", () => {
  const base = { id: "", title: "Группа", level: "hsk1", forWhom: "", schedule: "", seats: "", program: "" };
  const field = (patch) => validateChineseCourseInput({ ...base, ...patch }).field;
  assert.equal(field({ title: "  " }), "title");
  assert.equal(field({ title: "х".repeat(81) }), "title");
  assert.equal(field({ level: "hsk7" }), "level");
  assert.equal(field({ forWhom: "х".repeat(201) }), "forWhom");
  assert.equal(field({ schedule: "х".repeat(121) }), "schedule");
  for (const seats of ["0", "-1", "1.5", "501", "десять"]) assert.equal(field({ seats }), "seats", seats);
  assert.equal(field({ program: Array.from({ length: CHINESE_COURSE_STEPS_LIMIT + 1 }, (_, i) => `Тема ${i}`).join("\n") }), "program");
  assert.equal(field({ program: "х".repeat(CHINESE_COURSE_STEP_LIMIT + 1) }), "program");
  assert.equal(validateChineseCourseInput({ ...base, id: "не uuid" }).ok, false);
});

test("заготовки программы проходят ту же проверку, что и ввод сотрудника", () => {
  for (const [level, steps] of Object.entries(CHINESE_PROGRAM_TEMPLATES)) {
    const checked = validateChineseCourseInput({ id: "", title: "Группа", level, forWhom: "", schedule: "", seats: "", program: steps.join("\n") });
    assert.equal(checked.ok, true, level);
    assert.deepEqual(checked.value.program, [...steps], level);
  }
});
