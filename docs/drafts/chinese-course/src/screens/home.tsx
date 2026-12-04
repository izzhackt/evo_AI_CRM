import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  CalendarDaysIcon, CalendarPlusIcon, CheckIcon, ChevronRightIcon, ClockIcon, FlameIcon, LockIcon,
  PlayIcon, BellRingIcon, BellIcon, BookOpenIcon, GraduationCapIcon, SparklesIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { IMG, LEVELS, NEXT_LIVE, PATH, SCHEDULE } from "@/data"
import { BottomNav, Reveal, Section, TopBar } from "@/components/evo/shell"
import { Countdown } from "@/components/evo/countdown"
import { AvatarStack, Example, LiveDot, Ring } from "@/components/evo/bits"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"

import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Spinner } from "@/components/ui/spinner"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

export function LiveHero({ heroRef }: { heroRef?: React.Ref<HTMLDivElement> }) {
  const { registered, setRegistered, go } = useApp()
  const [pending, setPending] = React.useState(false)
  const register = () => {
    haptic(12)
    setPending(true)
    setTimeout(() => {
      setPending(false)
      setRegistered(true)
      haptic(25)
      toast.success("Вы записаны на эфир", { description: "Напомним в WhatsApp за 1 час до начала" })
    }, 700)
  }
  return (
    <div ref={heroRef} className="hero-wash relative overflow-hidden rounded-[20px] p-5 text-white shadow-[0_24px_48px_-24px_rgb(23_24_28/0.6)]">
      <span aria-hidden className="hz pointer-events-none absolute -right-4 -bottom-10 text-[170px] font-bold leading-none text-white/[0.05]">课</span>
      <div className="relative flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="gap-1.5 border-0 bg-brand px-2.5 text-white"><LiveDot /> Бесплатный эфир</Badge>
          <Badge variant="outline" className="border-white/20 text-white/85">{NEXT_LIVE.level} · урок {NEXT_LIVE.lesson}</Badge>
        </div>
        <div>
          <h2 className="text-[26px] leading-[1.15] font-semibold tracking-tight">
            {NEXT_LIVE.title} <span className="hz font-medium text-white/75">{NEXT_LIVE.hanzi}</span>
          </h2>
          <p className="mt-1.5 flex items-center gap-1.5 text-[15px] text-hero-muted">
            <CalendarDaysIcon className="size-4 shrink-0" /> Сб, 5 декабря · {NEXT_LIVE.time} ({NEXT_LIVE.tz}) · {NEXT_LIVE.durationMin} мин
          </p>
        </div>
        <Countdown startSec={NEXT_LIVE.startsInSec} />
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Avatar className="size-10 ring-2 ring-white/15">
              <AvatarFallback className="bg-[#f6c6cb] font-bold text-[#8a0f1c]">ЛМ</AvatarFallback>
            </Avatar>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{NEXT_LIVE.teacher} <Example className="ml-1" /></div>
              <div className="truncate text-xs text-white/60">{NEXT_LIVE.teacherNote}</div>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1">
            <AvatarStack names={["Айдана", "Тимур", "Алина"]} />
            <span className="text-[11px] whitespace-nowrap text-white/60">{NEXT_LIVE.registered + (registered ? 1 : 0)} записались</span>
          </div>
        </div>
        <AnimatePresence mode="wait" initial={false}>
          {!registered ? (
            <motion.div key="cta" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="flex flex-col gap-2">
              <motion.div whileTap={{ scale: 0.97 }}>
                <Button size="lg" onClick={register} disabled={pending} className="h-12 w-full bg-white text-[16px] text-graphite hover:bg-white/90">
                  {pending ? <Spinner data-icon="inline-start" /> : <CalendarPlusIcon data-icon="inline-start" />}
                  {pending ? "Записываем…" : "Записаться в один тап"}
                </Button>
              </motion.div>
              <p className="text-center text-xs text-white/55">Бесплатно. Ссылку и напоминание пришлём в WhatsApp</p>
            </motion.div>
          ) : (
            <motion.div key="done" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 26 }} className="flex flex-col gap-2">
              <div className="flex items-center gap-3 rounded-xl bg-white/[0.08] p-3 ring-1 ring-white/10">
                <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 18, delay: 0.05 }} className="grid size-9 place-items-center rounded-full bg-[#2fbf71] text-white">
                  <CheckIcon className="size-5" strokeWidth={3} />
                </motion.span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold">Вы записаны</div>
                  <div className="text-xs text-white/65">Напомним в WhatsApp за 1 час</div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" className="h-11 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white"><CalendarPlusIcon data-icon="inline-start" />В календарь</Button>
                <Button variant="outline" onClick={() => go("live")} className="h-11 border-white/20 bg-transparent text-white hover:bg-white/10 hover:text-white">Демо: эфир<ChevronRightIcon data-icon="inline-end" /></Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  )
}

export function ContinueCard() {
  const { go } = useApp()
  return (
    <motion.button whileTap={{ scale: 0.98 }} onClick={() => { haptic(); go("rec") }} className="group w-full text-left">
      <Card className="gap-0 overflow-hidden py-0">
        <div className="relative aspect-[16/8] overflow-hidden">
          <img src={IMG.family} alt="" className="absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
          <Badge className="absolute top-3 left-3 border-0 bg-black/55 text-white backdrop-blur">Запись · 54 мин</Badge>
          <span className="absolute right-3 bottom-3 grid size-12 place-items-center rounded-full bg-white text-graphite shadow-lg"><PlayIcon className="ml-0.5 size-5 fill-current" /></span>
          <div className="absolute bottom-3 left-3 text-white">
            <div className="text-xs font-medium text-white/75">Продолжить просмотр</div>
            <div className="text-lg leading-tight font-semibold">Урок 3 · Семья <span className="hz">家人</span></div>
          </div>
          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><div className="h-full w-[34%] bg-brand" /></div>
        </div>
        <CardContent className="flex items-center justify-between gap-3 py-3">
          <span className="text-sm text-muted-foreground">с 18:20 · осталось 36 мин</span>
          <span className="flex items-center gap-1 text-sm font-semibold text-brand">Смотреть <ChevronRightIcon className="size-4" /></span>
        </CardContent>
      </Card>
    </motion.button>
  )
}

export function ProgressCard() {
  const weekends = [true, true, true, false]
  return (
    <Card className="py-4">
      <CardContent className="flex items-center gap-4">
        <Ring value={2 / 12} size={64} stroke={7}>
          <span className="text-sm font-bold tnum">2/12</span>
        </Ring>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold">HSK 1</span>
            <span className="flex items-center gap-1 text-sm font-semibold text-[#c2410c]"><FlameIcon className="size-4 fill-[#fb923c] text-[#c2410c]" /> 3 выходных</span>
          </div>
          <div className="flex gap-1.5" aria-label="Серия выходных">
            {weekends.map((w, i) => (
              <span key={i} className={cn("h-2 flex-1 rounded-full", w ? "bg-[#fb923c]" : "bg-muted")} />
            ))}
          </div>
          <div className="flex gap-3 text-xs text-muted-foreground">
            <span><b className="text-foreground tnum">34</b> слова</span>
            <span><b className="text-foreground tnum">3</b> эфира</span>
            <span><b className="text-foreground tnum">92%</b> верно</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export function PathSection() {
  const { go } = useApp()
  const [level, setLevel] = React.useState("hsk1")
  return (
    <Section title="Путь" action={<span className="text-sm text-muted-foreground">12 уроков · 150 слов</span>}>
      <ToggleGroup type="single" value={level} onValueChange={(v) => v && setLevel(v)} variant="outline" className="w-full">
        {LEVELS.map((l) => (
          <ToggleGroupItem key={l.id} value={l.id} disabled={!l.open} className="flex-1 gap-1 data-[state=on]:bg-graphite data-[state=on]:text-white">
            {!l.open && <LockIcon />}{l.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Card className="py-2">
        <ol className="relative flex flex-col">
          {PATH.map((p, i) => {
            const last = i === PATH.length - 1
            return (
              <li key={p.n}>
                <button
                  disabled={p.state === "locked"}
                  onClick={() => { haptic(); go(p.state === "next" ? "home" : "rec") }}
                  className={cn("relative flex w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-muted/50 disabled:hover:bg-transparent", p.state === "current" && "bg-brand-soft/60")}
                >
                  {!last && <span aria-hidden className={cn("absolute top-[54px] left-[39px] h-[calc(100%-30px)] w-0.5 rounded", p.state === "done" ? "bg-ok/40" : "bg-border")} />}
                  <span className={cn(
                    "relative z-10 grid size-12 shrink-0 place-items-center rounded-2xl text-lg font-bold hz",
                    p.state === "done" && "bg-ok-soft text-ok",
                    p.state === "current" && "bg-brand text-white shadow-[0_8px_20px_-8px_rgb(215_2_23/0.7)]",
                    p.state === "next" && "bg-graphite text-white",
                    p.state === "locked" && "bg-muted text-muted-foreground/70",
                  )}>
                    {p.hanzi}
                    {p.state === "done" && <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-ok text-white ring-2 ring-card"><CheckIcon className="size-3" strokeWidth={3.5} /></span>}
                    {p.state === "current" && <span className="absolute -inset-1 -z-10 animate-pulse rounded-[20px] bg-brand/20" />}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn("truncate font-semibold", p.state === "locked" && "text-muted-foreground")}>{p.n}. {p.ru}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.state === "done" && `Пройден · верно ${p.score}`}
                      {p.state === "current" && "Смотрите запись · 34%"}
                      {p.state === "next" && "Эфир в субботу, 11:00"}
                      {p.state === "locked" && "Откроется после эфира"}
                    </span>
                  </span>
                  {p.state === "current" && <Badge className="bg-brand">Продолжить</Badge>}
                  {p.state === "next" && <Badge variant="outline" className="gap-1"><LiveDot className="text-brand" />Эфир</Badge>}
                  {p.state === "locked" && <LockIcon className="size-4 text-muted-foreground/60" />}
                  {p.state === "done" && <ChevronRightIcon className="size-4 text-muted-foreground" />}
                </button>
              </li>
            )
          })}
        </ol>
      </Card>
    </Section>
  )
}

export function Schedule() {
  const [bells, setBells] = React.useState<Record<number, boolean>>({})
  const { registered } = useApp()
  return (
    <Section title="Эфиры на выходных" action={<span className="text-sm text-muted-foreground">бесплатно</span>}>
      <div className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
        {SCHEDULE.map((s, i) => {
          const on = i === 0 ? registered : bells[i]
          return (
            <Card key={i} className={cn("w-[240px] shrink-0 snap-start gap-3 py-4", s.soon && "ring-1 ring-brand/30")}>
              <CardContent className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex w-12 flex-col items-center rounded-xl bg-muted py-1.5">
                    <span className="text-xl leading-none font-bold tnum">{s.d}</span>
                    <span className="text-[11px] font-semibold uppercase text-muted-foreground">{s.wd}</span>
                  </div>
                  <div className="min-w-0">
                    <Badge variant="secondary" className="mb-1 whitespace-nowrap">{s.kind}</Badge>
                    <div className="flex items-center gap-1 text-sm text-muted-foreground"><ClockIcon className="size-3.5" />{s.time}</div>
                  </div>
                  <span className="hz ml-auto text-2xl font-bold whitespace-nowrap text-muted-foreground/40">{s.hz}</span>
                </div>
                <div className="truncate leading-snug font-semibold">{s.title}</div>
                <Button
                  variant={on ? "secondary" : "outline"}
                  className={cn("w-full", on && "text-ok")}
                  onClick={() => {
                    haptic()
                    if (i === 0) return
                    setBells((b) => ({ ...b, [i]: !b[i] }))
                    if (!bells[i]) toast("Напомним за час", { description: s.title })
                  }}
                >
                  {on ? <BellRingIcon data-icon="inline-start" /> : <BellIcon data-icon="inline-start" />}
                  {on ? (i === 0 ? "Вы записаны" : "Напомним") : "Напомнить"}
                </Button>
              </CardContent>
            </Card>
          )
        })}
      </div>
    </Section>
  )
}

export function ChinaHelp() {
  const { go } = useApp()
  return (
    <Card className="gap-4 overflow-hidden py-5">
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><GraduationCapIcon /></span>
          <div>
            <div className="font-semibold leading-snug">Думаете об учёбе в Китае?</div>
            <p className="text-sm text-muted-foreground">Коротко о том, что понадобится — без звонков, пока сами не попросите.</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          {[["HSK 3–4", "для программ на китайском"], ["CSCA", "экзамен для бакалавриата"], ["CSC", "стипендии до 100%"]].map(([a, b]) => (
            <div key={a} className="rounded-xl bg-muted/70 px-2 py-2.5">
              <div className="text-sm font-bold">{a}</div>
              <div className="text-[11px] leading-tight text-muted-foreground">{b}</div>
            </div>
          ))}
        </div>
        <Button variant="outline" className="w-full" onClick={() => go("after")}>
          <SparklesIcon data-icon="inline-start" />Узнать, что нужно мне
        </Button>
      </CardContent>
    </Card>
  )
}

function FloatingCta({ show }: { show: boolean }) {
  const { registered, setRegistered } = useApp()
  return (
    <AnimatePresence>
      {show && !registered && (
        <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 30, opacity: 0 }} transition={{ type: "spring", stiffness: 400, damping: 30 }}
          className="pointer-events-none sticky bottom-[88px] z-30 -mt-14 flex justify-center px-4">
          <button
            onClick={() => { haptic(15); setRegistered(true); toast.success("Вы записаны на эфир", { description: "Сб, 5 декабря, 11:00 · напомним в WhatsApp" }) }}
            className="pointer-events-auto flex h-12 items-center gap-2.5 rounded-full bg-graphite pr-2 pl-4 text-sm font-semibold text-white shadow-xl"
          >
            <LiveDot className="text-brand" /> Эфир в сб, 11:00
            <span className="rounded-full bg-brand px-3 py-1.5">Записаться</span>
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function HomeScreen() {
  const { tall } = useApp()
  const heroRef = React.useRef<HTMLDivElement>(null)
  const [heroGone, setHeroGone] = React.useState(false)
  React.useEffect(() => {
    if (!heroRef.current || tall) return
    const io = new IntersectionObserver(([e]) => setHeroGone(!e.isIntersecting && e.boundingClientRect.top < 0), { threshold: 0 })
    io.observe(heroRef.current)
    return () => io.disconnect()
  }, [tall])
  return (
    <div className="flex flex-1 flex-col">
      <TopBar />
      <main className="flex flex-1 flex-col gap-6 px-4 pt-5 pb-8">
        <Reveal>
          <div className="flex items-end justify-between gap-3 px-1">
            <div>
              <div className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">Учёба</div>
              <h1 className="mt-1 flex items-baseline gap-2 text-[34px] leading-none font-bold tracking-tight">Китайский <span className="hz text-xl font-medium text-muted-foreground">中文</span></h1>
            </div>
            <Badge variant="outline" className="mb-1 gap-1 bg-card"><FlameIcon className="fill-[#fb923c] text-[#c2410c]" />3</Badge>
          </div>
          <p className="mt-2 px-1 text-[15px] text-muted-foreground">Бесплатные живые уроки по выходным и записи — когда удобно.</p>
        </Reveal>
        <Reveal i={1}><LiveHero heroRef={heroRef} /></Reveal>
        <Reveal i={2}><ContinueCard /></Reveal>
        <Reveal i={3}><ProgressCard /></Reveal>
        <Reveal i={4}><PathSection /></Reveal>
        <Reveal i={5}><Schedule /></Reveal>
        <Reveal i={6}><ChinaHelp /></Reveal>
        <div className="flex items-center justify-center gap-2 pt-1 text-xs text-muted-foreground"><BookOpenIcon className="size-3.5" /> Тот же движок уроков, что в «Английском»</div>
      </main>
      <FloatingCta show={heroGone} />
      <BottomNav />
    </div>
  )
}

export function HomeLoading() {
  return (
    <div className="flex flex-1 flex-col">
      <TopBar />
      <main className="flex flex-1 flex-col gap-6 px-4 pt-5 pb-8" aria-busy>
        <div className="flex flex-col gap-2 px-1"><Skeleton className="h-3 w-16" /><Skeleton className="h-9 w-48" /><Skeleton className="h-4 w-full" /></div>
        <div className="hero-wash flex flex-col gap-4 rounded-[20px] p-5">
          <div className="flex gap-2"><Skeleton className="h-5 w-32 bg-white/10" /><Skeleton className="h-5 w-24 bg-white/10" /></div>
          <Skeleton className="h-7 w-3/4 bg-white/10" /><Skeleton className="h-4 w-2/3 bg-white/10" />
          <div className="grid grid-cols-4 gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 bg-white/10" />)}</div>
          <Skeleton className="h-12 w-full bg-white/15" />
        </div>
        <Skeleton className="aspect-[16/8] w-full rounded-xl" />
        <div className="flex items-center gap-4 rounded-xl bg-card p-4 ring-1 ring-border"><Skeleton className="size-16 rounded-full" /><div className="flex flex-1 flex-col gap-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-2 w-full" /><Skeleton className="h-3 w-2/3" /></div></div>
        <div className="flex flex-col gap-1 rounded-xl bg-card p-2 ring-1 ring-border">
          {[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-3 p-2"><Skeleton className="size-12 rounded-2xl" /><div className="flex flex-1 flex-col gap-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></div></div>)}
        </div>
      </main>
      <BottomNav />
    </div>
  )
}
