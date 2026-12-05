import * as React from "react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { cn } from "@/lib/utils"

/**
 * Обратный отсчёт. Анимация цифр («скатывание с размытием») адаптирована из
 * 21st.dev «Animated Countdown» (nexus-ui) на motion/react.
 */
function Digit({ value }: { value: string }) {
  const reduce = useReducedMotion() === true
  return (
    <span className="relative inline-grid min-w-[2ch] place-items-center overflow-hidden tnum">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value}
          initial={reduce ? false : { y: 14, opacity: 0, filter: "blur(4px)" }}
          animate={{ y: 0, opacity: 1, filter: "blur(0px)" }}
          exit={reduce ? { opacity: 0 } : { y: -14, opacity: 0, filter: "blur(4px)" }}
          transition={{ duration: 0.28, ease: "easeOut" }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

export function useCountdown(startSec: number) {
  const [t0] = React.useState(() => Date.now())
  const [now, setNow] = React.useState(t0)
  React.useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const left = Math.max(0, startSec - Math.floor((now - t0) / 1000))
  return {
    d: Math.floor(left / 86400),
    h: Math.floor((left % 86400) / 3600),
    m: Math.floor((left % 3600) / 60),
    s: left % 60,
  }
}

export function Countdown({ startSec, tone = "dark", compact }: { startSec: number; tone?: "dark" | "light"; compact?: boolean }) {
  const t = useCountdown(startSec)
  const units = [
    { v: String(t.d), l: "дн" },
    { v: String(t.h).padStart(2, "0"), l: "ч" },
    { v: String(t.m).padStart(2, "0"), l: "мин" },
    { v: String(t.s).padStart(2, "0"), l: "сек" },
  ]
  return (
    <div role="timer" aria-label={`До начала ${t.d} д ${t.h} ч ${t.m} мин`} className="grid grid-cols-4 gap-2">
      {units.map((u) => (
        <div
          key={u.l}
          className={cn(
            "flex flex-col items-center rounded-xl border",
            compact ? "py-1.5" : "py-2.5",
            tone === "dark" ? "border-white/10 bg-white/[0.06] text-white" : "border-border bg-muted/60",
          )}
        >
          <span className={cn("font-semibold leading-none tracking-tight", compact ? "text-xl" : "text-[28px]")}><Digit value={u.v} /></span>
          <span className={cn("mt-1 text-[11px] font-medium uppercase tracking-[0.08em]", tone === "dark" ? "text-white/55" : "text-muted-foreground")}>{u.l}</span>
        </div>
      ))}
    </div>
  )
}
