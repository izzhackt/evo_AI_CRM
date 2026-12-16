"use client";

import dynamic from "next/dynamic";

import { onScreenLoadFailed } from "@/components/kit/LoadFailed";
import { NextScreenLoading } from "@/components/staff/admin-next/NextScreenLoading";

/** Вход вкладки «Отчёт поступления»: таблицы не идут в первую загрузку других вкладок «Отчётов» (см. `FinanceNextLazy`). */
export const DepartmentsNextLazy = dynamic(() => import("./DepartmentsNext").then((module) => module.DepartmentsNext).catch(onScreenLoadFailed), {
  loading: () => <NextScreenLoading label="Загружаем отчёт…" />,
});
