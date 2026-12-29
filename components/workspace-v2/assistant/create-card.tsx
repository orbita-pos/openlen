"use client";

// THE CARD LEN LEAVES (spec local 2026-11-06-asistente-propio, §4.4): Len's `create_assistant` in a turn shows it under
// his answer, on reload too (it comes from the turn's own tool cards). «Crear a mi asistente» opens the creator; once
// the project has its assistant, the card says so with the way to its place. When the person already has one elsewhere
// (phase 4, step 2), it offers «Usar a Lucía aquí» — which connects her to this project — and «Crear otro».
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type MouseEvent } from "react";

import type { AssistantListItem, AssistantView } from "@/lib/assistants/view";
import { suggestedAgentOf, suggestedLookOf } from "@/lib/assistants/suggested-look";
import { DEFAULT_LOOK, type FigureLook } from "@/lib/figure/look";

import type { AgentAction } from "../agent-action-card";
import { useChatHost } from "../chat/chat-host";
import { AssistantCreatorDialog } from "./creator-dialog";
import { AssistantFigure } from "./figure";

export const CREATE_ASSISTANT_TOOL = "create_assistant";

export function AssistantCreateCard({ actions, projectId }: { actions: readonly AgentAction[] | undefined; projectId: string }) {
  const offers = (actions ?? []).filter((a) => a.tool === CREATE_ASSISTANT_TOOL && a.status === "done");
  if (offers.length === 0) return null;
  // The figure Len suggested (phase 6), from his last offer of the turn; a turn from before has none.
  const last = offers[offers.length - 1]!.summary;
  return <Card projectId={projectId} suggested={suggestedLookOf(last)} agent={suggestedAgentOf(last)} />;
}

// The pages she attends: an assistant of before always attends her home; an agent's home is the person's space, which it
// never attends (spec local 2026-11-19-agentes-para-todos, §6.2). A list from before without them: her home.
const serves = (a: AssistantListItem, projectId: string) => (a.projectIds ?? [a.projectId]).includes(projectId);

function Card({ projectId, suggested, agent }: { projectId: string; suggested: FigureLook | undefined; agent: { agent: string | null; noPage: boolean } }) {
  const t = useTranslations("panelsChat");
  const locale = useLocale();
  const host = useChatHost();
  const open = host?.kind === "web" ? host.openAssistant : undefined;
  const [mine, setMine] = useState<AssistantView | null | undefined>(undefined);
  const [others, setOthers] = useState<readonly AssistantListItem[]>([]);
  const [creating, setCreating] = useState(false);
  const [using, setUsing] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Created or used here from this card: she is on the page at once (11/11), and visitors see her after a publish.
  const [added, setAdded] = useState(false);
  // An agent file Len just wrote (spec local 2026-11-19-agentes-para-todos, §6.3) is a new agent, and a card created with
  // no page (in the space, or on a page that keeps its own) has no page to use one on: then the card only creates.
  const fresh = agent.agent !== null || agent.noPage;

  useEffect(() => {
    if (fresh) {
      setMine(null);
      return;
    }
    let live = true;
    fetch("/api/assistants")
      .then((r) => (r.ok ? (r.json() as Promise<{ assistants: AssistantListItem[] }>) : { assistants: [] }))
      .then((b) => {
        if (!live) return;
        setMine(b.assistants.find((a) => serves(a, projectId)) ?? null);
        setOthers(b.assistants.filter((a) => !serves(a, projectId)));
      })
      .catch(() => live && setMine(null));
    return () => {
      live = false;
    };
  }, [projectId, fresh]);

  const connectHere = async (a: AssistantListItem) => {
    setUsing(a.id);
    setFailed(null);
    const res = await fetch(`/api/assistants/${encodeURIComponent(a.id)}/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectId }),
    }).catch(() => null);
    setUsing(null);
    if (res?.ok) {
      setAdded(true);
      return setMine(a);
    }
    setFailed(res?.status === 409 ? t("ownAssistant.errors.projectHas") : res?.status === 403 ? t("ownAssistant.errors.ownerOnly") : t("ownAssistant.card.useFailed"));
  };

  if (mine === undefined) return null;
  return (
    <div className={mine ? "nc-item mt-2 flex-wrap" : "nc-need mt-2 flex flex-wrap items-center justify-end gap-2"} data-assistant-card="">
      {mine ? (
        <>
          <AssistantFigure look={mine.look} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-medium fg">{t("ownAssistant.card.ready", { name: mine.name })}</p>
            {added && !agent.noPage && (
              <p className="text-[13px] leading-snug fg-muted" data-assistant-card-hint="">
                {t("ownAssistant.place.onPageHint")}
              </p>
            )}
          </div>
          <a data-assistant-talk="" href={`/${locale}/assistant/${mine.slug}`} className="nc-btn" {...(open ? { onClick: (e: MouseEvent) => (e.preventDefault(), open(mine.id)) } : {})}>
            {t("ownAssistant.card.talk", { name: mine.name })}
          </a>
        </>
      ) : (
        <>
          {others.length === 0 && <p className="nc-need-title w-full">{t("ownAssistant.card.offer")}</p>}
          {others.map((a) => (
            <button
              key={a.id}
              type="button"
              data-assistant-use={a.id}
              disabled={using !== null}
              onClick={() => void connectHere(a)}
              className={`nc-btn order-last !pl-1.5 ${others.length === 1 ? "nc-btn-primary" : ""}`}
            >
              <AssistantFigure look={a.look} size={22} />
              {t("ownAssistant.card.useHere", { name: a.name })}
            </button>
          ))}
          <button
            type="button"
            data-assistant-create=""
            onClick={() => setCreating(true)}
            className={others.length ? "nc-btn" : "nc-btn nc-btn-primary"}
          >
            {others.length ? t("ownAssistant.card.createAnother") : t("ownAssistant.card.create")}
          </button>
          {failed && (
            <p role="alert" className="nc-state order-last w-full" data-tone="bad">
              {failed}
            </p>
          )}
          <AssistantCreatorDialog
            open={creating}
            projectId={projectId}
            agentType={agent.agent}
            noPage={agent.noPage}
            {...(suggested ? { initial: suggested } : {})}
            onClose={() => setCreating(false)}
            onCreated={(c) => {
              setCreating(false);
              setAdded(true);
              void fetch(`/api/assistants/${c.id}`)
                .then((r) => (r.ok ? (r.json() as Promise<AssistantView>) : null))
                .then((a) => setMine(a ?? { id: c.id, slug: c.slug, name: c.name, look: DEFAULT_LOOK, color: DEFAULT_LOOK.color, tone: "friendly", projectId }))
                .catch(() => setMine({ id: c.id, slug: c.slug, name: c.name, look: DEFAULT_LOOK, color: DEFAULT_LOOK.color, tone: "friendly", projectId }));
            }}
          />
        </>
      )}
    </div>
  );
}
