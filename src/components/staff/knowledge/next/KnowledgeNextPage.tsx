"use client";

import { KnowledgeFrame } from "./KnowledgeFrame";
import { KnowledgeNextLibrary } from "./KnowledgeNextLibrary";

/**
 * «База знаний»: «Материалы» рисует `KnowledgeNextLibrary` (папки, поиск, действия), «Факты» и «Документы» страница читает на сервере и
 * отдаёт как `children`. «Факты» (то, что агенты читают инструментом `get_company_facts`) переехали сюда из «Настроек» 07.12.2026.
 * Права (только администратор) и адреса (`section`, `area`, `folder`, `item`, `view`) прежние.
 */
export function KnowledgeNextPage({ commandScope, section, children }: Readonly<{
  commandScope: string;
  section: "facts" | "documents" | null;
  children?: React.ReactNode;
}>) {
  return section ? <KnowledgeFrame section={section}>{children}</KnowledgeFrame> : <KnowledgeNextLibrary commandScope={commandScope} />;
}
