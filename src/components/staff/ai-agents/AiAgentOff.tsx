"use client";

import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";

import { PageShell } from "@/components/kit/PageShell";
import { AgentsPower } from "@/components/staff/ai-agents/AgentsPower";
import { Button } from "@/components/ui/button";
import type { AiAgentsPower } from "@/lib/ai-agents/power";

/** «Помощник в чате ОП», когда все агенты выключены, а зритель не администратор: заголовок и строка об этом. */
export function AiAgentOff({ power, preview, hubHref }: Readonly<{ power: AiAgentsPower | null; preview: boolean; hubHref: string }>) {
  return (
    <PageShell
      title="Помощник в чате ОП"
      testId="v3-ai-agent"
      back={<Button variant="ghost" asChild className="mb-2 -ml-3"><Link href={hubHref}><ArrowLeftIcon aria-hidden="true" />Все ИИ-агенты</Link></Button>}
    >
      <AgentsPower power={power} preview={preview} />
    </PageShell>
  );
}
