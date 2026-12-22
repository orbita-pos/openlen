import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Users } from "lucide-react";
import type { ChatHost } from "@/components/workspace-v2/chat/chat-host";
import { PermissionCard } from "@/components/workspace-v2/chat/runtime/permission-card";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { nameOf } from "./folders";
import { GeminiFace } from "./other-faces";
import type { TeamLink, TeamState } from "./team";
import type { DesktopText } from "./text";
import { useLimits, type Usage } from "./usage";

export type TeamWords = DesktopText["own"]["team"];
/** The project on screen, when its team can be used. */
export type TeamProject = { readonly id: string; readonly shared: boolean };

const MODES = ["default", "acceptEdits"] as const;
const useRuns = (team: TeamLink) => useSyncExternalStore(team.subscribe, team.runs);

/** On the window's bar: Len's team in this project, on this computer. */
export function TeamButton({ team, project, usage, words }: { readonly team: TeamLink; readonly project: TeamProject; readonly usage: Usage; readonly words: TeamWords }) {
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const state = useSyncExternalStore(team.subscribe, () => team.of(project.id));
  const waiting = useRuns(team).some((r) => r.project === project.id && (r.state === "needsOk" || r.asked.length > 0));
  const toggle = () => {
    if (!open) {
      usage.look();
      void team.look();
      void team.read(project.id).catch(() => {});
    }
    setOpen(!open);
  };
  const name = waiting ? `${words.name}: ${words.waiting}` : words.name;
  return (
    <div ref={refContenedor} className="nc relative" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="bar-btn relative" aria-haspopup="dialog" aria-expanded={open} aria-label={name} title={name} data-on={state?.team.on || undefined} onClick={toggle}>
        <Users size={17} />
        {(waiting || state?.team.on) && <i className="team-dot" data-waiting={waiting || undefined} aria-hidden />}
      </button>
      {open && state && <Panel team={team} project={project} usage={usage} words={words} state={state} />}
    </div>
  );
}

function Panel({ team, project, usage, words, state: { team: now } }: { readonly team: TeamLink; readonly project: TeamProject; readonly usage: Usage; readonly words: TeamWords; readonly state: TeamState }) {
  const [failed, setFailed] = useState(false);
  const ready = useSyncExternalStore(team.subscribe, team.ready);
  const [limits] = useLimits(usage);
  const runs = useRuns(team).filter((r) => r.project === project.id && r.state !== "sending");
  const tried = (doing: Promise<unknown>) => {
    setFailed(false);
    doing.catch(() => setFailed(true));
  };
  const put = (next: Partial<Pick<TeamState["team"], "on" | "agents" | "mode">>) => tried(team.set(project.id, { on: now.on, agents: now.agents, mode: now.mode, ...next }));
  const has = now.agents.includes("gemini");
  const plan = limits && limits.limits.length > 0 ? `${limits.plan ? `${limits.plan} · ` : ""}${words.used.replace("{n}", String(Math.round(Math.max(...limits.limits.map((l) => l.used)))))}` : null;
  const why = ready === null || ready === "ok" ? null : ((words.why as Record<string, string>)[ready] ?? words.why.unknown);
  return (
    <div role="dialog" aria-label={words.title} className="nc-pop team-pop nice-scroll">
      <div className="team-row">
        <h3 id="team-title">{words.title}</h3>
        <button
          type="button"
          role="switch"
          aria-checked={now.on}
          aria-labelledby="team-title"
          disabled={!now.on && !now.folder}
          className="team-switch"
          // The first time, with everybody there is.
          onClick={() => put({ on: !now.on, ...(!now.on && now.agents.length === 0 ? { agents: ["gemini"] } : {}) })}
        ><i /></button>
      </div>
      <p>{words.says}</p>
      <label className="team-row team-agent">
        <input type="checkbox" checked={has} onChange={() => put({ agents: has ? [] : ["gemini"], on: now.on && !has })} />
        <GeminiFace size={20} />
        <span>Gemini</span>
        <small>{why ?? plan}</small>
      </label>
      <div className="team-row">
        <span className="shrink-0">{words.folder}</span>
        <small title={now.folder ?? undefined}>{now.folder ? nameOf(now.folder) : words.noFolder}</small>
        <button type="button" className="nc-btn nc-btn-sm" onClick={() => tried(team.pickFolder(project.id, words.pick))}>{now.folder ? words.change : words.choose}</button>
      </div>
      <fieldset>
        <legend>{words.permissions}</legend>
        {MODES.map((mode) => (
          <label key={mode} className="team-mode">
            <input type="radio" name="team-mode" checked={now.mode === mode} onChange={() => put({ mode })} />
            <span>{words.modes[mode].name}<small>{words.modes[mode].says}</small></span>
          </label>
        ))}
      </fieldset>
      <p>{words.spends}</p>
      <p>{words.privacy}</p>
      {project.shared && <p data-team-shared="">{words.shared}</p>}
      {failed && <p role="alert">{words.failed}</p>}
      {runs.map((r, i) => (
        <section key={r.id}>
          <div className="team-row">
            <h3 className="truncate" title={r.description}>{r.description}</h3>
            {i === 0 && <button type="button" className="nc-btn nc-btn-sm" onClick={() => tried(team.stopAll(project.id))}>{words.stopAll}</button>}
          </div>
          <Waiting team={team} id={r.id} words={words} />
        </section>
      ))}
    </div>
  );
}

/** What a task waits for from the person: their yes to all of it, or one thing it wants to do. */
function Waiting({ team, id, words }: { readonly team: TeamLink; readonly id: string; readonly words: TeamWords }) {
  const run = useRuns(team).find((r) => r.id === id);
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const answer = (doing: Promise<void>) => {
    setState("sending");
    doing.then(() => setState("idle"), () => setState("failed"));
  };
  if (!run) return null;
  if (run.state === "needsOk") {
    return (
      <div className="nc-need" role="group" aria-label={words.needsOk} data-team-needs-ok={id}>
        <p className="nc-need-title">{words.needsOk}</p>
        <p className="nc-need-sub">{words.needsOkWhy}</p>
        <pre tabIndex={0} className="team-task nc-scroll">{run.prompt}</pre>
        <div className="nc-need-actions">
          <button type="button" className="nc-btn" disabled={state === "sending"} onClick={() => answer(team.stop(id))}>{words.refuse}</button>
          <button type="button" className="nc-btn nc-btn-primary" disabled={state === "sending"} onClick={() => answer(team.allow(id))}>{words.allow}</button>
        </div>
        {state === "failed" && <p className="nc-state mt-3" data-tone="bad" role="alert">{words.failed}</p>}
      </div>
    );
  }
  return run.asked.map((asked) => <PermissionCard key={asked.id} asked={asked} heading={words.asks} onDecide={(request, option) => team.decide(id, request, option)} />);
}

/** What Len's chat shows of the team, for `ChatHost`. */
export function useLocalTeam(team: TeamLink | undefined, project: TeamProject | null, words: TeamWords): Extract<ChatHost, { kind: "web" }>["localTeam"] {
  const id = project?.id;
  useEffect(() => {
    if (team && id) void team.read(id).catch(() => {});
  }, [team, id]);
  return useMemo(() => {
    if (!team || !id) return undefined;
    return {
      body: () => team.body(id),
      nameOf: (preset: string) => (preset === "gemini" ? "Gemini" : preset),
      Face: () => <GeminiFace size={16} />,
      Under: ({ id: run, open, prompt }: { id: string; open: boolean; prompt: string | null }) => (
        <>
          {open && prompt && (
            <details className="pb-2 pl-[26px]">
              <summary className="cursor-pointer text-[13px] fg-muted">{words.task}</summary>
              <pre tabIndex={0} className="team-task nc-scroll">{prompt}</pre>
            </details>
          )}
          <Waiting team={team} id={run} words={words} />
        </>
      ),
    };
  }, [team, id, words]);
}
