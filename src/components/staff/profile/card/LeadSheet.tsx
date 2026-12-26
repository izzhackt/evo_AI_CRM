"use client";

import { type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/** Редкое («Портал», «Оплата») — в боковой панели: на карточке только кнопка (или пункт меню «⋯», тогда `open`). */
export function LeadSheet({ trigger, title, testId, open, onOpenChange, onCloseAutoFocus, children }: Readonly<{
  trigger?: string;
  title: string;
  testId: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
}>) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {trigger ? (
        <SheetTrigger asChild>
          <Button type="button" variant="outline" data-testid={testId}>{trigger}</Button>
        </SheetTrigger>
      ) : null}
      <SheetContent data-testid={`${testId}-panel`} onCloseAutoFocus={onCloseAutoFocus}>
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="sr-only">{title}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}
