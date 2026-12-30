"use client";

/**
 * LEN'S SUBAGENTS IN THE CHAT (spec local 2026-11-01-subagentes-de-len, §4.8): a card per child the turn
 * launched, in place of its launch step, as Claude Code shows an agent's block in the conversation. Closed, its
 * description, its type, how it goes and its steps so far; open, those steps and what it told Len. Its ■ stops
 * that one child (the turn's ■ doesn't). Live from the stream while the turn is open, and re-read every 3 s
 * while one still runs — after a reload too.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Bot, ChevronRight, Square } from "lucide-react";

import { SPARK_NAME, SUBAGENT_CARD_TOOLS, subagentRefFrom, type SubagentRef } from "@/lib/agent/subagents/card";
import { SEND_MESSAGE_TOOL, SUBAGENT_FORK_TOOL } from "@/lib/agent/subagents/enabled";

import { AgentActionCard, type AgentAction } from "../agent-action-card";
import { useChatHost } from "./chat-host";
import { StepRow } from "./steps-card";
import { subagentsLive, type SubagentRunView } from "./subagents-live";

const REREAD_MS = 3_000;
const LOCAL = "local";
const nowhere = () => {};

export function SubagentCard({ run, forked = false, onStop }: { run: SubagentRunView; forked?: boolean; /** Without it, it only stops with its turn. */ onStop?: (id: string) => void }) {
  const t = useTranslations("panelsChat");
  const [open, setOpen] = useState(false);
  const running = run.status === "running";
  const host = useChatHost();
  // On the person's own computer, by one of their agents.
  const team = run.local && host?.kind === "web" ? host.localTeam : undefined;
  return (
    <div className="nc-up text-[14px]" data-subagent-card={run.id}>
      <div className="nc-step !gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[8px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--fg)] max-md:min-h-[34px]">
          {team ? <team.Face preset={run.preset} /> : <Bot size={16} className="shrink-0" />}
          <span className="min-w-0 truncate fg">{t("subagent.title", { description: run.description })}</span>
          <ChevronRight size={14} className={`shrink-0 fg-faint transition-transform ${open ? "rotate-90" : ""}`} />
        </button>
        {running && onStop && (
          <button
            type="button"
            onClick={() => onStop(run.id)}
            aria-label={t("subagent.stop")}
            title={t("subagent.stop")}
            className="nc-icon-btn shrink-0 max-md:!h-[34px] max-md:!w-[34px]"
          >
            <Square size={10} className="fill-current" />
          </button>
        )}
      </div>
      {/* Under the title: beside it, a narrow chat left no room for what the child does. */}
      <div className="flex flex-wrap items-center gap-x-2 pb-1.5 pl-[26px] text-[12.5px] fg-faint">
        <span className={running ? "nc-shimmer fg-muted" : ""} data-subagent-status={run.status}>
          {t(`subagent.status.${run.status}`)}
        </span>
        {run.toolUses > 0 && <span className="tabular-nums">{t("subagent.steps", { n: run.toolUses })}</span>}
        {(forked || run.forked) && <span data-subagent-forked="">{t("subagent.forked")}</span>}
        {run.model && <span data-subagent-model="">{SPARK_NAME}</span>}
        {run.preset !== "general-purpose" && (
          <span className="min-w-0 truncate" data-subagent-preset="">
            {team ? team.nameOf(run.preset) : run.preset}
          </span>
        )}
      </div>
      {run.worktree && run.worktree.state !== "nothing" && (
        <div className="pb-1.5 pl-[26px] text-[13px] fg-muted" data-subagent-worktree="">
          {t(`subagent.worktree.${run.worktree.state === "kept" && run.worktree.copyId ? "retained" : run.worktree.state}`, { n: run.worktree.state === "brought" ? run.worktree.files.length : 0 })}
        </div>
      )}
      {open && (
        <div className="flex flex-col gap-1 pb-2 pl-[26px]">
          {run.actions.map((a, i) => a.tool === "local" ? <StepRow key={i} action={a} onOpenFile={nowhere} /> : (
            // A child's send_message goes to Len, not to a subagent like Len's own.
            // What an agent of the person's did comes in its own words.
            <AgentActionCard key={i} {...(a.tool === "device_step" ? { action: { ...a, summary: "" }, toolLabel: a.summary } : { action: a, ...(a.tool === SEND_MESSAGE_TOOL ? { toolLabel: t("subagent.messageToLen") } : {}) })} />
          ))}
          {run.finalText && (
            <details>
              <summary className="cursor-pointer text-[13px] fg-muted">{t(run.projectId === LOCAL ? "subagent.report" : "subagent.closing")}</summary>
              <div className="mt-1 whitespace-pre-wrap break-words text-[14px] leading-relaxed fg">{run.finalText}</div>
            </details>
          )}
        </div>
      )}
      {team && <team.Under id={run.id} open={open} prompt={run.prompt ?? null} />}
    </div>
  );
}

/** How one that a local agent launched is doing. One that failed says why; one that was stopped doesn't. */
export const helperStatus = ({ status, output }: AgentAction) => (status === "running" ? "running" : status === "done" ? "completed" : output ? "error" : "aborted");

/** Those that a local agent launched, with what each did and what it answered (Len Desktop). */
export function LocalHelpers({ actions }: { actions: readonly AgentAction[] | undefined }) {
  const all = (actions ?? []).filter((a) => a.helper);
  if (all.length === 0) return null;
  return (
    <div className="flex flex-col">
      {all.map((a) => { const { helper, label, output } = a; return (
        <SubagentCard
          key={helper!.id}
          run={{
            id: helper!.id,
            projectId: LOCAL,
            preset: "general-purpose",
            description: label ?? "",
            status: helperStatus(a),
            actions: helper!.steps,
            finalText: output ?? null,
            toolUses: helper!.steps.filter((s) => s.status !== "running").length,
            durationMs: null,
          }}
        />
      ); })}
    </div>
  );
}

/** The turn's launches, forks and the children it woke, each with its card. `rowId` is the turn's row, where the
 *  server keeps what it launched; a woken child hangs from an earlier row, so it is read by id. */
export function SubagentCards({ actions, projectId, rowId }: { actions: readonly AgentAction[] | undefined; projectId: string; rowId: string }) {
  const launched = useMemo(() => {
    // One card per run: a turn that launched a child and then woke it, or woke it twice, shows it once.
    const byId = new Map<string, SubagentRef & { description: string; forked: boolean; woken: boolean }>();
    for (const a of actions ?? []) {
      if (!SUBAGENT_CARD_TOOLS.has(a.tool) || !a.subagent) continue;
      const l = { ...a.subagent, description: a.summary, forked: a.tool === SUBAGENT_FORK_TOOL, woken: a.tool === SEND_MESSAGE_TOOL };
      const prev = byId.get(l.id);
      byId.set(l.id, prev ? { ...prev, forked: prev.forked || l.forked, woken: prev.woken && l.woken } : l);
    }
    return [...byId.values()];
  }, [actions]);
  const runs = useSyncExternalStore(subagentsLive.subscribe, subagentsLive.snapshot, subagentsLive.snapshot);
  const ids = launched.map((l) => l.id).join(",");
  const woken = [...new Set(launched.filter((l) => l.woken).map((l) => l.id))].join(",");
  useEffect(() => {
    if (!ids) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const query = `project=${encodeURIComponent(projectId)}&row=${encodeURIComponent(rowId)}${woken ? `&ids=${encodeURIComponent(woken)}` : ""}`;
        const res = await fetch(`/api/agent/subagents?${query}`, { cache: "no-store" });
        if (res.ok) subagentsLive.fromServer(projectId, ((await res.json()) as { runs?: unknown }).runs);
      } catch {
        // The next read tries again.
      }
      if (gone) return;
      const all = subagentsLive.snapshot();
      if (ids.split(",").some((id) => (all.get(id)?.status ?? "running") === "running")) timer = setTimeout(() => void read(), REREAD_MS);
    };
    void read();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [ids, woken, projectId, rowId]);
  if (launched.length === 0) return null;
  const stop = (id: string) => void fetch(`/api/agent/subagents/${encodeURIComponent(id)}/stop`, { method: "POST" }).catch(() => undefined);
  return (
    <div className="flex flex-col">
      {launched.map((l) => {
        const ref = subagentRefFrom(l);
        if (!ref) return null;
        const run = runs.get(ref.id) ?? {
          id: ref.id,
          projectId,
          preset: ref.preset,
          ...(ref.model ? { model: ref.model } : {}),
          description: l.description,
          status: "running" as const,
          actions: [],
          finalText: null,
          toolUses: 0,
          durationMs: null,
        };
        return <SubagentCard key={ref.id} run={run} forked={l.forked} onStop={stop} />;
      })}
    </div>
  );
}
