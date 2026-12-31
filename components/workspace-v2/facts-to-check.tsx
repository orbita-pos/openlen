"use client";

// What the page says and nobody is known to have given, on Len's publish card (`lib/agent/facts-to-check.ts`): an
// invented phone does its harm once the page is public. Only something to look at: publishing stays one tap away.

import { useTranslations } from "next-intl";
import { TriangleAlert } from "lucide-react";

import { factsByKind, type FactsForCard } from "@/lib/agent/facts-card";

export function FactsToCheck({ list, more }: FactsForCard) {
  const t = useTranslations("modalsDomain.publish.factsToCheck");
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50/70 px-2.5 py-2 text-[12.5px] text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
      <div className="flex items-center gap-1.5 font-medium">
        <TriangleAlert size={13} className="shrink-0" />
        {t("title")}
      </div>
      <p className="m-0 mt-1">{t("body")}</p>
      <ul className="m-0 mt-1.5 max-h-48 list-none overflow-y-auto p-0">
        {factsByKind(list).map((f) => (
          <li key={f.kind} className="break-words">
            {t(`kind.${f.kind}`)}: <strong className="font-medium">{f.text}</strong>
          </li>
        ))}
        {more > 0 && <li>{t("more", { count: more })}</li>}
      </ul>
    </div>
  );
}
