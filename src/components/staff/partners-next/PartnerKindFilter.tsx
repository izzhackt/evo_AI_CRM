"use client";

import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { B2B_KIND_GROUP_LABELS, B2B_KINDS, b2bHref, type B2bBoardPartner, type B2bKind, type B2bView } from "@/lib/v3/b2b";

/**
 * Фильтр списка по виду организации, со счётчиками. Выбор живёт в адресе; открытый партнёр и начатый под перепиской текст
 * остаются. Виды, в которых никого нет, не предлагаются.
 */
export function PartnerKindFilter({ partners, selectedId, kind, view }: Readonly<{
  partners: readonly B2bBoardPartner[]; selectedId: string | null; kind: B2bKind | null; view?: B2bView;
}>) {
  const counts = new Map<B2bKind, number>();
  for (const partner of partners) counts.set(partner.kind, (counts.get(partner.kind) ?? 0) + 1);
  if (counts.size < 2 && !kind) return null;
  const choices = [
    { value: null, label: "Все категории", count: partners.length },
    ...B2B_KINDS.filter((value) => counts.has(value) || value === kind)
      .map((value) => ({ value, label: B2B_KIND_GROUP_LABELS[value], count: counts.get(value) ?? 0 })),
  ];
  const chosen = choices.find((choice) => choice.value === kind) ?? choices[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="w-full justify-start">
          <span className="sr-only">Категория: </span>
          <span className="min-w-0 truncate">{chosen.label}</span>
          <span className="tabular-nums text-fg-3">{chosen.count}</span>
          <ChevronDownIcon aria-hidden="true" className="ml-auto" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
        {choices.map((choice) => (
          <DropdownMenuItem key={choice.value ?? "all"} asChild className="aria-[current=true]:bg-accent-weak aria-[current=true]:font-semibold">
            <Link href={b2bHref({ ...view, partner: selectedId, kind: choice.value })} prefetch={false} scroll={false} data-keeps-input=""
              aria-current={choice.value === kind ? "true" : undefined}>
              <span className="min-w-0 flex-1 truncate">{choice.label}</span>
              <span className="tabular-nums text-fg-3">{choice.count}</span>
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
