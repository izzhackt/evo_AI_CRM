import { ArrowUpIcon, LoaderCircleIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { HubPick } from "./hub-start";
import { NextHubAuto, NextHubTrouble } from "./NextHubNote";

/**
 * Низ поля поручения: «Авто вкл» и беда выбранного агента (`NextHubAuto`, `NextHubTrouble`) и круглая «Поручить» — красная,
 * когда есть что отправить, иначе нейтральная и запертая. На компьютере всё в одной строке; на телефоне беда — отдельная строка на
 * всю ширину над «Авто» и кнопкой (`flex-wrap`, `order-first`).
 */
export function NextHubFoot({ pick, autoId, troubleId, sending, canSend }: Readonly<{ pick: HubPick | null; autoId: string; troubleId: string; sending: boolean; canSend: boolean }>) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 ps-3.5 pe-2 pt-1 pb-2 @2xl:flex-nowrap @2xl:ps-6 @2xl:pe-3 @2xl:pt-2 @2xl:pb-3">
      {pick?.auto ? <NextHubAuto id={autoId} spelled={!pick.note} /> : null}
      {pick?.note ? <NextHubTrouble note={pick.note} id={troubleId} afterAuto={pick.auto} /> : null}
      <Button type="submit" size="icon" aria-label="Поручить" aria-busy={sending || undefined} disabled={!canSend} className="v3-aia-pill ms-auto" data-testid="v3-aia-hub-send">
        {sending ? <LoaderCircleIcon aria-hidden="true" className="size-5 motion-safe:animate-spin" /> : <ArrowUpIcon aria-hidden="true" className="size-5" strokeWidth={2} />}
      </Button>
    </div>
  );
}
