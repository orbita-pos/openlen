import { useEffect, useState, type ReactNode } from "react";
import { AppWindow, ChevronDown, Copy, FileDiff, Folder, Globe, Minus, Palette, PanelLeft, Square, SquarePen, SquareTerminal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { LocalBarProps } from "@/components/workspace-v2/chat/chat-host";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import type { DesktopText } from "./text";
import { chooseTheme, stillOf, THEMES, useTheme } from "./themes";

/** What the bar does to the window it is in. */
export interface NativeWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  isMaximized(): Promise<boolean>;
  close(): Promise<void>;
}

export type Words = DesktopText["own"]["window"];

/** The window's own bar. `slot` receives the part that speaks of the open conversation, and `tools` what is beside it. */
export function TitleBar({ slot, tools, words, locale, native }: {
  readonly slot: (el: HTMLElement | null) => void;
  readonly tools: (el: HTMLElement | null) => void;
  readonly words: Words;
  readonly locale: string;
  readonly native?: NativeWindow;
}) {
  return (
    <header className="title-bar relative z-40 flex h-11 shrink-0 items-center border-b bd pl-2.5" data-tauri-drag-region="">
      <div ref={slot} className="flex min-w-0 flex-1 items-center gap-1 self-stretch" data-tauri-drag-region="" />
      <div className="flex shrink-0 items-center gap-1">
        <div ref={tools} className="contents" />
        <ThemeMenu words={words} locale={locale} />
      </div>
      {native && <WindowButtons native={native} words={words} />}
    </header>
  );
}

/** What can be opened beside the conversation. */
export function BarTools({ words, team, project, browser, changes, terminal, onFolder }: {
  readonly words: Words;
  /** Len's team, where it has one. */
  readonly team?: ReactNode;
  readonly project: { readonly shown: boolean; readonly onToggle: () => void } | null;
  readonly browser?: { readonly shown: boolean; readonly name: string; readonly fresh: boolean; readonly onToggle: () => void } | null;
  readonly terminal?: { readonly shown: boolean; readonly name: string; readonly onToggle: () => void } | null;
  readonly changes?: { readonly count: number; readonly shown: boolean; readonly onToggle: () => void } | null;
  /** Absent when nobody works in a folder of this computer. */
  readonly onFolder?: () => void;
}) {
  return (
    <>
      {team}
      {project && (
        <button type="button" className="bar-btn" aria-pressed={project.shown} aria-label={words.project} title={words.project} onClick={project.onToggle}>
          <Globe size={17} />
        </button>
      )}
      {browser && (
        <button type="button" className="bar-btn relative" aria-pressed={browser.shown} aria-label={browser.name} title={browser.name} onClick={browser.onToggle}>
          <AppWindow size={17} />
          {browser.fresh && <span className="browser-dot absolute right-1 top-1" aria-hidden />}
        </button>
      )}
      {changes && (
        <button type="button" className="bar-btn bar-btn-wide" aria-pressed={changes.shown} aria-label={`${words.changes} (${changes.count})`} title={words.changes} onClick={changes.onToggle}>
          <FileDiff size={17} />
          {changes.count > 0 && <span className="text-[12.5px]">{changes.count}</span>}
        </button>
      )}
      {terminal && (
        <button type="button" className="bar-btn" aria-pressed={terminal.shown} aria-label={terminal.name} title={terminal.name} onClick={terminal.onToggle}>
          <SquareTerminal size={17} />
        </button>
      )}
      {onFolder && (
        <button type="button" className="bar-btn" aria-label={words.folder} title={words.folder} onClick={onFolder}>
          <Folder size={17} />
        </button>
      )}
    </>
  );
}

/** The open conversation, on the bar: the list, a new one, and its name with what can be done to it. */
export function ChatOnBar({ title, chatsShown, onToggleChats, onNewChat, onRename, onDelete, extra, asking, words }: LocalBarProps & { readonly words: Words; readonly asking?: () => ReactNode }) {
  const name = title || words.newChat;
  return (
    <>
      {onToggleChats && (
        <button type="button" className="bar-btn" aria-expanded={chatsShown} aria-label={words.chats} title={words.chats} onClick={onToggleChats}>
          <PanelLeft size={17} />
        </button>
      )}
      {!chatsShown && onNewChat && (
        <button type="button" className="bar-btn" aria-label={words.newChat} title={words.newChat} onClick={onNewChat}>
          <SquarePen size={16} />
        </button>
      )}
      {onRename && onDelete ? (
        <ChatName title={title} name={name} onRename={onRename} onDelete={onDelete} asking={asking} />
      ) : (
        <h1 className="m-0 min-w-0 truncate px-2 text-[14.5px] font-medium fg" data-tauri-drag-region="">{name}</h1>
      )}
      {extra && <div className="nc ml-auto flex shrink-0">{extra}</div>}
    </>
  );
}

function ChatName({ title, name, onRename, onDelete, asking }: { readonly title: string; readonly name: string; /** What else is asked before deleting it. */ readonly asking?: (() => ReactNode) | undefined } & Required<Pick<LocalBarProps, "onRename" | "onDelete">>) {
  const t = useTranslations("panelsChat.chats");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  // What deleting it came to: asked, or why it couldn't be.
  const [deleting, setDeleting] = useState<"ask" | "busy" | "error" | null>(null);
  const close = () => { setOpen(false); setDeleting(null); };
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: close });
  if (draft !== null) {
    return (
      <input
        autoFocus
        value={draft}
        maxLength={80}
        aria-label={t("rename")}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && draft.trim()) void onRename(draft.trim()).catch(() => {});
          if (e.key === "Enter" || e.key === "Escape") setDraft(null);
        }}
        className="mx-1 h-8 w-[min(320px,60%)] rounded-[8px] border bd bg-transparent px-2 text-[14.5px] font-medium fg outline-none focus:border-[color:var(--fg)]"
      />
    );
  }
  return (
    <div ref={refContenedor} className="nc relative flex min-w-0" onKeyDown={alPulsarTecla}>
      <h1 className="m-0 min-w-0">
        <button ref={refDisparador} type="button" aria-haspopup="menu" aria-expanded={open} title={t("more")} onClick={() => (open ? close() : setOpen(true))} className="chat-name">
          <span className="truncate">{name}</span>
          <ChevronDown size={15} className="shrink-0" />
        </button>
      </h1>
      {open && (deleting === null ? (
        <div role="menu" className="nc-pop absolute left-0 top-10 z-50 w-48">
          <button type="button" role="menuitem" className="nc-pop-row" onClick={() => { close(); setDraft(title); }}>{t("rename")}</button>
          <button type="button" role="menuitem" className="nc-pop-row" onClick={() => setDeleting("ask")}><span className="nc-bad">{t("delete")}</span></button>
        </div>
      ) : (
        <div role="alertdialog" aria-label={t("delete")} className="nc-pop absolute left-0 top-10 z-50 w-[280px] !p-3 text-[13.5px] fg">
          <p className="m-0">{t("deleteConfirm")}</p>
          {asking?.()}
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" autoFocus className="nc-btn nc-btn-sm" onClick={close}>{t("cancel")}</button>
            <button type="button" className="nc-btn nc-btn-sm !text-[color:var(--nc-bad)]" onClick={() => void onDelete().then((r) => (r === "ok" ? close() : setDeleting(r)))}>{t("delete")}</button>
          </div>
          {deleting !== "ask" && <p className="nc-state mb-0 mt-2" role="status">{deleting === "busy" ? t("busy") : t("failed")}</p>}
        </div>
      ))}
    </div>
  );
}

function WindowButtons({ native, words }: { readonly native: NativeWindow; readonly words: Words }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const look = () => void native.isMaximized().then(setMaximized, () => {});
    look();
    window.addEventListener("resize", look);
    return () => window.removeEventListener("resize", look);
  }, [native]);
  const size = maximized ? words.restore : words.maximize;
  return (
    <div className="ml-2 flex shrink-0 self-stretch">
      <button type="button" className="win-btn" aria-label={words.minimize} title={words.minimize} onClick={() => void native.minimize()}><Minus size={15} /></button>
      <button type="button" className="win-btn" aria-label={size} title={size} onClick={() => void native.toggleMaximize()}>
        {maximized ? <Copy size={13} className="-scale-x-100" /> : <Square size={13} />}
      </button>
      <button type="button" className="win-btn win-btn-close" aria-label={words.close} title={words.close} onClick={() => void native.close()}><X size={16} /></button>
    </div>
  );
}

function ThemeMenu({ words, locale }: { readonly words: Words; readonly locale: string }) {
  const [open, setOpen] = useState(false);
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const chosen = useTheme()?.id ?? null;
  return (
    <div ref={refContenedor} className="relative" onKeyDown={alPulsarTecla}>
      <button ref={refDisparador} type="button" className="bar-btn" aria-haspopup="menu" aria-expanded={open} aria-label={words.theme} title={words.theme} onClick={() => setOpen((o) => !o)}>
        <Palette size={17} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={words.theme}
          className="nice-scroll fixed right-2 top-12 z-50 grid max-h-[min(560px,calc(100vh-60px))] w-[min(360px,calc(100vw-16px))] grid-cols-2 gap-3 overflow-y-auto rounded-[14px] border bd bg-elev p-3 shadow-[0_14px_40px_rgb(0_0_0/0.22)]"
        >
          <Choice id={null} title={words.noTheme} chosen={chosen === null} />
          {THEMES.map((t) => <Choice key={t.id} id={t.id} title={t.titles[locale] ?? t.titles.en ?? t.id} chosen={t.id === chosen} />)}
        </div>
      )}
    </div>
  );
}

function Choice({ id, title, chosen }: { readonly id: string | null; readonly title: string; readonly chosen: boolean }) {
  const [still, setStill] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    if (id) void stillOf(id).then((src) => !gone && setStill(src), () => {});
    return () => {
      gone = true;
    };
  }, [id]);
  return (
    <button type="button" role="menuitemradio" aria-checked={chosen} onClick={() => chooseTheme(id)} className="group rounded-[10px] text-left text-[13px] fg">
      <span className={`mb-1.5 block h-[84px] overflow-hidden rounded-[9px] border bd bg-hover ${chosen ? "outline outline-2 outline-offset-2 outline-[color:var(--fg)]" : ""}`}>
        {still && <img src={still} alt="" draggable={false} className="h-full w-full object-cover" />}
      </span>
      {title}
    </button>
  );
}
