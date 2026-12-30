import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { AppWindow, Bot, ChevronLeft, FileDiff, Folder, Globe, PanelRight, SquareTerminal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AgentAction } from "@/components/workspace-v2/agent-action-card";
import { DeliveredFiles } from "@/components/workspace-v2/chat/delivered-files";
import type { HostTurn } from "@/components/workspace-v2/chat/chat-host";
import { helperStatus } from "@/components/workspace-v2/chat/subagent-card";
import { subagentsLive } from "@/components/workspace-v2/chat/subagents-live";
import { TodoListView } from "@/components/workspace-v2/chat/todo-list";
import { SUBAGENT_CARD_TOOLS } from "@/lib/agent/subagents/card";
import { SEND_MESSAGE_TOOL } from "@/lib/agent/subagents/enabled";
import { nextTodo, type TodoItem } from "@/lib/agent/todo-list";
import { nameOf, type Folders } from "./folders";
import type { DesktopText } from "./text";
import type { Terminals } from "./terminals";

type Words = DesktopText["own"]["window"];
/** What takes the panel, besides its own page. */
export type Tool = "project" | "changes" | "browser" | "terminal";

/** `status` is a local agent's; one of Len's says it by itself (`subagentsLive`). */
interface Helper { readonly id: string; readonly label: string; readonly status: ReturnType<typeof helperStatus> | null }

/** What the open chat has done, as its panel sums it up. */
interface Work {
  /** Its latest list of things to do; null: none, or an old one with nothing left. */
  readonly todos: readonly TodoItem[] | null;
  /** That list is being worked on now. */
  readonly live: boolean;
  /** The newest first. */
  readonly helpers: readonly Helper[];
  readonly files: readonly AgentAction[];
}
const NOTHING: Work = { todos: null, live: false, helpers: [], files: [] };

function helpersOf(actions: readonly AgentAction[]): readonly Helper[] {
  const all = new Map<string, Helper>();
  for (const a of actions) {
    if (a.helper) all.set(a.helper.id, { id: a.helper.id, label: a.label ?? "", status: helperStatus(a) });
    // A message to one that was launched before isn't another.
    else if (a.subagent && SUBAGENT_CARD_TOOLS.has(a.tool) && !(a.tool === SEND_MESSAGE_TOOL && all.has(a.subagent.id))) all.set(a.subagent.id, { id: a.subagent.id, label: a.summary, status: null });
  }
  return [...all.values()].reverse();
}

function sumUp(turns: readonly HostTurn[]): Work {
  const at = turns.findLastIndex((t) => t.actions?.some((a) => a.todos?.length));
  const todos = turns[at]?.actions?.findLast((a) => a.todos?.length)?.todos ?? null;
  const isLast = at === turns.length - 1;
  const all = turns.flatMap((t) => t.actions ?? []);
  return {
    todos: todos && (isLast || nextTodo(todos)) ? todos : null,
    live: isLast && turns[at]?.status === "streaming",
    helpers: helpersOf(all),
    files: all.filter((a) => a.delivered?.length).reverse(),
  };
}

/** Apart from the view: an answer changes at each word, and only who looks at the panel is painted again. */
export function createWork() {
  let now = NOTHING;
  let seen: readonly unknown[] = [];
  const listeners = new Set<() => void>();
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    now: () => now,
    put(turns: readonly HostTurn[]) {
      const next = turns.flatMap((t) => [t.actions, t.status]);
      if (next.length === seen.length && next.every((x, i) => x === seen[i])) return;
      seen = next;
      now = sumUp(turns);
      for (const listener of listeners) listener();
    },
  };
}
export type WorkLog = ReturnType<typeof createWork>;

/** On the window's bar: everything that goes beside the chat, behind one button. */
export function PanelButton({ words, shown, count, fresh, onToggle }: {
  readonly words: Words;
  readonly shown: boolean;
  /** Files that changed. */
  readonly count: number;
  /** What there is to see and hasn't been seen, in words. */
  readonly fresh: string | null;
  readonly onToggle: () => void;
}) {
  const says = [words.panel, ...(count > 0 ? [`${words.changes} (${count})`] : []), ...(fresh ? [fresh] : [])].join(" · ");
  return (
    <button type="button" className="bar-btn bar-btn-wide relative" data-panel-button="" aria-pressed={shown} aria-label={says} title={says} onClick={onToggle}>
      <PanelRight size={17} />
      {count > 0 && <span className="text-[12.5px]">{count}</span>}
      {fresh && <span className="browser-dot absolute right-1 top-1" aria-hidden />}
    </button>
  );
}

/** `act`: what a key does here, if it does something. */
export function usePanelKeys(shown: boolean, act: (e: KeyboardEvent) => (() => void) | null) {
  const now = useRef(act);
  now.current = act;
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      const does = e.ctrlKey && !e.altKey && !e.metaKey ? now.current(e) : null;
      if (!does) return;
      e.preventDefault();
      if (!e.repeat) does();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);
}

const Back = createContext<{ readonly name: string; readonly go: () => void } | null>(null);
export const PanelBackProvider = Back.Provider;
/** From a tool, to the panel's own page. */
export function PanelBack() {
  const back = useContext(Back);
  return back && <button type="button" className="bar-btn panel-back" aria-label={back.name} title={back.name} onClick={back.go}><ChevronLeft size={17} /></button>;
}

/** To its card in the chat on screen. */
function goToHelper(id: string) {
  const card = [...document.querySelectorAll<HTMLElement>("[data-subagent-card]")].find((el) => el.dataset.subagentCard === id && !el.closest("[hidden]"));
  card?.scrollIntoView?.({ block: "center" });
  card?.querySelector("button")?.focus({ preventScroll: true });
}

function ToolRow({ tool, icon, name, says, hint, onClick }: { readonly tool: Tool | "folder"; readonly icon: ReactNode; readonly name: string; readonly says?: ReactNode; readonly hint?: string; readonly onClick: () => void }) {
  return (
    <button type="button" className="side-row" data-tool={tool} title={hint ? `${name} (${hint})` : undefined} onClick={onClick}>
      {icon}
      <span>{name}</span>
      {says && <small>{says}</small>}
    </button>
  );
}

/** The panel's own page: the tools, and under them what this chat has done. A part with nothing isn't there. */
export function PanelHome({ words, chat = null, work, project, changes = null, browser = null, terminal = null, folder = null, onTool, onClose }: {
  readonly words: Words;
  readonly chat?: string | null;
  readonly work: WorkLog;
  readonly project: string | null;
  /** How many files. Null: this agent doesn't tell. */
  readonly changes?: number | null;
  readonly browser?: { readonly name: string; readonly open: boolean; readonly fresh: boolean } | null;
  readonly terminal?: { readonly name: string; readonly terminals: Terminals } | null;
  readonly folder?: { readonly folders: Folders | undefined; open(): void } | null;
  readonly onTool: (tool: Tool) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations("panelsChat");
  const { todos, live, helpers, files } = useSyncExternalStore(work.listen, work.now);
  const runs = useSyncExternalStore(subagentsLive.subscribe, subagentsLive.snapshot);
  const empty = !todos && helpers.length === 0 && files.length === 0 && changes === null && !browser && !terminal && project === null && !folder;
  return (
    <aside className="nc side-panel panel-home flex shrink-0 flex-col bd bg-side fg" aria-label={words.panel} data-panel-home="">
      <header className="flex shrink-0 items-center gap-2 px-4 py-2.5">
        <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] font-medium fg">{words.panel}</h2>
        <button type="button" className="bar-btn" aria-label={words.close} title={words.close} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="nice-scroll min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {changes !== null && <ToolRow tool="changes" icon={<FileDiff size={17} />} name={words.changes} says={changes || undefined} hint="Ctrl+Shift+D" onClick={() => onTool("changes")} />}
        {browser && <ToolRow tool="browser" icon={<AppWindow size={17} />} name={browser.name} says={(browser.open || browser.fresh) && <>{browser.fresh && <i className="browser-dot" aria-hidden />}{words.opened}</>} hint="Ctrl+Shift+P" onClick={() => onTool("browser")} />}
        {terminal && <TerminalRow {...terminal} words={words} onClick={() => onTool("terminal")} />}
        {project !== null && <ToolRow tool="project" icon={<Globe size={17} />} name={words.project} says={project || undefined} onClick={() => onTool("project")} />}
        {folder && <FolderRow {...folder} chat={chat} words={words} />}
        {empty && <p className="m-0 px-2.5 text-[13.5px] fg-muted">{words.nothingYet}</p>}
        {todos && (
          <section data-panel-part="tasks">
            <h3>{words.tasks}</h3>
            <div className="px-2.5"><TodoListView todos={todos} streaming={live} /></div>
          </section>
        )}
        {helpers.length > 0 && (
          <section data-panel-part="helpers">
            <h3>{words.helpers}</h3>
            {helpers.map(({ id, label, status: its }) => {
              const status = its ?? runs.get(id)?.status;
              return (
                <button key={id} type="button" className="side-row" data-to-helper={id} title={label} onClick={() => goToHelper(id)}>
                  <Bot size={16} />
                  <span>{label}</span>
                  {status && <small className={status === "running" ? "nc-shimmer" : undefined}>{t(`subagent.status.${status}`)}</small>}
                </button>
              );
            })}
          </section>
        )}
        {files.length > 0 && <section data-panel-part="files"><div className="px-2.5"><DeliveredFiles actions={files} /></div></section>}
      </div>
    </aside>
  );
}

function TerminalRow({ name, terminals, words, onClick }: { readonly name: string; readonly terminals: Terminals; readonly words: Words; readonly onClick: () => void }) {
  const count = useSyncExternalStore(terminals.listen, terminals.count);
  return <ToolRow tool="terminal" icon={<SquareTerminal size={17} />} name={name} says={count > 0 && words.opened} hint="Ctrl+`" onClick={onClick} />;
}

/** The app's own folder has no name worth saying. */
function FolderRow({ folders, open, chat, words }: { readonly folders: Folders | undefined; open(): void; readonly chat: string | null; readonly words: Words }) {
  const place = useSyncExternalStore(folders?.listen ?? still, () => folders?.of(chat));
  const at = place && !place.own ? [nameOf(place.folder), place.branch].filter(Boolean).join(" · ") : undefined;
  return <ToolRow tool="folder" icon={<Folder size={17} />} name={words.openFolder} says={at} onClick={open} />;
}
const still = () => () => {};
