"use client";

import { Button } from "@/components/ui/button";
import type { B2bPartner } from "@/lib/v3/b2b";

import { useB2bCommand } from "./useB2bCommand";

/** «Не писать» ставит человек или слова партнёра; снимает только человек. */
export function StopControl({ partner }: Readonly<{ partner: B2bPartner }>) {
  const { run, busy, message } = useB2bCommand();
  return (
    <>
      <Button variant={partner.doNotContact ? "outline" : "ghost"} disabled={busy}
        onClick={() => run(partner.doNotContact ? "stop.clear" : "stop.set", { partnerId: partner.id })}>
        {partner.doNotContact ? "Разрешить писать" : "Не писать"}
      </Button>
      {message ? <span role="alert" className="t-meta self-center text-danger">{message}</span> : null}
    </>
  );
}
