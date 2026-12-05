import { motion } from "motion/react"
import {
  HomeIcon, FileTextIcon, CreditCardIcon, MessageSquareIcon, LandmarkIcon, BriefcaseIcon, LanguagesIcon,
  ClipboardListIcon, ListChecksIcon, XIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, haptic } from "@/lib/app"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Badge } from "@/components/ui/badge"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import logoDark from "@/assets/evo-logo-dark.png"
import { HomeScreen } from "./home"

function HanziIcon() {
  return <span className="hz grid size-5 place-items-center text-[15px] leading-none font-bold">中</span>
}

export function MenuScreen() {
  const { go } = useApp()
  const Item = ({ icon: Icon, label, on, isNew, onClick }: { icon: React.ElementType; label: string; on?: boolean; isNew?: boolean; onClick?: () => void }) => (
    <button
      onClick={onClick}
      className={cn("relative flex h-11 w-full items-center gap-3 rounded-lg px-3 text-[15px] font-medium text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent", on && "bg-sidebar-accent text-white")}
    >
      {on && <motion.span layoutId="rail-ind" className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-r bg-brand" />}
      <Icon className="size-5" />
      <span>{label}</span>
      {isNew && <Badge className="ml-auto bg-brand text-white">Новое</Badge>}
    </button>
  )
  return (
    <>
      <HomeScreen />
      <div aria-hidden onClick={() => go("home")} className="absolute inset-0 z-40 bg-black/40 backdrop-blur-[2px]" />
      <Sheet open modal={false} onOpenChange={(o) => !o && go("home")}>
        <SheetContent side="left" showCloseButton={false} onOpenAutoFocus={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()} className="w-[300px] gap-0 border-0 bg-sidebar p-3 text-sidebar-foreground">
          <SheetTitle className="sr-only">Разделы кабинета</SheetTitle>
          <SheetDescription className="sr-only">Навигация портала</SheetDescription>
          <div className="mb-3 flex items-center justify-between px-1 pt-1">
            <img src={logoDark} alt="EVO Admissions" className="h-9 w-auto" />
            <button aria-label="Закрыть" onClick={() => go("home")} className="grid size-10 place-items-center rounded-lg text-white/70 hover:bg-white/10"><XIcon className="size-5" /></button>
          </div>
          <nav className="flex flex-1 flex-col gap-0.5">
            <Item icon={HomeIcon} label="Главная" />
            <Item icon={FileTextIcon} label="Документы" />
            <Item icon={CreditCardIcon} label="Оплата" />
            <Item icon={MessageSquareIcon} label="Входящие" />
            <div className="mt-4 mb-1 px-3 text-xs font-medium text-white/45">Выбор</div>
            <Item icon={LandmarkIcon} label="Университеты" />
            <Item icon={BriefcaseIcon} label="Профессии" />
            <div className="mt-4 mb-1 px-3 text-xs font-medium text-white/45">Учёба</div>
            <Item icon={LanguagesIcon} label="Английский" />
            <Item icon={HanziIcon} label="Китайский" on isNew onClick={() => { haptic(); go("home") }} />
            <Item icon={ClipboardListIcon} label="CSCA" />
            <Item icon={ListChecksIcon} label="Тесты" />
          </nav>
          <div className="mt-auto rounded-xl bg-white/[0.06] p-3">
            <div className="flex items-center gap-3">
              <Avatar className="size-9"><AvatarFallback className="bg-white/10 text-xs font-bold text-white">АС</AvatarFallback></Avatar>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-white">Айдана С. <span className="text-white/50">(пример)</span></div>
                <div className="text-xs text-white/50">Китай · Студент</div>
              </div>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
