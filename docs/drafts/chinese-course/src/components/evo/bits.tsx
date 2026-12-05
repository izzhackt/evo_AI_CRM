import * as React from "react"
import { motion } from "motion/react"
import { cn } from "@/lib/utils"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"

export function LiveDot({ className }: { className?: string }) {
  return (
    <span className={cn("relative inline-flex size-2", className)}>
      <span className="live-ping absolute inset-0 rounded-full bg-current" />
      <span className="relative inline-flex size-2 rounded-full bg-current" />
    </span>
  )
}

const PALETTE = ["bg-[#f6c6cb] text-[#8a0f1c]", "bg-[#dfe3ea] text-[#3b4252]", "bg-[#e5e0f3] text-[#403070]", "bg-[#d8efe3] text-[#0f4f30]", "bg-[#fde7c7] text-[#7a4300]"]
export function AvatarStack({ names, more, ring = "ring-graphite" }: { names: string[]; more?: number; ring?: string }) {
  return (
    <div className="flex items-center">
      {names.map((n, i) => (
        <Avatar key={n} className={cn("-ml-2 size-7 ring-2 first:ml-0", ring)}>
          <AvatarFallback className={cn("text-[11px] font-bold", PALETTE[i % PALETTE.length])}>{n[0]}</AvatarFallback>
        </Avatar>
      ))}
      {more ? <span className="ml-2 text-xs font-medium opacity-80">+{more}</span> : null}
    </div>
  )
}

const COVERS = [
  "from-[#d70217] to-[#7d0b17]",
  "from-[#2a2b31] to-[#17181c]",
  "from-[#c2410c] to-[#e08a1e]",
  "from-[#0f5c4a] to-[#177245]",
  "from-[#33407a] to-[#1e2754]",
  "from-[#8a0f1c] to-[#d70217]",
]
export function HanziCover({ hanzi, n, className, size = "md" }: { hanzi: string; n: number; className?: string; size?: "sm" | "md" | "lg" }) {
  return (
    <div className={cn("relative grid place-items-center overflow-hidden bg-gradient-to-br text-white", COVERS[(n - 1) % COVERS.length], className)}>
      <span className="pointer-events-none absolute -right-3 -bottom-6 hz text-[96px] font-bold leading-none text-white/10">{hanzi[0]}</span>
      <span className={cn("hz relative font-bold tracking-wider drop-shadow-sm", size === "sm" ? "text-2xl" : size === "lg" ? "text-6xl" : "text-4xl")}>{hanzi}</span>
    </div>
  )
}

export function Ring({ value, size = 56, stroke = 6, children, color = "var(--ok)", track = "var(--muted)" }: { value: number; size?: number; stroke?: number; children?: React.ReactNode; color?: string; track?: string }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - value) }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  )
}

export function Example({ className }: { className?: string }) {
  return <span className={cn("rounded px-1 text-[10px] font-semibold uppercase tracking-wide opacity-70 ring-1 ring-current", className)}>пример</span>
}
