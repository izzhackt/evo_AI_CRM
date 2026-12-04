import * as React from "react"
import { motion } from "motion/react"
import { BellIcon, HomeIcon, FileTextIcon, MessageSquareIcon, MenuIcon, ChevronLeftIcon, SunIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { useApp, type ScreenId } from "@/lib/app"
import logo from "@/assets/evo-logo.png"
import { Button } from "@/components/ui/button"

export function ExampleStrip() {
  return (
    <div className="bg-[#fff7d6] px-3 py-1 text-center text-[11px] font-semibold tracking-wide text-[#6b5000]">
      Макет · имена, даты и цифры — пример
    </div>
  )
}

export function TopBar({ back, title, onMenu, dark }: { back?: ScreenId; title?: string; onMenu?: () => void; dark?: boolean }) {
  const { go } = useApp()
  return (
    <div className={cn("sticky top-0 z-30", dark ? "bg-graphite text-white" : "bg-card/90 backdrop-blur-md")}>
      <ExampleStrip />
      <header className={cn("flex h-14 items-center justify-between gap-2 border-b px-2", dark ? "border-white/10" : "border-border")}>
        <div className="flex min-w-0 items-center gap-1">
          {back ? (
            <Button variant="ghost" size="icon" aria-label="Назад" onClick={() => go(back)} className={cn("size-10", dark && "text-white hover:bg-white/10 hover:text-white")}>
              <ChevronLeftIcon />
            </Button>
          ) : (
            <Button variant="ghost" size="icon" aria-label="Меню" className="size-10" onClick={onMenu ?? (() => go("menu"))}>
              <MenuIcon />
            </Button>
          )}
          {title ? (
            <span className="truncate text-[15px] font-semibold">{title}</span>
          ) : (
            <img src={logo} alt="EVO Admissions" className="h-8 w-auto" />
          )}
        </div>
        {!dark && (
          <div className="flex items-center">
            <Button variant="ghost" size="icon" aria-label="Уведомления" className="relative size-10 text-muted-foreground">
              <BellIcon />
              <span className="absolute top-2 right-2 size-2 rounded-full bg-brand ring-2 ring-card" />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Тема" className="size-10 text-muted-foreground"><SunIcon /></Button>
          </div>
        )}
      </header>
    </div>
  )
}

const TABS = [
  { id: "home", label: "Главная", icon: HomeIcon },
  { id: "docs", label: "Документы", icon: FileTextIcon },
  { id: "inbox", label: "Входящие", icon: MessageSquareIcon },
] as const

export function BottomNav({ active = "home" }: { active?: string }) {
  const { tall } = useApp()
  return (
    <nav
      aria-label="Разделы"
      className={cn(
        "z-30 mx-3 mb-3 grid h-16 grid-cols-3 rounded-[22px] border bg-card/95 shadow-[0_2px_6px_rgb(16_24_40/0.05),0_18px_40px_-12px_rgb(16_24_40/0.22)] backdrop-blur-md",
        tall ? "relative" : "sticky bottom-3",
      )}
    >
      {TABS.map((t) => {
        const on = t.id === active
        return (
          <button key={t.id} className={cn("relative isolate flex flex-col items-center justify-center gap-0.5 text-xs", on ? "font-semibold text-brand" : "text-muted-foreground")}>
            {on && <motion.span layoutId="tab-ind" className="absolute inset-x-4 inset-y-1.5 -z-10 rounded-2xl bg-brand-soft" />}
            <t.icon className="size-[22px]" strokeWidth={on ? 2.2 : 1.8} />
            {t.label}
          </button>
        )
      })}
    </nav>
  )
}

/** Липкая нижняя зона (CTA). В «высоком» скриншоте — просто в конце страницы. */
export function StickyBottom({ children, className }: { children: React.ReactNode; className?: string }) {
  const { tall } = useApp()
  return (
    <div className={cn("z-20 border-t bg-card/95 px-4 pt-3 pb-4 backdrop-blur-md", tall ? "relative" : "sticky bottom-0", className)}>
      {children}
    </div>
  )
}

export function Section({ title, action, children, className }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("flex flex-col gap-3", className)}>
      {(title || action) && (
        <div className="flex items-end justify-between gap-3 px-1">
          {title && <h2 className="text-[20px] font-semibold tracking-tight">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Reveal({ children, i = 0, className }: { children: React.ReactNode; i?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1], delay: Math.min(i * 0.05, 0.3) }}
    >
      {children}
    </motion.div>
  )
}
