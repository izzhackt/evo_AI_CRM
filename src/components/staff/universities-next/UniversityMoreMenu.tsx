"use client";

import Link from "next/link";
import { Building2Icon, CoinsIcon, EllipsisIcon, GlobeIcon, MapIcon, SettingsIcon, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import type { UniversityLink } from "./university-list-types";

const ICONS: Readonly<Record<UniversityLink["key"], LucideIcon>> = { countries: GlobeIcon, map: MapIcon, cities: Building2Icon, rates: CoinsIcon, manage: SettingsIcon };

/** «…» в шапке: карта и страны — всем, города, курсы валют и управление каталогом — тому, у кого есть право. */
export function UniversityMoreMenu({ links }: Readonly<{ links: readonly UniversityLink[] }>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Ещё в разделе «Университеты»" title="Ещё"><EllipsisIcon aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        {links.map(({ key, label, href }) => {
          const Icon = ICONS[key];
          return <DropdownMenuItem key={key} asChild><Link href={href}><Icon aria-hidden="true" className="text-fg-3" />{label}</Link></DropdownMenuItem>;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
