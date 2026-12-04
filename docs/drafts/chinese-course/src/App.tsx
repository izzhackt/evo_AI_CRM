import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { MonitorIcon, SmartphoneIcon } from "lucide-react"
import { AppCtx, SCREENS, type ScreenId } from "@/lib/app"
import { PortalContainerContext } from "@/lib/portal"
import { cn } from "@/lib/utils"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { HomeLoading, HomeScreen } from "@/screens/home"
import { MenuScreen } from "@/screens/menu"
import { LiveScreen, LiveZoomScreen } from "@/screens/live"
import { CardsScreen, RecScreen } from "@/screens/rec"
import { QuizResult, QuizScreen } from "@/screens/quiz"
import { AfterScreen, FunnelScreen, GuestOkScreen, GuestScreen } from "@/screens/funnel"
import { DesktopHome } from "@/screens/desktop"

const q = new URLSearchParams(location.search)
const SHOT = q.get("shot") === "1"
const TALL = SHOT && q.get("tall") === "1"

function Screen({ id }: { id: ScreenId }) {
  switch (id) {
    case "menu": return <MenuScreen />
    case "home": return <HomeScreen />
    case "home-loading": return <HomeLoading />
    case "live": return <LiveScreen />
    case "live-zoom": return <LiveZoomScreen />
    case "rec": return <RecScreen initialTab={q.get("tab") ?? "notes"} />
    case "cards": return <CardsScreen />
    case "quiz": return <QuizScreen />
    case "quiz-result": return <QuizResult />
    case "after": return <AfterScreen />
    case "guest": return <GuestScreen />
    case "guest-ok": return <GuestOkScreen />
    case "funnel": return <FunnelScreen />
  }
}

export default function App() {
  const initial = (q.get("s") as ScreenId) || "home"
  const [screen, setScreen] = React.useState<ScreenId>(SCREENS.some((s) => s.id === initial) ? initial : "home")
  const [registered, setRegistered] = React.useState(q.get("reg") === "1")
  const [view, setView] = React.useState<"phone" | "desktop">(q.get("view") === "desktop" ? "desktop" : "phone")
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const go = React.useCallback((s: ScreenId) => {
    setScreen(s)
    scrollRef.current?.scrollTo({ top: 0 })
    if (SHOT) window.scrollTo({ top: 0 })
  }, [])
  const ctx = { screen, go, registered, setRegistered, tall: TALL, shot: SHOT }

  if (view === "desktop") {
    return (
      <AppCtx.Provider value={ctx}>
        <TooltipProvider>
          <div ref={setContainer} className="relative">
            <PortalContainerContext.Provider value={container}>
              <DesktopHome />
              {!SHOT && <ViewSwitch view={view} setView={setView} floating />}
              <Toaster position="top-center" />
            </PortalContainerContext.Provider>
          </div>
        </TooltipProvider>
      </AppCtx.Provider>
    )
  }

  const phone = (
    <div
      ref={setContainer}
      className={cn(
        "relative isolate overflow-hidden bg-background [transform:translateZ(0)]",
        SHOT ? (TALL ? "w-[390px]" : "h-[844px] w-[390px]") : "h-[844px] w-[390px] rounded-[48px] shadow-[0_0_0_10px_#17181c,0_0_0_11px_#3a3b42,0_40px_80px_-20px_rgb(0_0_0/0.45)]",
      )}
    >
      <PortalContainerContext.Provider value={container}>
        <div ref={scrollRef} className={cn("no-scrollbar relative", TALL ? "" : "h-full overflow-y-auto overscroll-contain")}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={screen} className="flex min-h-full flex-col" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}>
              <Screen id={screen} />
            </motion.div>
          </AnimatePresence>
        </div>
        <Toaster position="top-center" offset={64} />
      </PortalContainerContext.Provider>
    </div>
  )

  return (
    <AppCtx.Provider value={ctx}>
      <TooltipProvider>
        {SHOT ? phone : (
          <div className="flex min-h-svh items-start justify-center gap-12 bg-[radial-gradient(80%_60%_at_70%_0%,#fde7ea,transparent_60%),#eceef2] px-6 py-8">
            <aside className="sticky top-8 hidden w-[300px] shrink-0 flex-col gap-4 lg:flex">
              <div>
                <Badge className="mb-2 bg-brand">Макет v2</Badge>
                <h1 className="text-2xl leading-tight font-bold tracking-tight">Китайский в «Учёбе»</h1>
                <p className="mt-1 text-sm text-muted-foreground">Кликабельный прототип для student-портала EVO. Данные — пример.</p>
              </div>
              <ViewSwitch view={view} setView={setView} />
              <nav className="flex flex-col gap-0.5 rounded-2xl border bg-card p-2 shadow-sm">
                {Array.from(new Set(SCREENS.map((s) => s.group))).map((g, gi) => (
                  <React.Fragment key={g}>
                    {gi > 0 && <Separator className="my-1.5" />}
                    <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">{g}</div>
                    {SCREENS.filter((s) => s.group === g).map((s) => (
                      <button key={s.id} onClick={() => go(s.id)} className={cn("relative rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted", screen === s.id && "font-semibold text-white hover:bg-transparent")}>
                        {screen === s.id && <motion.span layoutId="nav-pill" className="absolute inset-0 -z-0 rounded-lg bg-graphite" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                        <span className="relative">{s.label}</span>
                      </button>
                    ))}
                  </React.Fragment>
                ))}
              </nav>
              <label className="flex items-center gap-2 px-1 text-sm text-muted-foreground"><input type="checkbox" checked={registered} onChange={(e) => setRegistered(e.target.checked)} className="accent-[#d70217]" />Студент уже записан на эфир</label>
            </aside>
            {phone}
          </div>
        )}
      </TooltipProvider>
    </AppCtx.Provider>
  )
}

function ViewSwitch({ view, setView, floating }: { view: string; setView: (v: "phone" | "desktop") => void; floating?: boolean }) {
  return (
    <ToggleGroup type="single" value={view} onValueChange={(v) => v && setView(v as "phone" | "desktop")} variant="outline" className={cn("w-full bg-card", floating && "fixed right-4 bottom-4 z-50 w-auto shadow-lg")}>
      <ToggleGroupItem value="phone" className="flex-1 gap-1.5 px-3"><SmartphoneIcon />Телефон</ToggleGroupItem>
      <ToggleGroupItem value="desktop" className="flex-1 gap-1.5 px-3"><MonitorIcon />Компьютер</ToggleGroupItem>
    </ToggleGroup>
  )
}
