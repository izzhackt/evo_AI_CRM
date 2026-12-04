import * as React from "react"
import { AnimatePresence, motion, useAnimate } from "motion/react"
import confetti from "canvas-confetti"
import { CheckIcon, XIcon, Volume2Icon, ChevronRightIcon, RotateCcwIcon, SparklesIcon, TrophyIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { QUIZ } from "@/data"
import { TopBar } from "@/components/evo/shell"
import { Ring } from "@/components/evo/bits"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"

const qs = () => new URLSearchParams(location.search)

export function QuizScreen() {
  const { go, tall } = useApp()
  const preset = qs().get("answer")
  const [idx, setIdx] = React.useState(0)
  const [sel, setSel] = React.useState<number | null>(preset === "wrong" ? 0 : preset === "right" ? 1 : null)
  const [checked, setChecked] = React.useState(preset != null)
  const [scope, animate] = useAnimate()
  const q = QUIZ[idx]
  const ok = sel === q.right
  const check = () => {
    if (sel == null) return
    setChecked(true)
    if (sel === q.right) haptic(20)
    else {
      haptic([30, 40, 30])
      animate(scope.current, { x: [0, -10, 10, -6, 6, 0] }, { duration: 0.4 })
    }
  }
  const next = () => {
    if (idx === QUIZ.length - 1) return go("quiz-result")
    setIdx(idx + 1); setSel(null); setChecked(false)
  }
  return (
    <div className="flex flex-1 flex-col bg-card">
      <TopBar back="rec" title="Проверка · Урок 3" />
      <div className="flex gap-1.5 px-4 pt-4">
        {QUIZ.map((_, k) => (
          <span key={k} className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <motion.span className="block h-full rounded-full bg-ok" initial={false} animate={{ width: k < idx || (k === idx && checked) ? "100%" : "0%" }} transition={{ duration: 0.4 }} />
          </span>
        ))}
      </div>
      <main className="flex flex-1 flex-col gap-5 px-4 pt-6 pb-6">
        <div className="flex flex-col gap-2">
          <span className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">Вопрос {idx + 1} из {QUIZ.length}</span>
          <h1 className="text-[26px] leading-tight font-semibold tracking-tight">{q.q}</h1>
          {q.audio && (
            <button onClick={() => haptic()} className="mt-1 flex w-fit items-center gap-2 rounded-full bg-brand-soft py-2 pr-4 pl-2 text-sm font-semibold text-brand">
              <span className="grid size-8 place-items-center rounded-full bg-brand text-white"><Volume2Icon className="size-4" /></span>
              Послушать: {q.audio}
            </button>
          )}
        </div>
        <div ref={scope} className="grid grid-cols-2 gap-3" role="radiogroup">
          {q.options.map((o, k) => {
            const isSel = sel === k
            const state = checked ? (k === q.right ? "right" : isSel ? "wrong" : "idle") : isSel ? "sel" : "idle"
            const long = o.length > 6
            return (
              <motion.button
                key={o}
                role="radio"
                aria-checked={isSel}
                whileTap={checked ? undefined : { scale: 0.96 }}
                onClick={() => { if (checked) return; haptic(6); setSel(k) }}
                className={cn(
                  "relative flex min-h-[92px] items-center justify-center rounded-2xl border-2 bg-card px-3 py-4 text-center font-semibold shadow-[0_3px_0_0_var(--border)] transition-colors",
                  long ? "col-span-2 min-h-[60px] text-[16px]" : "hz text-[32px]",
                  state === "sel" && "border-graphite shadow-[0_3px_0_0_var(--graphite)]",
                  state === "right" && "border-ok bg-ok-soft text-ok shadow-[0_3px_0_0_var(--ok)]",
                  state === "wrong" && "border-destructive bg-[#fdf0ee] text-destructive shadow-[0_3px_0_0_var(--destructive)]",
                  checked && state === "idle" && "opacity-50",
                )}
              >
                {o}
                {state === "right" && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-ok text-white"><CheckIcon className="size-4" strokeWidth={3} /></motion.span>}
                {state === "wrong" && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-destructive text-white"><XIcon className="size-4" strokeWidth={3} /></motion.span>}
              </motion.button>
            )
          })}
        </div>
      </main>
      <div className={cn("z-20", tall ? "relative" : "sticky bottom-0")}>
        <AnimatePresence mode="wait" initial={false}>
          {checked ? (
            <motion.div key="fb" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 80, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 32 }}
              className={cn("flex flex-col gap-3 rounded-t-3xl px-4 pt-4 pb-5", ok ? "bg-ok-soft" : "bg-[#fdf0ee]")}>
              <div className="flex items-start gap-3">
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full text-white", ok ? "bg-ok" : "bg-destructive")}>{ok ? <CheckIcon strokeWidth={3} /> : <XIcon strokeWidth={3} />}</span>
                <div>
                  <div className={cn("text-lg font-bold", ok ? "text-ok" : "text-destructive")}>{ok ? "Верно! 很好!" : "Почти. Правильно: " + q.options[q.right]}</div>
                  <p className="text-sm leading-snug text-foreground/80">{q.explain}{!ok && " Слово добавлено в повторение."}</p>
                </div>
              </div>
              <Button onClick={() => { haptic(); next() }} className={cn("h-12 w-full text-[16px]", ok ? "bg-ok hover:bg-ok/90" : "bg-destructive hover:bg-destructive/90")}>
                Дальше<ChevronRightIcon data-icon="inline-end" />
              </Button>
            </motion.div>
          ) : (
            <motion.div key="ck" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="border-t bg-card px-4 pt-3 pb-5">
              <Button disabled={sel == null} onClick={check} className="h-12 w-full text-[16px]">Проверить</Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

export function QuizResult({ onNext }: { onNext?: () => void }) {
  const { go, shot } = useApp()
  React.useEffect(() => {
    if (shot) return
    const t = setTimeout(() => confetti({ particleCount: 90, spread: 70, origin: { y: 0.35 }, colors: ["#d70217", "#177245", "#fb923c", "#ffffff"], disableForReducedMotion: true }), 250)
    return () => clearTimeout(t)
  }, [shot])
  return (
    <div className="flex flex-1 flex-col">
      <TopBar back="rec" title="Итог" />
      <main className="flex flex-col items-center gap-6 px-4 pt-8 pb-8 text-center">
        <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", stiffness: 260, damping: 20 }}>
          <Ring value={2 / 3} size={148} stroke={12}>
            <div className="flex flex-col items-center">
              <TrophyIcon className="mb-1 size-6 text-[#c2410c]" />
              <span className="text-3xl font-bold tnum">2/3</span>
              <span className="text-xs text-muted-foreground">верно</span>
            </div>
          </Ring>
        </motion.div>
        <div>
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">Урок 3 пройден <span className="hz">🎉</span></h1>
          <p className="mt-1 text-muted-foreground">Одно слово отправили в повторение — вернём его в карточках.</p>
        </div>
        <div className="grid w-full grid-cols-3 gap-2">
          {[["+12", "слов"], ["4", "выходных подряд"], ["3/12", "уроков HSK 1"]].map(([a, b]) => (
            <Card key={b} className="gap-0 py-3"><CardContent className="px-2"><div className="text-xl font-bold tnum">{a}</div><div className="text-[11px] leading-tight text-muted-foreground">{b}</div></CardContent></Card>
          ))}
        </div>
        <Card className="w-full py-4 text-left">
          <CardContent className="flex items-center gap-3">
            <Badge variant="secondary" className="hz px-2 text-base">时间</Badge>
            <div className="flex-1"><div className="font-semibold">Дальше: эфир «Время и даты»</div><div className="text-sm text-muted-foreground">Сб, 5 декабря · 11:00</div></div>
          </CardContent>
        </Card>
        <div className="flex w-full flex-col gap-2">
          <Button className="h-12 w-full text-[16px]" onClick={onNext ?? (() => go("after"))}>Продолжить<ChevronRightIcon data-icon="inline-end" /></Button>
          <Button variant="ghost" className="h-11 w-full" onClick={() => go("cards")}><RotateCcwIcon data-icon="inline-start" />Повторить ошибку</Button>
        </div>
        <span className="flex items-center gap-1 text-xs text-muted-foreground"><SparklesIcon className="size-3.5" />Прогресс сохраняется в кабинете</span>
      </main>
    </div>
  )
}
