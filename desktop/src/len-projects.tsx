import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppWindow, Check, ChevronDown, LogOut, Plus } from "lucide-react";
import type { StoredChatTurn } from "@/lib/projects/types";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import type { DesktopText } from "./text";

export type LenWords = DesktopText["own"]["len"];

export interface ListedProject {
  readonly id: string;
  readonly title: string;
}

/** What the window uses of `GET /api/projects/[id]`. */
export interface OpenProject {
  readonly id: string;
  readonly title: string;
  readonly rol: "dueno" | "editor" | "lector";
  readonly chatId: string | null;
  readonly chatHistory: StoredChatTurn[];
  /** Len can give work to the person's own agents here: theirs, and with the server's team on. */
  readonly localTeam?: boolean;
  /** Others are in it too. Only with `localTeam`. */
  readonly shared?: boolean;
  readonly data: { readonly html?: string; readonly app?: unknown; readonly game?: unknown };
}

export interface LenProjects {
  readonly list: readonly ListedProject[];
  readonly open: OpenProject | null;
  /** The last request couldn't be answered. */
  readonly failed: boolean;
  choose(id: string): void;
  create(): void;
  reload(): Promise<void>;
  retry(): void;
}

const KEY = "len:project";

async function read<T>(path: string, init?: RequestInit): Promise<T> {
  const answer = await fetch(path, { cache: "no-store", ...init });
  if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
  return (await answer.json()) as T;
}

/** The person's projects and the one on screen: the last they had here, or their newest, or a blank one. */
export function useLenProjects(): LenProjects {
  const [list, setList] = useState<readonly ListedProject[]>([]);
  const [open, setOpen] = useState<OpenProject | null>(null);
  const [failed, setFailed] = useState(false);
  // The one wanted now: an answer about another arrives late and is dropped.
  const wanted = useRef<string | null>(null);

  const load = useCallback(async (id: string) => {
    const { project } = await read<{ project: OpenProject }>(`/api/projects/${encodeURIComponent(id)}`);
    if (wanted.current === id) setOpen(project);
  }, []);
  const listAll = useCallback(async () => {
    type Row = ListedProject & { isBlank?: boolean };
    const { projects, shared = [] } = await read<{ projects: Row[]; shared?: Row[] }>("/api/projects");
    const all = [...projects.filter((p) => !p.isBlank), ...shared];
    setList(all);
    return all;
  }, []);
  const show = useCallback(async (id: string) => {
    wanted.current = id;
    localStorage.setItem(KEY, id);
    setFailed(false);
    await load(id).catch(() => { if (wanted.current === id) setFailed(true); });
  }, [load]);
  const blank = useCallback(async () => {
    const { id } = await read<{ id: string }>("/api/projects", { method: "POST" });
    await show(id);
  }, [show]);
  const start = useCallback(async () => {
    setFailed(false);
    try {
      const all = await listAll();
      const kept = localStorage.getItem(KEY);
      const id = all.find((p) => p.id === kept)?.id ?? all[0]?.id;
      await (id ? show(id) : blank());
    } catch {
      setFailed(true);
    }
  }, [listAll, show, blank]);
  useEffect(() => void start(), [start]);

  const reload = useCallback(async () => {
    const id = wanted.current;
    // The list too: a blank one enters it with its first message, and Len names it.
    await Promise.all([id && load(id), listAll()]).catch(() => {});
  }, [load, listAll]);
  return {
    list,
    open,
    failed,
    choose: useCallback((id: string) => void show(id), [show]),
    create: useCallback(() => void blank().catch(() => setFailed(true)), [blank]),
    reload,
    retry: useCallback(() => void start(), [start]),
  };
}

/** For the side, which the chat panel draws: null where nobody is signed in. */
export const LenSide = createContext<{ readonly projects: LenProjects; readonly words: LenWords; signOut(): void; openWeb(project: string): void } | null>(null);

/** The project on screen, and the others. */
export function ProjectPicker() {
  const side = useContext(LenSide);
  const [shown, setShown] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: shown, cerrar: () => setShown(false) });
  if (!side) return null;
  const { projects, words } = side;
  const { open, list } = projects;
  const then = (act: () => void) => () => { setShown(false); act(); };
  return (
    <div ref={refContenedor} className="relative px-2 pb-1" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="side-row" aria-haspopup="menu" aria-expanded={shown} aria-label={words.projects} title={words.projects} onClick={() => setShown((s) => !s)}>
        <AppWindow size={17} />
        <span className="min-w-0 flex-1 truncate">{(open && titleOf(open, list, words)) ?? "…"}</span>
        <ChevronDown size={15} />
      </button>
      {shown && (
        <div role="menu" aria-label={words.projects} className="nc-pop absolute inset-x-2 top-[38px] z-40">
          <div className="nice-scroll max-h-[min(340px,50vh)] overflow-y-auto">
            {list.map((p) => (
              <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === open?.id} className="nc-pop-row" onClick={then(() => projects.choose(p.id))}>
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                {p.id === open?.id && <Check size={14} className="shrink-0" />}
              </button>
            ))}
          </div>
          <button type="button" role="menuitem" className="nc-pop-row" onClick={then(projects.create)}><Plus size={15} className="shrink-0" />{words.newProject}</button>
          <button type="button" role="menuitem" className="nc-pop-row" onClick={then(side.signOut)}><LogOut size={15} className="shrink-0" />{words.signOut}</button>
        </div>
      )}
    </div>
  );
}

/** A blank project isn't in the list and has a name only for the database. */
export function titleOf(open: OpenProject, list: readonly ListedProject[], words: LenWords): string {
  return list.some((p) => p.id === open.id) ? open.title : words.newProject;
}
