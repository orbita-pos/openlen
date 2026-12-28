"use client";

// WHAT A LOCAL AGENT WAITS FOR: a permission, or an answer to what it asks, with the card of Len's own questions. The card
// goes when the runtime says it is settled.
import { useTranslations } from "next-intl";
import { useState } from "react";

import { questionText } from "@/lib/agent/ask-user-question";
import { QuestionCard } from "../question-card";
import { PermissionCard } from "./permission-card";
import type { Decide, PermissionAsked } from "./types";

export function AskedCard({ asked, heading, asks, onDecide }: { asked: PermissionAsked; heading: string; asks?: string; onDecide: Decide }) {
  const t = useTranslations("panelsChat");
  // Counted, so that the card is there to be answered again.
  const [failed, setFailed] = useState(0);
  const [wrong, setWrong] = useState(false);
  const { questions } = asked;
  if (!questions?.length) return <PermissionCard asked={asked} heading={heading} onDecide={onDecide} />;
  const say = (...said: [option: string, answers?: Parameters<Decide>[2]]) => {
    setWrong(false);
    onDecide(asked.id, ...said).catch(() => { setFailed((n) => n + 1); setWrong(true); });
  };
  return (
    <div data-question={asked.id}>
      <QuestionCard key={failed} label={asks} question={questionText(questions)} questions={questions} answer={null} onAnswer={(answers) => say("answer", answers)} onSkip={() => say("skip")} />
      {wrong && <p className="nc-state mt-3" data-tone="bad" role="alert">{t("errors.generic")}</p>}
    </div>
  );
}
