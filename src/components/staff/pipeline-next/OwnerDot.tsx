"use client";

import { createContext, useContext, type ReactNode } from "react";

import { ownerTone } from "@/components/staff/pipeline-next/owner-tone";

const OwnerToneContext = createContext<ReadonlyMap<string, number>>(new Map());

/** Порядок цветов ответственных на доске: один на всю доску, чтобы карточка и строка списка показывали одного человека одним цветом. */
export function OwnerToneProvider({ order, children }: Readonly<{ order: ReadonlyMap<string, number>; children: ReactNode }>) {
  return <OwnerToneContext.Provider value={order}>{children}</OwnerToneContext.Provider>;
}

/** Точка цвета ответственного. Только украшение рядом с именем: имя читается и без неё. */
export function OwnerDot({ membershipId }: Readonly<{ membershipId: string | null }>) {
  const tone = ownerTone(membershipId, useContext(OwnerToneContext));
  if (!tone) return null;
  return (
    <span aria-hidden="true" data-testid="v3-pipeline-owner-dot" data-owner-tone={tone}
      className="me-1.5 inline-block size-2 shrink-0 rounded-full align-middle" style={{ backgroundColor: `var(--owner-${tone})` }} />
  );
}
