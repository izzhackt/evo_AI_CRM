"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/**
 * Панель с прежней формой проверки: источники, предложения, пустое значение, файлы и выгрузка. Щелчок мимо её не
 * закрывает, Esc - только пока ничего не набрано: несохранённые правки формы живут лишь в открытой панели.
 */
export function AnketaReviewSheet({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  const [open, setOpen] = useState(false);
  const typed = useRef(false);
  return (
    <Sheet open={open} onOpenChange={(next) => { typed.current = false; setOpen(next); }}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="v3-anketa-review-open">{label}</Button>
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:sm:max-w-2xl" data-testid="v3-anketa-review-sheet"
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => { if (typed.current) event.preventDefault(); }}>
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription className="sr-only">Проверка полей анкеты по источникам и файлы анкеты.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5" tabIndex={0} role="region" aria-label={label}
          onInput={() => { typed.current = true; }}>
          {children}
        </div>
      </SheetContent>
    </Sheet>
  );
}
