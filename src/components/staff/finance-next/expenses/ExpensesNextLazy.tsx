"use client";

import dynamic from "next/dynamic";

import { onScreenLoadFailed } from "@/components/kit/LoadFailed";
import { NextScreenLoading } from "@/components/staff/admin-next/NextScreenLoading";

/** Вход «Расходов»: таблица и окна не идут в первую загрузку других вкладок (см. `FinanceNextLazy`). */
export const ExpensesNextLazy = dynamic(() => import("./ExpensesNext").then((module) => module.ExpensesNext).catch(onScreenLoadFailed), {
  loading: () => <NextScreenLoading label="Загружаем расходы…" />,
});
