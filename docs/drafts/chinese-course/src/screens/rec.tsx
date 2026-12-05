import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  PlayIcon, PauseIcon, Volume2Icon, MaximizeIcon, CheckIcon, ChevronRightIcon, BookmarkIcon,
  LightbulbIcon, Layers3Icon, RepeatIcon, ThumbsUpIcon, DownloadIcon, Gauge,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { CHAPTERS, IMG, VOCAB } from "@/data"
import { StickyBottom, TopBar } from "@/components/evo/shell"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Card, CardContent } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

const DUR = 3240

function fmt(s: number) {
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`
}

function Player({ pos, setPos }: { pos: number; setPos: (n: number) => void }) {
  const [playing, setPlaying] = React.useState(false)
  const [speed, setSpeed] = React.useState(1)
  React.useEffect(() => {
    if (!playing) return
    const t = setInterval(() => setPos(Math.min(DUR, pos + speed)), 1000)
    return () => clearInterval(t)
  }, [playing, pos, speed, setPos])
  return (
    <div className="bg-black">
      <div className="relative aspect-video overflow-hidden">
        <img src={IMG.family} alt="Кадр записи урока (пример)" className="absolute inset-0 size-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30" />
        <Badge className="absolute top-3 left-3 border-0 bg-black/55 text-white backdrop-blur">Запись эфира · 28 ноя</Badge>
        <motion.button
          whileTap={{ scale: 0.9 }}
          onClick={() => { haptic(); setPlaying((p) => !p) }}
          aria-label={playing ? "Пауза" : "Смотреть"}
          className="absolute right-3 bottom-3 grid size-14 place-items-center rounded-full bg-white/95 text-graphite shadow-2xl"
        >
          {playing ? <PauseIcon className="size-7 fill-current" /> : <PlayIcon className="ml-1 size-7 fill-current" />}
        </motion.button>
        <div className="absolute bottom-3 left-3 rounded-lg bg-black/55 px-2.5 py-1 text-sm font-semibold text-white backdrop-blur">
          Глава 3 · 我有… «у меня есть»
        </div>
      </div>
      <div className="flex flex-col gap-2 px-3 pt-2.5 pb-3 text-white">
        <div className="relative h-5">
          <input
            type="range" min={0} max={DUR} value={pos} onChange={(e) => setPos(+e.target.value)} aria-label="Позиция"
            className="absolute inset-0 z-10 w-full cursor-pointer opacity-0"
          />
          <div className="absolute top-1/2 h-1.5 w-full -translate-y-1/2 rounded-full bg-white/20">
            <div className="h-full rounded-full bg-brand" style={{ width: `${(pos / DUR) * 100}%` }} />
            {CHAPTERS.slice(1).map((c) => <span key={c.t} className="absolute top-0 h-full w-0.5 bg-black" style={{ left: `${(c.s / DUR) * 100}%` }} />)}
          </div>
          <span className="absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${(pos / DUR) * 100}%` }} />
        </div>
        <div className="flex items-center gap-3 text-sm text-white/75">
          <span className="tnum">{fmt(pos)} / {fmt(DUR)}</span>
          <button onClick={() => { const s = speed === 1 ? 1.25 : speed === 1.25 ? 1.5 : speed === 1.5 ? 0.75 : 1; setSpeed(s); haptic() }} className="ml-auto flex h-8 items-center gap-1 rounded-md bg-white/10 px-2 text-xs font-semibold text-white"><Gauge className="size-3.5" />{speed}×</button>
          <button aria-label="Звук" className="grid size-8 place-items-center"><Volume2Icon className="size-5" /></button>
          <button aria-label="Во весь экран" className="grid size-8 place-items-center"><MaximizeIcon className="size-5" /></button>
        </div>
      </div>
    </div>
  )
}

export function Flashcards({ compact }: { compact?: boolean }) {
  const [i, setI] = React.useState(0)
  const [flipped, setFlipped] = React.useState(false)
  const [known, setKnown] = React.useState(0)
  const [dir, setDir] = React.useState(1)
  const w = VOCAB[i % VOCAB.length]
  const next = (k: boolean) => {
    haptic(k ? 12 : 20)
    if (k) setKnown((n) => n + 1)
    setDir(k ? 1 : -1)
    setFlipped(false)
    setI((n) => n + 1)
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold">Карточка {(i % VOCAB.length) + 1} из {VOCAB.length}</span>
        <span className="text-muted-foreground">Знаю: <b className="text-ok tnum">{known}</b></span>
      </div>
      <Progress value={(((i % VOCAB.length) + 1) / VOCAB.length) * 100} className="h-1.5" />
      <div className="relative" style={{ perspective: 1200 }}>
        <AnimatePresence mode="popLayout" custom={dir} initial={false}>
          <motion.button
            key={i}
            custom={dir}
            initial={{ x: dir * 60, opacity: 0, rotate: dir * 4 }}
            animate={{ x: 0, opacity: 1, rotate: 0 }}
            exit={{ x: -dir * 80, opacity: 0, rotate: -dir * 6 }}
            transition={{ type: "spring", stiffness: 320, damping: 30 }}
            onClick={() => { haptic(); setFlipped((f) => !f) }}
            className={cn("relative w-full", compact ? "h-[220px]" : "h-[300px]")}
            aria-label="Перевернуть карточку"
          >
            <motion.div className="preserve-3d relative size-full" animate={{ rotateY: flipped ? 180 : 0 }} transition={{ type: "spring", stiffness: 260, damping: 24 }}>
              <div className="backface-hidden absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl border bg-card shadow-[0_24px_48px_-28px_rgb(16_24_40/0.45)]">
                <span className="hz text-[84px] leading-none font-bold">{w.hz}</span>
                <span className="text-sm text-muted-foreground">Нажмите, чтобы увидеть перевод</span>
              </div>
              <div className="backface-hidden hero-wash absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl px-6 text-white" style={{ transform: "rotateY(180deg)" }}>
                <span className="text-xl font-semibold text-[#ff8a95]">{w.py}</span>
                <span className="text-[26px] leading-tight font-semibold">{w.ru}</span>
                <span className="mt-2 hz text-lg text-white/85">{w.ex}</span>
                <span className="text-sm text-white/60">{w.exRu}</span>
              </div>
            </motion.div>
          </motion.button>
        </AnimatePresence>
        <button onClick={(e) => { e.stopPropagation(); haptic(); toast(`🔊 ${w.py}`) }} aria-label="Произношение" className="absolute top-3 right-3 z-10 grid size-11 place-items-center rounded-full border bg-card shadow-sm"><Volume2Icon className="size-5" /></button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-12 text-[15px]" onClick={() => next(false)}><RepeatIcon data-icon="inline-start" />Повторить</Button>
        <Button className="h-12 bg-ok text-[15px] hover:bg-ok/90" onClick={() => next(true)}><ThumbsUpIcon data-icon="inline-start" />Знаю</Button>
      </div>
    </div>
  )
}

function Waves({ on }: { on: boolean }) {
  return (
    <span className="flex h-4 items-end gap-0.5" aria-hidden>
      {[0, 1, 2, 3].map((k) => (
        <motion.span key={k} className="w-0.5 rounded bg-brand" animate={on ? { height: [4, 14, 6, 12, 4] } : { height: 4 }} transition={{ duration: 0.8, repeat: on ? Infinity : 0, delay: k * 0.1 }} />
      ))}
    </span>
  )
}

export function RecScreen({ initialTab = "notes" }: { initialTab?: string }) {
  const { go } = useApp()
  const [pos, setPos] = React.useState(1100)
  const [playing, setPlaying] = React.useState<number | null>(initialTab === "vocab" ? 0 : null)
  const [saved, setSaved] = React.useState<Record<number, boolean>>({ 1: true })
  const current = [...CHAPTERS].reverse().find((c) => pos >= c.s)?.t
  return (
    <div className="flex flex-1 flex-col bg-card">
      <TopBar back="home" title="Урок 3 · Семья" />
      <Player pos={pos} setPos={setPos} />
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3.5">
        <div>
          <h1 className="text-lg leading-tight font-semibold">Урок 3 · Семья <span className="hz">家人</span></h1>
          <p className="text-sm text-muted-foreground">HSK 1 · Лю Мэй (пример) · 12 слов</p>
        </div>
        <Button variant="outline" size="icon" className="size-10 shrink-0" aria-label="Скачать конспект"><DownloadIcon /></Button>
      </div>
      <Tabs defaultValue={initialTab} className="flex-1 gap-0">
        <TabsList variant="line" className="h-11 w-full justify-start gap-2 border-b px-3">
          <TabsTrigger value="notes" className="flex-none px-2 text-[15px]">Конспект</TabsTrigger>
          <TabsTrigger value="chapters" className="flex-none px-2 text-[15px]">Главы</TabsTrigger>
          <TabsTrigger value="vocab" className="flex-none px-2 text-[15px]">Слова · 12</TabsTrigger>
          <TabsTrigger value="cards" className="flex-none px-2 text-[15px]"><Layers3Icon />Карточки</TabsTrigger>
        </TabsList>
        <TabsContent value="notes" className="flex flex-col gap-4 px-4 py-5 text-[15px] leading-relaxed">
          <div>
            <h3 className="mb-1 font-semibold">Как сказать «у меня есть»</h3>
            <p><span className="hz font-semibold">我有</span> <span className="text-brand">wǒ yǒu</span> + кто/что. Например: <span className="hz">我有一个哥哥</span> — «у меня есть старший брат».</p>
          </div>
          <Alert className="border-[#f0d27a] bg-[#fffaeb]">
            <LightbulbIcon />
            <AlertTitle>Запомните</AlertTitle>
            <AlertDescription>Перед людьми ставится счётное слово <span className="hz font-semibold">个</span> (gè): <span className="hz">一个姐姐</span>, <span className="hz">两个哥哥</span>.</AlertDescription>
          </Alert>
          <div>
            <h3 className="mb-1 font-semibold">Домашнее задание</h3>
            <p className="text-muted-foreground">Расскажите о своей семье 3 фразами и пришлите голосовое — преподаватель ответит на эфире.</p>
          </div>
        </TabsContent>
        <TabsContent value="chapters" className="py-2">
          {CHAPTERS.map((c) => {
            const on = c.t === current
            return (
              <button key={c.t} onClick={() => { haptic(); setPos(c.s) }} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50", on && "bg-brand-soft/70")}>
                <span className={cn("w-12 shrink-0 text-sm tnum", on ? "font-semibold text-brand" : "text-muted-foreground")}>{c.t}</span>
                <span className={cn("flex-1 text-[15px]", on && "font-semibold")}>{c.ru}</span>
                {c.done && !on && <CheckIcon className="size-4 text-ok" />}
                {on && <Badge>Сейчас</Badge>}
              </button>
            )
          })}
        </TabsContent>
        <TabsContent value="vocab" className="flex flex-col gap-2 px-4 py-4">
          {VOCAB.map((v, k) => (
            <Card key={v.hz} className="py-3">
              <CardContent className="flex items-center gap-3">
                <span className="hz w-16 shrink-0 text-[30px] leading-none font-semibold">{v.hz}</span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-[15px] font-semibold text-brand">{v.py}</span>
                  <span className="truncate text-sm text-muted-foreground">{v.ru}</span>
                </span>
                <motion.button whileTap={{ scale: 0.88 }} onClick={() => { haptic(); setSaved((s) => ({ ...s, [k]: !s[k] })) }} aria-label="В избранное" className="grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted">
                  <BookmarkIcon className={cn("size-5", saved[k] && "fill-brand text-brand")} />
                </motion.button>
                <motion.button whileTap={{ scale: 0.88 }} onClick={() => { haptic(); setPlaying(playing === k ? null : k) }} aria-label="Произношение" className={cn("grid size-10 place-items-center rounded-full border", playing === k && "border-brand bg-brand-soft")}>
                  {playing === k ? <Waves on /> : <Volume2Icon className="size-5" />}
                </motion.button>
              </CardContent>
            </Card>
          ))}
          <Button variant="ghost" className="h-11 text-muted-foreground">Ещё 7 слов<ChevronRightIcon data-icon="inline-end" /></Button>
        </TabsContent>
        <TabsContent value="cards" className="px-4 py-5"><Flashcards /></TabsContent>
      </Tabs>
      <StickyBottom>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" className="size-12 shrink-0" onClick={() => go("cards")} aria-label="Карточки"><Layers3Icon /></Button>
          <motion.div whileTap={{ scale: 0.98 }} className="min-w-0 flex-1">
            <Button className="h-12 w-full text-[16px]" onClick={() => { haptic(12); go("quiz") }}>Проверить себя · 3 вопроса<ChevronRightIcon data-icon="inline-end" /></Button>
          </motion.div>
        </div>
      </StickyBottom>
    </div>
  )
}

export function CardsScreen() {
  const { go } = useApp()
  return (
    <div className="flex flex-1 flex-col">
      <TopBar back="rec" title="Карточки · Семья" />
      <main className="flex flex-1 flex-col gap-5 px-4 pt-5 pb-6">
        <div className="px-1">
          <h1 className="text-2xl font-bold tracking-tight">Слова урока <span className="hz text-muted-foreground">家人</span></h1>
          <p className="text-sm text-muted-foreground">Нажмите на карточку — перевернётся. «Повторить» вернёт слово позже.</p>
        </div>
        <Flashcards />
        <Card className="py-3"><CardContent className="flex items-center justify-between text-sm"><span className="text-muted-foreground">Слова с ошибками попадут в «Повторение»</span><Button variant="link" className="px-0" onClick={() => go("quiz")}>К тесту</Button></CardContent></Card>
      </main>
    </div>
  )
}
