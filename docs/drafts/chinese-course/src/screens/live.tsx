import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  HandIcon, SendIcon, UsersIcon, MaximizeIcon, ChevronUpIcon, CheckCircle2Icon, ExternalLinkIcon, CopyIcon,
  VideoIcon, WifiIcon, ShieldCheckIcon, Volume2Icon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { CHAT, IMG, NEXT_LIVE, QUESTIONS } from "@/data"
import { StickyBottom, TopBar } from "@/components/evo/shell"
import { LiveDot } from "@/components/evo/bits"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

const REACTIONS = ["❤️", "👏", "🔥", "😮", "🙏"]
type Float = { id: number; e: string; x: number }

function Video({ floats }: { floats: Float[] }) {
  return (
    <div className="relative aspect-video overflow-hidden bg-black">
      <img src={IMG.teacher} alt="Преподаватель у доски (пример)" className="absolute inset-0 size-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/55" />
      <div className="absolute top-3 left-3 flex items-center gap-1.5">
        <Badge className="gap-1.5 border-0 bg-brand px-2 font-bold tracking-wider text-white"><LiveDot /> LIVE</Badge>
        <Badge className="gap-1 border-0 bg-black/50 text-white backdrop-blur"><UsersIcon />87</Badge>
      </div>
      <Badge className="absolute top-3 right-3 border-0 bg-black/50 text-white tnum backdrop-blur">23:41</Badge>
      <div className="absolute bottom-3 left-3 flex items-center gap-2 text-white">
        <span className="text-sm font-semibold drop-shadow">Лю Мэй</span>
        <Volume2Icon className="size-4 opacity-80" />
      </div>
      <button aria-label="Во весь экран" className="absolute right-2 bottom-2 grid size-10 place-items-center rounded-lg text-white/90 hover:bg-white/10"><MaximizeIcon className="size-5" /></button>
      <div className="pointer-events-none absolute right-4 bottom-10 h-48 w-16">
        <AnimatePresence>
          {floats.map((f) => (
            <motion.span
              key={f.id}
              className="absolute bottom-0 text-2xl"
              style={{ left: f.x }}
              initial={{ y: 0, opacity: 0, scale: 0.6 }}
              animate={{ y: -170, opacity: [0, 1, 1, 0], scale: [0.6, 1.15, 1, 0.9], x: [0, -8, 6, -4] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 2.2, ease: "easeOut" }}
            >
              {f.e}
            </motion.span>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}

export function LiveScreen() {
  const { shot } = useApp()
  const [floats, setFloats] = React.useState<Float[]>(() =>
    shot ? [{ id: -1, e: "❤️", x: 20 }, { id: -2, e: "👏", x: 0 }, { id: -3, e: "🔥", x: 30 }] : [],
  )
  const [hand, setHand] = React.useState(false)
  const [msgs, setMsgs] = React.useState(CHAT)
  const [text, setText] = React.useState("")
  const [votes, setVotes] = React.useState<Record<number, boolean>>({ 0: true })
  const idRef = React.useRef(0)
  const react = (e: string) => {
    haptic(8)
    const id = ++idRef.current
    setFloats((f) => [...f.slice(-10), { id, e, x: Math.random() * 30 }])
    setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), 2300)
  }
  React.useEffect(() => {
    if (shot) return
    const t = setInterval(() => react(REACTIONS[Math.floor(Math.random() * 3)]), 1400)
    return () => clearInterval(t)
  }, [shot])
  const send = (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    haptic()
    setMsgs((m) => [...m, { who: "Вы", text: text.trim() }])
    setText("")
  }
  return (
    <div className="flex flex-1 flex-col bg-card">
      <TopBar back="home" title="Прямой эфир" />
      <Video floats={floats} />
      <div className="flex flex-col gap-3 border-b px-4 py-3.5">
        <div>
          <h1 className="text-lg leading-tight font-semibold">Урок {NEXT_LIVE.lesson} · {NEXT_LIVE.title} <span className="hz">{NEXT_LIVE.hanzi}</span></h1>
          <p className="text-sm text-muted-foreground">Лю Мэй (пример) · бесплатный эфир · HSK 1</p>
        </div>
        <div className="flex items-center gap-2">
          <motion.div whileTap={{ scale: 0.95 }}>
            <Button
              variant={hand ? "secondary" : "outline"}
              aria-pressed={hand}
              onClick={() => { haptic(15); setHand((h) => !h); if (!hand) toast("Рука поднята", { description: "Преподаватель увидит вас в очереди: вы 2-й" }) }}
              className={cn("h-11 px-3.5", hand && "bg-[#fff4d6] text-[#7a5b00] hover:bg-[#ffefc2]")}
            >
              <motion.span animate={hand ? { rotate: [0, -18, 14, -8, 0] } : { rotate: 0 }} transition={{ duration: 0.6 }} className="inline-flex"><HandIcon data-icon="inline-start" /></motion.span>
              {hand ? "Вы в очереди · 2" : "Поднять руку"}
            </Button>
          </motion.div>
          <div className="ml-auto flex items-center gap-0.5 rounded-full bg-muted p-1">
            {REACTIONS.slice(0, 4).map((e) => (
              <motion.button key={e} whileTap={{ scale: 1.35 }} onClick={() => react(e)} aria-label={`Реакция ${e}`} className="grid size-9 place-items-center rounded-full text-lg hover:bg-card">{e}</motion.button>
            ))}
          </div>
        </div>
      </div>
      <Tabs defaultValue="chat" className="flex-1 gap-0">
        <TabsList variant="line" className="h-11 w-full justify-start gap-2 border-b px-3">
          <TabsTrigger value="chat" className="flex-none px-2 text-[15px]">Чат</TabsTrigger>
          <TabsTrigger value="q" className="flex-none px-2 text-[15px]">Вопросы <Badge variant="secondary" className="ml-0.5">3</Badge></TabsTrigger>
          <TabsTrigger value="words" className="flex-none px-2 text-[15px]">Слова эфира</TabsTrigger>
        </TabsList>
        <TabsContent value="chat" className="flex flex-col gap-3 px-4 py-4">
          {msgs.map((m, i) => (
            <motion.div key={i} initial={i >= CHAT.length ? { opacity: 0, y: 8 } : false} animate={{ opacity: 1, y: 0 }} className={cn("flex items-start gap-2.5", m.who === "Вы" && "flex-row-reverse")}>
              <Avatar className="size-8"><AvatarFallback className={cn("text-xs font-bold", m.role === "teacher" ? "bg-[#f6c6cb] text-[#8a0f1c]" : "bg-muted")}>{m.who[0]}</AvatarFallback></Avatar>
              <div className={cn("max-w-[78%] rounded-2xl px-3 py-2 text-[14px] leading-snug", m.role === "teacher" ? "rounded-tl-sm bg-brand-soft" : m.who === "Вы" ? "rounded-tr-sm bg-graphite text-white" : "rounded-tl-sm bg-muted")}>
                <div className={cn("mb-0.5 text-xs font-semibold", m.who === "Вы" ? "text-white/60" : "text-muted-foreground")}>
                  {m.who}{m.role === "teacher" && <span className="ml-1 text-brand">· преподаватель</span>}
                </div>
                {m.text}
              </div>
            </motion.div>
          ))}
        </TabsContent>
        <TabsContent value="q" className="flex flex-col gap-2 px-4 py-4">
          {QUESTIONS.map((q, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl border p-3">
              <motion.button whileTap={{ scale: 0.9 }} onClick={() => setVotes((v) => ({ ...v, [i]: !v[i] }))} aria-pressed={!!votes[i]} className={cn("flex w-11 flex-col items-center rounded-lg py-1 text-xs font-bold", votes[i] ? "bg-brand text-white" : "bg-muted")}>
                <ChevronUpIcon className="size-4" />{q.votes + (votes[i] ? 1 : 0)}
              </motion.button>
              <div className="flex-1 text-sm leading-snug">{q.q}</div>
              {q.answered && <CheckCircle2Icon className="size-5 text-ok" />}
            </div>
          ))}
        </TabsContent>
        <TabsContent value="words" className="px-4 py-4 text-sm text-muted-foreground">星期一 … 星期天 — карточки появятся в записи.</TabsContent>
      </Tabs>
      <StickyBottom className="pt-2.5 pb-3">
        <form onSubmit={send} className="flex items-center gap-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Вопрос преподавателю…" className="h-11 rounded-full px-4 text-[15px]" aria-label="Сообщение" />
          <Button type="submit" size="icon" className="size-11 rounded-full" aria-label="Отправить"><SendIcon /></Button>
        </form>
      </StickyBottom>
    </div>
  )
}

export function LiveZoomScreen() {
  const copy = () => { haptic(); navigator.clipboard?.writeText("123 456 789").catch(() => {}); toast.success("Код скопирован") }
  return (
    <div className="flex flex-1 flex-col">
      <TopBar back="home" title="Прямой эфир" />
      <div className="hero-wash relative overflow-hidden px-5 pt-6 pb-7 text-white">
        <img src={IMG.teacher} alt="" className="absolute inset-0 size-full object-cover opacity-25 blur-[2px]" />
        <div className="absolute inset-0 bg-gradient-to-b from-graphite/40 to-graphite/90" />
        <div className="relative flex flex-col items-start gap-3">
          <Badge className="gap-1.5 border-0 bg-brand font-bold tracking-wider text-white"><LiveDot /> LIVE · идёт 23 мин</Badge>
          <h1 className="text-2xl leading-tight font-semibold">Эфир проходит в Zoom</h1>
          <p className="text-[15px] text-hero-muted">Урок 4 · Время и даты <span className="hz">时间</span> · Лю Мэй (пример)</p>
          <div className="flex items-center gap-2 text-sm text-white/70"><UsersIcon className="size-4" /> 87 участников уже внутри</div>
        </div>
      </div>
      <main className="flex flex-col gap-4 px-4 py-5">
        <Card>
          <CardHeader>
            <CardTitle>Как войти</CardTitle>
            <CardDescription>Откроется приложение Zoom или браузер</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <motion.div whileTap={{ scale: 0.98 }}>
              <Button className="h-12 w-full bg-[#0b5cff] text-[16px] hover:bg-[#0b5cff]/90" onClick={() => haptic(15)}>
                <VideoIcon data-icon="inline-start" />Открыть Zoom<ExternalLinkIcon data-icon="inline-end" />
              </Button>
            </motion.div>
            <button onClick={copy} className="flex items-center justify-between rounded-xl border border-dashed px-3.5 py-3 text-left hover:bg-muted/50">
              <span>
                <span className="block text-xs text-muted-foreground">Код конференции</span>
                <span className="font-semibold tracking-wider tnum">123 456 789</span>
              </span>
              <span className="flex items-center gap-1.5 text-sm font-semibold text-brand"><CopyIcon className="size-4" />Копировать</span>
            </button>
            <Button variant="outline" className="h-11 w-full">Google Meet — запасная ссылка</Button>
          </CardContent>
        </Card>
        <Alert>
          <WifiIcon />
          <AlertTitle>Плохой интернет?</AlertTitle>
          <AlertDescription>Запись, конспект и тест появятся здесь через час после эфира — ничего не потеряете.</AlertDescription>
        </Alert>
        <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground"><ShieldCheckIcon className="size-4" /> Посещение засчитаем по кнопке «Открыть Zoom»</div>
      </main>
    </div>
  )
}
