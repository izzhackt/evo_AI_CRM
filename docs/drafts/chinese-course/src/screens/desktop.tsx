import { HomeIcon, FileTextIcon, CreditCardIcon, MessageSquareIcon, LandmarkIcon, BriefcaseIcon, LanguagesIcon, ClipboardListIcon, ListChecksIcon, BellIcon, FlameIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import logoDark from "@/assets/evo-logo-dark.png"
import { Badge } from "@/components/ui/badge"
import { ChinaHelp, ContinueCard, LiveHero, PathSection, ProgressCard, Schedule } from "./home"
import { ExampleStrip, Reveal } from "@/components/evo/shell"

function Rail() {
  const I = ({ icon: Icon, l, on, n }: { icon: React.ElementType; l: string; on?: boolean; n?: boolean }) => (
    <div className={cn("relative flex h-10 items-center gap-3 rounded-lg px-3 text-[14px] font-medium text-sidebar-foreground/80", on && "bg-sidebar-accent text-white")}>
      {on && <span className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r bg-brand" />}
      <Icon className="size-[18px]" />{l}{n && <Badge className="ml-auto bg-brand text-white">Новое</Badge>}
    </div>
  )
  const Hz = () => <span className="hz grid size-[18px] place-items-center text-[14px] font-bold">中</span>
  return (
    <aside className="flex min-h-svh w-[232px] shrink-0 flex-col gap-0.5 self-stretch bg-sidebar p-3">
      <img src={logoDark} alt="EVO" className="mb-4 ml-1 h-9 w-fit" />
      <I icon={HomeIcon} l="Главная" /><I icon={FileTextIcon} l="Документы" /><I icon={CreditCardIcon} l="Оплата" /><I icon={MessageSquareIcon} l="Входящие" />
      <div className="mt-4 mb-1 px-3 text-xs text-white/45">Выбор</div>
      <I icon={LandmarkIcon} l="Университеты" /><I icon={BriefcaseIcon} l="Профессии" />
      <div className="mt-4 mb-1 px-3 text-xs text-white/45">Учёба</div>
      <I icon={LanguagesIcon} l="Английский" /><I icon={Hz} l="Китайский" on n /><I icon={ClipboardListIcon} l="CSCA" /><I icon={ListChecksIcon} l="Тесты" />
    </aside>
  )
}

export function DesktopHome() {
  return (
    <div className="flex min-h-svh bg-background">
      <Rail />
      <div className="min-w-0 flex-1">
        <ExampleStrip />
        <header className="flex h-14 items-center justify-end gap-3 border-b bg-card px-6"><BellIcon className="size-5 text-muted-foreground" /><span className="text-sm font-medium">Айдана С. (пример)</span></header>
        <main className="mx-auto flex max-w-[1100px] flex-col gap-6 px-8 py-7">
          <div className="flex items-end justify-between">
            <div>
              <div className="text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">Учёба</div>
              <h1 className="mt-1 flex items-baseline gap-3 text-[40px] leading-none font-bold tracking-tight">Китайский <span className="hz text-2xl font-medium text-muted-foreground">中文</span></h1>
              <p className="mt-2 text-muted-foreground">Бесплатные живые уроки по выходным и записи — когда удобно.</p>
            </div>
            <Badge variant="outline" className="gap-1 bg-card px-3 py-1 text-sm"><FlameIcon className="fill-[#fb923c] text-[#c2410c]" />3 выходных подряд</Badge>
          </div>
          <div className="grid grid-cols-[1.25fr_1fr] gap-6">
            <Reveal className="flex flex-col gap-6"><LiveHero /><PathSection /></Reveal>
            <Reveal i={1} className="flex flex-col gap-6"><ContinueCard /><ProgressCard /><ChinaHelp /></Reveal>
          </div>
          <Schedule />
        </main>
      </div>
    </div>
  )
}
