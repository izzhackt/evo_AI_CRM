import * as React from "react"

export type ScreenId =
  | "menu" | "home" | "home-loading" | "live" | "live-zoom" | "rec" | "cards"
  | "quiz" | "quiz-result" | "after" | "guest" | "guest-ok" | "funnel"

export const SCREENS: { id: ScreenId; label: string; group: string }[] = [
  { id: "menu", label: "Меню: «Учёба» → Китайский", group: "Вход" },
  { id: "home", label: "Китайский · главная", group: "Студент" },
  { id: "home-loading", label: "Главная · загрузка (скелетоны)", group: "Студент" },
  { id: "live", label: "Эфир во встроенной комнате", group: "Студент" },
  { id: "live-zoom", label: "Эфир через Zoom / Meet", group: "Студент" },
  { id: "rec", label: "Запись урока", group: "Студент" },
  { id: "cards", label: "Карточки слов", group: "Студент" },
  { id: "quiz", label: "Мини-тест", group: "Студент" },
  { id: "quiz-result", label: "Итог теста", group: "Студент" },
  { id: "after", label: "После урока: что дальше", group: "Воронка" },
  { id: "guest", label: "Гость: запись через WhatsApp", group: "Воронка" },
  { id: "guest-ok", label: "Гость: вы записаны", group: "Воронка" },
  { id: "funnel", label: "Воронка для команды", group: "Воронка" },
]

type Ctx = {
  screen: ScreenId
  go: (s: ScreenId) => void
  registered: boolean
  setRegistered: (v: boolean) => void
  tall: boolean
  shot: boolean
}
export const AppCtx = React.createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => React.useContext(AppCtx)

/** «Тактильный» отклик: вибрация на телефонах, где она есть. */
export function haptic(ms: number | number[] = 10) {
  try { navigator.vibrate?.(ms) } catch { /* noop */ }
}
