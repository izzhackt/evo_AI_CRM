import teacherImg from "@/assets/live-teacher.webp"
import familyImg from "@/assets/rec-family.webp"

export const IMG = { teacher: teacherImg, family: familyImg }

/** Все данные ниже — выдуманный пример для макета. */
export const NEXT_LIVE = {
  title: "Время и даты",
  hanzi: "时间",
  lesson: 4,
  level: "HSK 1",
  when: "Суббота, 5 декабря",
  time: "11:00",
  tz: "Бишкек",
  durationMin: 60,
  teacher: "Лю Мэй",
  teacherNote: "носитель языка",
  registered: 86,
  // старт: через 1 д 4 ч 12 мин от загрузки страницы
  startsInSec: 1 * 86400 + 4 * 3600 + 12 * 60 + 30,
}

export type LessonState = "done" | "current" | "next" | "locked"
export const PATH: { n: number; hanzi: string; ru: string; state: LessonState; score?: string }[] = [
  { n: 1, hanzi: "你好", ru: "Приветствия", state: "done", score: "5/6" },
  { n: 2, hanzi: "数字", ru: "Числа", state: "done", score: "6/6" },
  { n: 3, hanzi: "家人", ru: "Семья", state: "current" },
  { n: 4, hanzi: "时间", ru: "Время и даты", state: "next" },
  { n: 5, hanzi: "吃饭", ru: "Еда", state: "locked" },
  { n: 6, hanzi: "大学", ru: "Университет", state: "locked" },
]

export const LEVELS = [
  { id: "hsk1", label: "HSK 1", words: 150, lessons: 12, done: 2, open: true },
  { id: "hsk2", label: "HSK 2", words: 300, lessons: 12, done: 0, open: false },
  { id: "hsk3", label: "HSK 3", words: 600, lessons: 16, done: 0, open: false },
]

export const SCHEDULE = [
  { d: "5", wd: "сб", title: "Урок 4 · Время и даты", hz: "时间", time: "11:00", kind: "Урок", soon: true },
  { d: "6", wd: "вс", title: "Разговорный клуб", hz: "聊天", time: "12:00", kind: "Практика" },
  { d: "12", wd: "сб", title: "Урок 5 · Еда", hz: "吃饭", time: "11:00", kind: "Урок" },
  { d: "13", wd: "вс", title: "Как поступить в вуз Китая", hz: "大学", time: "12:00", kind: "С куратором" },
]

export const VOCAB = [
  { hz: "家人", py: "jiārén", ru: "семья, родные", ex: "我爱我的家人。", exRu: "Я люблю свою семью." },
  { hz: "爸爸", py: "bàba", ru: "папа", ex: "我爸爸是老师。", exRu: "Мой папа — учитель." },
  { hz: "妈妈", py: "māma", ru: "мама", ex: "妈妈在家。", exRu: "Мама дома." },
  { hz: "哥哥", py: "gēge", ru: "старший брат", ex: "我有一个哥哥。", exRu: "У меня есть старший брат." },
  { hz: "姐姐", py: "jiějie", ru: "старшая сестра", ex: "姐姐在北京。", exRu: "Сестра в Пекине." },
]

export const CHAPTERS = [
  { t: "00:00", s: 0, ru: "Приветствие и повтор", done: true },
  { t: "05:40", s: 340, ru: "Слова: члены семьи", done: true },
  { t: "18:20", s: 1100, ru: "Конструкция 我有… «у меня есть»", now: true },
  { t: "31:05", s: 1865, ru: "Диалог «Моя семья»" },
  { t: "44:30", s: 2670, ru: "Практика и домашка" },
]

export const CHAT = [
  { who: "Лю Мэй", role: "teacher", text: "大家好! Сегодня — дни недели 📅" },
  { who: "Тимур", text: "星期一 — это понедельник?" },
  { who: "Лю Мэй", role: "teacher", text: "Да! 星期 + номер дня. Повторяем: yī, èr, sān…" },
  { who: "Алина", text: "А воскресенье тоже с цифрой?" },
  { who: "Лю Мэй", role: "teacher", text: "Нет 🙂 星期天 или 星期日. Отличный вопрос!" },
]

export const QUESTIONS = [
  { q: "Как отличить 星期天 и 星期日 — какое чаще?", votes: 14, answered: false },
  { q: "Нужен ли HSK для бакалавриата на английском?", votes: 9, answered: true },
  { q: "Можно ли записи смотреть после эфира?", votes: 6, answered: true },
]

export const QUIZ = [
  { q: "Как по-китайски «мама»?", audio: "māma", options: ["爸爸", "妈妈", "哥哥", "姐姐"], right: 1, explain: "妈妈 (māma) — мама. Первый тон: ровный и высокий." },
  { q: "Выберите перевод: 我有一个哥哥。", options: ["У меня есть старший брат", "Мой брат дома", "Я люблю брата", "Это мой папа"], right: 0, explain: "我有 — «у меня есть», 一个 — «один (штука)», 哥哥 — старший брат." },
  { q: "Как читается 家人?", options: ["jiārén", "jiějie", "gēge", "bàba"], right: 0, explain: "家 jiā — дом/семья, 人 rén — человек." },
]
