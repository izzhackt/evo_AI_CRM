"use client";

import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CONTRACT_FIELD_LIMITS, contractFileName, contractProblem, type ContractValues } from "@/lib/v3/contract-fields";

import { ContractPreview } from "./ContractPreview";
import { CONTRACT_SECTIONS } from "./contract-form";

const MESSAGES: Record<string, string> = {
  template_missing: "Нет шаблона: положите .docx в папку «Шаблон договора» в Базе знаний.",
  invalid: "Проверьте поля договора.",
  forbidden: "Нет доступа к этому лиду.",
  authentication_required: "Войдите в CRM заново.",
  unavailable: "Не получилось. Попробуйте ещё раз.",
};

export function ContractBuilder({ leadId, defaults }: Readonly<{ leadId: string; defaults: ContractValues }>) {
  const [values, setValues] = useState(defaults);
  const [preview, setPreview] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Первое неверное поле: ошибка стоит под ним, туда же идёт фокус.
  const [problem, setProblem] = useState<ReturnType<typeof contractProblem>>(null);
  const name = contractFileName(values);

  async function generate(): Promise<Blob | null> {
    const found = contractProblem(values);
    flushSync(() => { setProblem(found); setError(""); });
    if (found) {
      document.getElementById(`contract-${found.field}`)?.focus();
      return null;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/v3/contract", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, values }),
      });
      if (response.ok) return await response.blob();
      const failure = await response.json().catch(() => null) as { error?: string } | null;
      setError(MESSAGES[failure?.error ?? ""] ?? MESSAGES.unavailable);
    } catch {
      setError(MESSAGES.unavailable);
    } finally {
      setBusy(false);
    }
    return null;
  }

  async function downloadWord() {
    const docx = await generate();
    if (!docx) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(docx);
    link.download = `${name}.docx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }

  async function show(event: FormEvent) {
    event.preventDefault();
    setPreview(await generate());
  }

  if (preview) return <ContractPreview docx={preview} name={name} onBack={() => setPreview(null)} />;
  return (
    <form onSubmit={show} className="space-y-4" aria-busy={busy}>
      {CONTRACT_SECTIONS.map((section) => (
        <Card key={section.title}>
          <CardHeader><CardTitle>{section.title}</CardTitle></CardHeader>
          <CardContent className="grid gap-3 @2xl:grid-cols-2">
            {section.fields.map((field) => {
              const id = `contract-${field.code}`;
              const wrong = problem?.field === field.code;
              const change = (value: string) => {
                setValues({ ...values, [field.code]: value });
                if (wrong) setProblem(null);
              };
              return (
                <div key={field.code} className={field.wide ? "grid gap-1.5 @2xl:col-span-2" : "grid gap-1.5"}>
                  <Label htmlFor={id}>{field.label}</Label>
                  {field.options ? (
                    <NativeSelect id={id} value={values[field.code]} onChange={(event) => change(event.target.value)}>
                      {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
                    </NativeSelect>
                  ) : (
                    <Input id={id} type={field.type ?? "text"} inputMode={field.inputMode} autoComplete="off"
                      maxLength={field.type === "date" ? undefined : CONTRACT_FIELD_LIMITS[field.code]}
                      aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-problem` : undefined}
                      value={values[field.code]} onChange={(event) => change(event.target.value)} />
                  )}
                  {wrong ? <p id={`${id}-problem`} role="alert" className="t-body-compact text-danger">{problem.message}</p> : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>{busy ? "Готовим…" : "Показать договор"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={downloadWord}>Скачать Word</Button>
      </div>
    </form>
  );
}
