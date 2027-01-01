"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ExpenseCategory } from "@/lib/finance-expenses-contract";
import { addExpenseCategoryAction, archiveExpenseCategoryAction, type ExpenseAnswer } from "@/lib/v3/finance-expenses-actions";

import { EXPENSE_MESSAGES } from "./expense-messages";

/** Категории (только администратор): добавить и отправить в архив; записанные расходы категорию не теряют. */
export function ExpenseCategoriesDialog({ categories }: Readonly<{ categories: readonly ExpenseCategory[] }>) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const run = (action: () => Promise<ExpenseAnswer>, done?: () => void) => {
    setError("");
    start(async () => {
      const answer = await action().catch(() => ({ status: "unavailable" as const }));
      if (answer.status === "saved") done?.(); else setError(EXPENSE_MESSAGES[answer.status]);
    });
  };
  return (
    <Dialog>
      <DialogTrigger asChild><Button type="button" variant="ghost">Категории</Button></DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Категории расходов</DialogTitle></DialogHeader>
        <ul className="grid gap-1">
          {categories.map((category) => <li key={category.id} className="flex min-h-10 items-center justify-between gap-3">
            <span className={`min-w-0 truncate t-body-compact ${category.archived ? "text-fg-3" : ""}`}>{category.label}{category.archived ? " (в архиве)" : ""}</span>
            {category.code === "marketing" ? null : <Button type="button" variant="ghost" disabled={pending}
              onClick={() => run(() => archiveExpenseCategoryAction(category.id, !category.archived))}>{category.archived ? "Вернуть" : "В архив"}</Button>}
          </li>)}
        </ul>
        <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); run(() => addExpenseCategoryAction(name), () => setName("")); }}>
          <Input aria-label="Новая категория" placeholder="Новая категория" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" variant="outline" disabled={pending || !name.trim()}>Добавить</Button>
        </form>
        {error ? <p role="alert" className="t-body-compact text-danger">{error}</p> : null}
      </DialogContent>
    </Dialog>
  );
}
