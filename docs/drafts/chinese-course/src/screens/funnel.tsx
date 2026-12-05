import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { toast } from "sonner"
import {
  CheckIcon, GraduationCapIcon, MessageCircleIcon, FileTextIcon, CalendarDaysIcon, ChevronRightIcon, UsersIcon,
  PlayCircleIcon, BellRingIcon, UserPlusIcon, ShieldCheckIcon, SparklesIcon, VideoIcon, StarIcon, CalendarPlusIcon, ClockIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { IMG, NEXT_LIVE } from "@/data"
import { ExampleStrip, StickyBottom, TopBar } from "@/components/evo/shell"
import { Countdown } from "@/components/evo/countdown"
import { AvatarStack, Example, LiveDot } from "@/components/evo/bits"
import { QuizResult } from "./quiz"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldSet, FieldLegend } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Spinner } from "@/components/ui/spinner"
import { Separator } from "@/components/ui/separator"
import logo from "@/assets/evo-logo.png"

/* ---------------- После урока: полезный, не продающий лист ---------------- */
export function AfterScreen() {
  const { go } = useApp()
  const [open, setOpen] = React.useState(true)
  const [goals, setGoals] = React.useState<string[]>(["bach"])
  const [sent, setSent] = React.useState<null | "call" | "guide">(new URLSearchParams(location.search).get("sent") === "1" ? "call" : null)
  const [pending, setPending] = React.useState<null | "call" | "guide">(null)
  const submit = (kind: "call" | "guide") => {
    haptic(12); setPending(kind)
    setTimeout(() => { setPending(null); setSent(kind); haptic(25); toast.success(kind === "call" ? "Заявка у куратора" : "Гайд отправлен в WhatsApp") }, 700)
  }
  return (
    <>
      <QuizResult onNext={() => setOpen(true)} />
      {open && <div aria-hidden onClick={() => setOpen(false)} className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />}
      <Drawer open={open} onOpenChange={(o) => { setOpen(o) }} modal={false}>
        <DrawerContent className="max-h-[94%]">
          <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
            <AnimatePresence mode="wait" initial={false}>
              {!sent ? (
                <motion.div key="ask" exit={{ opacity: 0, y: -10 }}>
                  <DrawerHeader className="items-start gap-1.5 px-5 pt-2 text-left">
                    <Badge variant="secondary" className="w-fit gap-1"><SparklesIcon />3 урока из 12 — отличный темп</Badge>
                    <DrawerTitle className="text-left text-[22px] leading-tight font-semibold">Китайский — это и про учёбу в Китае</DrawerTitle>
                    <DrawerDescription className="text-left text-[15px]">Думаете о вузе? Покажем, сколько времени нужно и что сдавать. Нет — просто продолжайте уроки.</DrawerDescription>
                  </DrawerHeader>
                  <div className="flex flex-col gap-4 px-5 pb-2">
                    <ol className="grid grid-cols-3 gap-2">
                      {[
                        { t: "Сейчас", d: "HSK 1, эфиры", on: true },
                        { t: "6–9 мес", d: "HSK 3 для подготовки" },
                        { t: "Подача", d: "CSCA и стипендия CSC" },
                      ].map((s, i) => (
                        <li key={i} className={cn("flex flex-col gap-1 rounded-xl p-2.5", s.on ? "bg-brand-soft" : "bg-muted/70")}>
                          <span className={cn("grid size-6 place-items-center rounded-full text-xs font-bold", s.on ? "bg-brand text-white" : "bg-card text-muted-foreground ring-1 ring-border")}>{i + 1}</span>
                          <span className="text-sm leading-tight font-semibold">{s.t}</span><span className="text-xs leading-tight text-muted-foreground">{s.d}</span>
                        </li>
                      ))}
                    </ol>
                    <FieldSet>
                      <FieldLegend variant="label">Что вам интересно?</FieldLegend>
                      <ToggleGroup type="multiple" value={goals} onValueChange={(v) => { haptic(6); setGoals(v) }} variant="outline" className="flex w-full flex-wrap justify-start" spacing={2}>
                        {[["bach", "Бакалавриат"], ["mast", "Магистратура"], ["lang", "Языковой год"], ["just", "Просто язык"]].map(([v, l]) => (
                          <ToggleGroupItem key={v} value={v} className="h-10 rounded-full px-4 data-[state=on]:border-graphite data-[state=on]:bg-graphite data-[state=on]:text-white">
                            {goals.includes(v) && <CheckIcon />}{l}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    </FieldSet>
                  </div>
                  <DrawerFooter className="gap-2 px-5 pt-3 pb-5">
                    <motion.div whileTap={{ scale: 0.98 }}>
                      <Button className="h-12 w-full text-[16px]" disabled={!!pending} onClick={() => submit("call")}>
                        {pending === "call" ? <Spinner data-icon="inline-start" /> : <GraduationCapIcon data-icon="inline-start" />}Бесплатная консультация · 15 мин
                      </Button>
                    </motion.div>
                    <Button variant="outline" className="h-12 w-full text-[15px]" disabled={!!pending} onClick={() => submit("guide")}>
                      {pending === "guide" ? <Spinner data-icon="inline-start" /> : <FileTextIcon data-icon="inline-start" />}Сначала пришлите гайд в WhatsApp
                    </Button>
                    <Button variant="ghost" className="h-11 w-full text-muted-foreground" onClick={() => { setOpen(false); go("home") }}>Не сейчас — к урокам</Button>
                    <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground"><ShieldCheckIcon className="size-3.5" />Без звонков без вашего согласия. Покажем один раз.</p>
                  </DrawerFooter>
                </motion.div>
              ) : (
                <motion.div key="ok" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-center gap-4 px-5 pt-6 pb-8 text-center">
                  <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 16 }} className="grid size-16 place-items-center rounded-full bg-ok text-white shadow-[0_12px_30px_-10px_var(--ok)]"><CheckIcon className="size-8" strokeWidth={3} /></motion.span>
                  <DrawerTitle className="text-[22px]">{sent === "call" ? "Куратор напишет вам сегодня" : "Гайд уже в WhatsApp"}</DrawerTitle>
                  <DrawerDescription className="text-[15px]">
                    {sent === "call" ? "Айгерим (пример) напишет в WhatsApp до 18:00 и предложит время. Звонок — только если вы согласитесь." : "«Учёба в Китае: HSK, CSCA и стипендии» — 6 страниц. Вопросы можно задать в ответ."}
                  </DrawerDescription>
                  <Card className="w-full py-3 text-left"><CardContent className="flex items-center gap-3"><MessageCircleIcon className="size-5 text-ok" /><span className="text-sm">WhatsApp: <b>+996 *** ** 12 34</b> из профиля</span></CardContent></Card>
                  <Button className="h-12 w-full" onClick={() => { setOpen(false); go("home") }}>Вернуться к урокам</Button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </DrawerContent>
      </Drawer>
    </>
  )
}

/* ---------------- Гость: запись через WhatsApp ---------------- */
function GuestTop() {
  return (
    <div className="sticky top-0 z-30 bg-card/90 backdrop-blur-md">
      <ExampleStrip />
      <header className="flex h-14 items-center justify-between border-b px-4">
        <img src={logo} alt="EVO Admissions" className="h-8 w-auto" />
        <Button variant="outline" className="h-9">Войти</Button>
      </header>
    </div>
  )
}

export function GuestScreen() {
  const { go } = useApp()
  const invalidPreset = new URLSearchParams(location.search).get("invalid") === "1"
  const [name, setName] = React.useState("Нурлан")
  const [phone, setPhone] = React.useState(invalidPreset ? "555 12" : "")
  const [goal, setGoal] = React.useState("china")
  const [agree, setAgree] = React.useState(true)
  const [tried, setTried] = React.useState(invalidPreset)
  const [pending, setPending] = React.useState(false)
  const digits = phone.replace(/\D/g, "")
  const phoneOk = digits.length === 9
  const fmtPhone = (v: string) => {
    const d = v.replace(/\D/g, "").slice(0, 9)
    return [d.slice(0, 3), d.slice(3, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean).join(" ")
  }
  const submit = (e?: React.FormEvent) => {
    e?.preventDefault(); setTried(true)
    if (!phoneOk || !name.trim() || !agree) { haptic([30, 40, 30]); return }
    haptic(12); setPending(true)
    setTimeout(() => { setPending(false); go("guest-ok") }, 800)
  }
  return (
    <div className="flex flex-1 flex-col">
      <GuestTop />
      <main className="flex flex-col gap-6 px-4 pt-4 pb-6">
        <section className="relative overflow-hidden rounded-[22px] text-white">
          <img src={IMG.teacher} alt="" className="absolute inset-0 size-full object-cover object-[20%_15%]" />
          <div className="absolute inset-0 bg-gradient-to-t from-graphite via-graphite/85 to-graphite/10" />
          <div className="relative flex flex-col gap-3 px-5 pt-36 pb-5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="gap-1.5 border-0 bg-brand text-white"><LiveDot />Бесплатно · онлайн</Badge>
              <Badge variant="outline" className="border-white/25 text-white/85">с нуля</Badge>
            </div>
            <h1 className="text-[30px] leading-[1.08] font-bold tracking-tight">Китайский по выходным <span className="hz text-white/80">你好!</span></h1>
            <p className="text-[15px] text-white/75">Живой урок с преподавателем каждую субботу. Без оплаты и без приложения — ссылка придёт в WhatsApp.</p>
            <div className="flex items-center gap-3"><AvatarStack names={["Айдана", "Тимур", "Алина", "Бекзат"]} /><span className="text-sm text-white/75">86 уже записались <Example className="ml-1" /></span></div>
          </div>
        </section>
        <Card className="gap-4 py-5">
          <CardHeader className="px-5">
            <CardTitle className="flex items-center gap-2 text-lg"><CalendarDaysIcon className="size-5 text-brand" />{NEXT_LIVE.when}, {NEXT_LIVE.time}</CardTitle>
            <CardDescription>Урок 4 · Время и даты <span className="hz">时间</span> · 60 мин · {NEXT_LIVE.tz}</CardDescription>
          </CardHeader>
          <CardContent className="px-5"><Countdown startSec={NEXT_LIVE.startsInSec} tone="light" compact /></CardContent>
        </Card>
        <form onSubmit={submit} id="guest-form">
          <Card className="py-5">
            <CardHeader className="px-5"><CardTitle className="text-xl">Записаться на эфир</CardTitle><CardDescription>30 секунд, без пароля</CardDescription></CardHeader>
            <CardContent className="px-5">
              <FieldGroup>
                <Field data-invalid={tried && !name.trim() ? true : undefined}>
                  <FieldLabel htmlFor="g-name">Имя</FieldLabel>
                  <Input id="g-name" value={name} onChange={(e) => setName(e.target.value)} className="h-12 text-base" autoComplete="given-name" />
                </Field>
                <Field data-invalid={tried && !phoneOk ? true : undefined}>
                  <FieldLabel htmlFor="g-phone">WhatsApp</FieldLabel>
                  <div className="flex h-12 items-center overflow-hidden rounded-lg border border-input bg-card focus-within:ring-[3px] focus-within:ring-ring/30 has-[[aria-invalid=true]]:border-destructive">
                    <span className="flex h-full items-center gap-1.5 border-r bg-muted/60 px-3 text-[15px] font-medium">🇰🇬 +996</span>
                    <input id="g-phone" inputMode="tel" value={phone} onChange={(e) => setPhone(fmtPhone(e.target.value))} placeholder="555 12 34 56" aria-invalid={tried && !phoneOk} className="h-full flex-1 bg-transparent px-3 text-base tnum outline-none placeholder:text-muted-foreground/60" />
                    {phoneOk && <CheckIcon className="mr-3 size-5 text-ok" />}
                  </div>
                  {tried && !phoneOk ? <FieldError>Не хватает цифр: нужно 9 после +996</FieldError> : <FieldDescription>Пришлём ссылку и напомним за час. Можно отписаться одним словом.</FieldDescription>}
                </Field>
                <FieldSet>
                  <FieldLegend variant="label">Зачем вам китайский?</FieldLegend>
                  <ToggleGroup type="single" value={goal} onValueChange={(v) => { if (v) { haptic(6); setGoal(v) } }} variant="outline" orientation="vertical" spacing={2} className="w-full">
                    {[["china", "Хочу учиться в Китае", "🎓"], ["hsk", "Сдать HSK", "📝"], ["self", "Для себя, интересно", "✨"]].map(([v, l, e]) => (
                      <ToggleGroupItem key={v} value={v} className="h-12 w-full justify-start gap-3 rounded-xl px-4 text-[15px] data-[state=on]:border-graphite data-[state=on]:bg-card data-[state=on]:ring-1 data-[state=on]:ring-graphite">
                        <span className="text-lg">{e}</span>{l}
                        <span className={cn("ml-auto grid size-5 place-items-center rounded-full border-2", goal === v ? "border-brand bg-brand text-white" : "border-input")}>{goal === v && <CheckIcon className="size-3" strokeWidth={4} />}</span>
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </FieldSet>
                <Field orientation="horizontal" data-invalid={tried && !agree ? true : undefined}>
                  <Checkbox id="g-ok" checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
                  <FieldLabel htmlFor="g-ok" className="text-sm leading-snug font-normal text-muted-foreground">Согласен на обработку данных и сообщения EVO Admissions в WhatsApp</FieldLabel>
                </Field>
              </FieldGroup>
            </CardContent>
          </Card>
        </form>
        <section className="flex flex-col gap-3">
          <h2 className="px-1 text-lg font-semibold">Что будет на уроке</h2>
          <div className="grid grid-cols-3 gap-2">
            {[[VideoIcon, "60 мин вживую"], [MessageCircleIcon, "вопросы в чате"], [PlayCircleIcon, "запись после"]].map(([I, t], k) => {
              const Ico = I as React.ElementType
              return <Card key={k} className="items-center gap-2 py-4 text-center"><Ico className="size-6 text-brand" /><span className="px-1 text-xs leading-tight font-medium">{t as string}</span></Card>
            })}
          </div>
        </section>
        <Accordion type="single" collapsible className="rounded-xl border bg-card px-4">
          <AccordionItem value="a"><AccordionTrigger>Правда бесплатно?</AccordionTrigger><AccordionContent className="text-muted-foreground">Да. Эфиры по выходным бесплатные — так мы знакомимся с теми, кто думает об учёбе в Китае.</AccordionContent></AccordionItem>
          <AccordionItem value="b"><AccordionTrigger>Нужен ли опыт?</AccordionTrigger><AccordionContent className="text-muted-foreground">Нет, начинаем с нуля: тоны, пиньинь, первые фразы.</AccordionContent></AccordionItem>
          <AccordionItem value="c" className="border-b-0"><AccordionTrigger>Будут звонить и продавать?</AccordionTrigger><AccordionContent className="text-muted-foreground">Нет. Пишем только про эфир. Консультация — только если сами попросите.</AccordionContent></AccordionItem>
        </Accordion>
      </main>
      <StickyBottom>
        <motion.div whileTap={{ scale: 0.98 }}>
          <Button type="submit" form="guest-form" className="h-12 w-full text-[16px]" disabled={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : <MessageCircleIcon data-icon="inline-start" />}{pending ? "Записываем…" : "Записаться бесплатно"}
          </Button>
        </motion.div>
      </StickyBottom>
    </div>
  )
}

export function GuestOkScreen() {
  const { go } = useApp()
  const [code, setCode] = React.useState("")
  const steps = [
    { i: CheckIcon, t: "Вы записаны", d: "Сейчас", done: true },
    { i: BellRingIcon, t: "Напоминание в WhatsApp", d: "Сб, 10:00 — за час" },
    { i: VideoIcon, t: "Живой урок", d: "Сб, 11:00 · по ссылке из WhatsApp" },
    { i: PlayCircleIcon, t: "Запись и мини-тест", d: "В кабинете, через час после эфира" },
    { i: GraduationCapIcon, t: "Консультация по Китаю", d: "Только если захотите" },
  ]
  return (
    <div className="flex flex-1 flex-col">
      <GuestTop />
      <main className="flex flex-col gap-5 px-4 pt-6 pb-8">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="relative">
            <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: [0.6, 1.4], opacity: [0.5, 0] }} transition={{ duration: 1.2, repeat: 1 }} className="absolute inset-0 rounded-full bg-ok" />
            <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 15 }} className="relative grid size-20 place-items-center rounded-full bg-ok text-white shadow-[0_16px_40px_-12px_var(--ok)]"><CheckIcon className="size-10" strokeWidth={3} /></motion.span>
          </div>
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">Вы записаны, Нурлан!</h1>
          <p className="text-muted-foreground">Суббота, 5 декабря · 11:00 (Бишкек)<br />Урок 4 · Время и даты <span className="hz">时间</span></p>
          <Button variant="outline" className="h-11"><CalendarPlusIcon data-icon="inline-start" />Добавить в календарь</Button>
        </div>
        <Card className="gap-3 bg-[#e7f6ec] py-4 ring-0">
          <CardContent className="flex flex-col gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0f5132]"><MessageCircleIcon className="size-3.5" />Так будет выглядеть сообщение в WhatsApp</span>
            <div className="relative max-w-[88%] rounded-2xl rounded-tl-sm bg-white px-3.5 py-2.5 text-[14px] leading-snug shadow-sm">
              <b>EVO Admissions</b><br />Нурлан, 你好! Вы записаны на бесплатный урок китайского в сб, 11:00. Ссылка придёт за час 🔔
              <span className="mt-1 block text-right text-[11px] text-muted-foreground">10:42 ✓✓</span>
            </div>
          </CardContent>
        </Card>
        <Card className="py-5">
          <CardHeader className="px-5"><CardTitle>Что дальше</CardTitle></CardHeader>
          <CardContent className="px-5">
            <ol className="flex flex-col">
              {steps.map((s, k) => (
                <li key={k} className="relative flex gap-3 pb-4 last:pb-0">
                  {k < steps.length - 1 && <span className="absolute top-8 bottom-0 left-[15px] w-0.5 bg-border" />}
                  <span className={cn("relative grid size-8 shrink-0 place-items-center rounded-full", s.done ? "bg-ok text-white" : "bg-muted text-muted-foreground")}><s.i className="size-4" /></span>
                  <span className="pt-0.5"><span className="block text-[15px] font-semibold">{s.t}</span><span className="text-sm text-muted-foreground">{s.d}</span></span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
        <section className="hero-wash relative overflow-hidden rounded-[20px] p-5 text-white">
          <span aria-hidden className="hz pointer-events-none absolute -right-2 -bottom-8 text-[140px] font-bold leading-none text-white/[0.05]">学</span>
          <div className="relative flex flex-col gap-3">
            <Badge variant="outline" className="w-fit border-white/20 text-white/80"><UserPlusIcon />Необязательно</Badge>
            <h2 className="text-xl leading-tight font-semibold">Сохраните прогресс и записи уроков</h2>
            <p className="text-sm text-hero-muted">Мы отправили код в WhatsApp. Введите — и откроется кабинет: записи, карточки слов, вузы Китая.</p>
            <div className="flex justify-center rounded-xl bg-white p-3">
              <InputOTP maxLength={4} value={code} onChange={(v) => { setCode(v); if (v.length === 4) { haptic(20); toast.success("Кабинет открыт"); setTimeout(() => go("home"), 500) } }}>
                <InputOTPGroup className="gap-2">
                  {[0, 1, 2, 3].map((k) => <InputOTPSlot key={k} index={k} className="size-12 rounded-lg border text-lg text-graphite" />)}
                </InputOTPGroup>
              </InputOTP>
            </div>
            <span className="text-center text-xs text-white/55">Код не пришёл? Отправить ещё раз через 0:42</span>
          </div>
        </section>
      </main>
    </div>
  )
}

/* ---------------- Воронка для команды ---------------- */
export function FunnelScreen() {
  const stages = [
    { t: "Увидели урок", d: "реклама, Instagram, сайт", n: 1200, icon: UsersIcon, ev: "визит страницы /chinese" },
    { t: "Записались", d: "имя + WhatsApp", n: 312, icon: UserPlusIcon, ev: "лид в CRM · источник «Китайский: эфир»" },
    { t: "Пришли на эфир", d: "вход в комнату / клик Zoom", n: 171, icon: VideoIcon, ev: "статус лида → «Был на уроке»" },
    { t: "Досмотрели и прошли тест", d: "запись + мини-тест", n: 96, icon: StarIcon, ev: "тёплый лид · задача куратору" },
    { t: "Попросили консультацию", d: "или гайд в WhatsApp", n: 38, icon: GraduationCapIcon, ev: "сделка в воронке продаж" },
  ]
  const max = stages[0].n
  return (
    <div className="flex flex-1 flex-col">
      <TopBar back="home" title="Воронка · для команды" />
      <main className="flex flex-col gap-5 px-4 pt-5 pb-8">
        <div className="px-1">
          <div className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">Как уроки греют лидов</div>
          <h1 className="mt-1 text-[26px] leading-tight font-bold tracking-tight">Гость → записался → пришёл → консультация</h1>
          <p className="mt-1 text-sm text-muted-foreground">Цифры — пример за месяц, чтобы показать логику.</p>
        </div>
        <Card className="py-4">
          <CardContent className="flex flex-col gap-4">
            {stages.map((s, k) => (
              <div key={k} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2.5">
                  <span className={cn("grid size-8 place-items-center rounded-lg", k === stages.length - 1 ? "bg-brand text-white" : "bg-muted")}><s.icon className="size-4" /></span>
                  <span className="flex-1 text-[15px] font-semibold">{s.t}</span>
                  <span className="font-bold tnum">{s.n}</span>
                  {k > 0 && <Badge variant="secondary" className="tnum">{Math.round((s.n / stages[k - 1].n) * 100)}%</Badge>}
                </div>
                <div className="ml-[42px] h-2 overflow-hidden rounded-full bg-muted">
                  <motion.div className={cn("h-full rounded-full", k === stages.length - 1 ? "bg-brand" : "bg-graphite")} initial={{ width: 0 }} animate={{ width: `${(s.n / max) * 100}%` }} transition={{ duration: 0.8, delay: k * 0.08, ease: [0.22, 1, 0.36, 1] }} />
                </div>
                <div className="ml-[42px] flex items-center gap-1.5 text-xs text-muted-foreground"><ChevronRightIcon className="size-3" />{s.ev}</div>
              </div>
            ))}
          </CardContent>
        </Card>
        <Card className="py-5">
          <CardHeader><CardTitle>Что видит куратор в CRM</CardTitle><CardDescription>Карточка лида, пример</CardDescription></CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="flex items-center justify-between"><span className="font-semibold">Нурлан К.</span><Badge className="bg-[#fb923c] text-white">Тёплый</Badge></div>
            <Separator />
            {[["Источник", "Китайский: эфир"], ["Цель", "Учёба в Китае · бакалавриат"], ["Эфиры", "3 из 3 · последний 28 ноя"], ["Тест", "Урок 3 · 2/3"], ["Следующий шаг", "Написать в WhatsApp до 18:00"]].map(([a, b]) => (
              <div key={a} className="flex justify-between gap-4 text-sm"><span className="text-muted-foreground">{a}</span><span className="text-right font-medium">{b}</span></div>
            ))}
          </CardContent>
        </Card>
        <div className="flex items-center gap-2 rounded-xl bg-brand-soft px-3 py-2.5 text-sm text-[#8a0f1c]"><ClockIcon className="size-4 shrink-0" />Закрывает проблему «канал лида не известен» — источник ставится автоматически.</div>
      </main>
    </div>
  )
}
