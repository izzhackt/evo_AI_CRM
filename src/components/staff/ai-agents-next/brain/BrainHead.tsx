"use client";

import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

import type { BrainCrumb } from "./brain-rows";

/** Где правят то, что лежит в папке: сами файлы добавляют здесь же, остальное — в своём разделе. */
const EDIT: Readonly<Record<string, readonly [string, string]>> = {
  knowledge: ["Изменить в «Базе знаний»", "/knowledge"],
  facts: ["Изменить факты", "/knowledge?section=facts"],
  catalog: ["Открыть каталог", "/universities"],
};

/** Строка открытой папки: назад, имя и что с ней можно сделать. */
export function BrainHead({ title, crumbs, section, hrefOf, search, upload }: Readonly<{
  title: string;
  crumbs: readonly BrainCrumb[];
  section: string;
  hrefOf: (folder: string) => string;
  search: ReactNode;
  /** «Добавить файл» — только в «Файлах». */
  upload: ReactNode;
}>) {
  const back = crumbs.at(-2);
  const edit = EDIT[section];
  return (
    <div className="mt-5 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-3">
        {back?.folder ? <Button variant="outline" asChild><Link href={hrefOf(back.folder)} scroll={false}><ArrowLeftIcon aria-hidden="true" />{back.label}</Link></Button> : null}
        <h3 className="min-w-0 truncate t-section text-fg">{title}</h3>
      </div>
      <div className="ml-auto flex items-center gap-2">
        {search}
        {section === "files" ? upload : edit ? <Button variant="outline" asChild><Link href={edit[1]}>{edit[0]}</Link></Button> : null}
      </div>
    </div>
  );
}
