import { Channel, invoke } from "@tauri-apps/api/core";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { useSyncExternalStore } from "react";
import type { Call } from "./folders";

/** `terminal.rs`'s other half: a shell of the person's, painted here. */
interface Shell {
  readonly el: HTMLElement;
  readonly term: Terminal;
  /** As big as its place; the first time, it starts. */
  fit(): void;
}

/** Said to Rust once this much is painted: it stops the program that gets a million ahead. */
const TELL = 100_000;

/** Any colour of the page's, as xterm wants it. */
function solid(color: string): string | undefined {
  const canvas = document.createElement("canvas").getContext("2d");
  if (!canvas) return undefined;
  canvas.fillStyle = color;
  canvas.fillRect(0, 0, 1, 1);
  return `#${[...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

function createShell(id: string, chat: string, failed: string, call: Call, onEnd: () => void): Shell {
  const term = new Terminal({ fontFamily: '"JetBrains Mono", Consolas, monospace', fontSize: 13, lineHeight: 1.2, cursorBlink: true, scrollback: 5000, minimumContrastRatio: 4.5 });
  const fitter = new FitAddon();
  term.loadAddon(fitter);
  const el = document.createElement("div");
  el.className = "h-full";

  // One at a time: two calls on their way at once can arrive in the other order.
  let typed = "";
  let sending = false;
  const send = async () => {
    if (sending) return;
    sending = true;
    while (typed) {
      const text = typed;
      typed = "";
      await invoke("write_terminal", { id, text }).catch(() => {});
    }
    sending = false;
  };
  term.onData((text) => {
    typed += text;
    void send();
  });
  term.onResize(({ cols, rows }) => void invoke("size_terminal", { id, cols, rows }).catch(() => {}));
  term.attachCustomKeyEventHandler((e) => {
    const only = e.ctrlKey && !e.altKey && !e.metaKey;
    if (only && e.code === "Backquote") return false;
    // The browser pastes, and xterm hears it.
    if (only && e.code === "KeyV") return false;
    if (only && e.code === "KeyC" && (e.shiftKey || term.hasSelection())) {
      if (e.type === "keydown") {
        e.preventDefault();
        void navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
      }
      return false;
    }
    return true;
  });

  let painted = 0;
  const output = new Channel<ArrayBuffer>();
  output.onmessage = (bytes) => {
    if (bytes.byteLength === 0) return onEnd();
    term.write(new Uint8Array(bytes), () => {
      painted += bytes.byteLength;
      if (painted < TELL) return;
      void invoke("painted_terminal", { id, bytes: painted }).catch(() => {});
      painted = 0;
    });
  };
  let started = false;
  return {
    el,
    term,
    fit() {
      if (!el.isConnected) return;
      if (!term.element) term.open(el);
      fitter.fit();
      const { color, backgroundColor } = getComputedStyle(el.parentElement!);
      const [fg, bg] = [solid(color), solid(backgroundColor)];
      if (fg && bg) term.options.theme = { foreground: fg, background: bg, cursor: fg, cursorAccent: bg, selectionBackground: `${fg}40` };
      if (started) return;
      started = true;
      call("open_terminal", { id, chat, cols: term.cols, rows: term.rows, output }).catch(() => term.write(failed));
    },
  };
}

/** What the panel shows: the conversation's terminals and the one in front. */
export interface TerminalView {
  readonly tabs: readonly { readonly id: string; readonly n: number }[];
  readonly on: string;
}
interface Group { readonly tabs: Map<string, { readonly n: number; readonly shell: Shell }>; on: string | null; shown: boolean }

/** Each conversation has its own. Out of sight, they go on. */
export function createTerminals(failed: string, call: Call = invoke) {
  const chats = new Map<string, Group>();
  let open: string | null = null;
  let made = 0;
  let view: TerminalView | null = null;
  const listeners = new Set<() => void>();
  const now = () => (open === null ? undefined : chats.get(open));
  const tell = () => {
    const mine = now();
    view = mine?.shown && mine.on !== null ? { on: mine.on, tabs: [...mine.tabs].map(([id, { n }]) => ({ id, n })) } : null;
    for (const l of listeners) l();
  };
  const drop = (group: Group, id: string) => {
    const tab = group.tabs.get(id);
    if (!tab) return;
    tab.shell.term.dispose();
    const at = [...group.tabs.keys()].indexOf(id);
    group.tabs.delete(id);
    if (group.on === id) {
      const left = [...group.tabs.keys()];
      group.on = left[Math.min(at, left.length - 1)] ?? null;
    }
    if (group.on === null) group.shown = false;
    tell();
  };
  const add = () => {
    if (open === null) return;
    const chat = open;
    const group = chats.get(chat) ?? { tabs: new Map(), on: null, shown: true };
    chats.set(chat, group);
    const taken = new Set([...group.tabs.values()].map((t) => t.n));
    let n = 1;
    while (taken.has(n)) n += 1;
    const id = `${chat}/${++made}`;
    group.tabs.set(id, { n, shell: createShell(id, chat, failed, call, () => drop(group, id)) });
    group.on = id;
    group.shown = true;
    tell();
  };
  const close = (group: Group, id: string) => {
    drop(group, id);
    void invoke("close_terminal", { id }).catch(() => {});
  };
  return {
    listen: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
    view: () => view,
    /** How many the open conversation has, also out of sight. */
    count: () => now()?.tabs.size ?? 0,
    open(chat: string) {
      open = chat;
      tell();
    },
    toggle() {
      const mine = now();
      if (!mine || mine.on === null) return add();
      mine.shown = !mine.shown;
      tell();
    },
    add,
    front(id: string) {
      const mine = now();
      if (!mine?.tabs.has(id)) return;
      mine.on = id;
      tell();
    },
    shell: (id: string) => now()?.tabs.get(id)?.shell,
    close(id: string) {
      const mine = now();
      if (mine) close(mine, id);
    },
    /** All of a conversation that is gone. */
    forget(chat: string) {
      const group = chats.get(chat);
      if (!group) return;
      for (const id of [...group.tabs.keys()]) close(group, id);
      chats.delete(chat);
    },
  };
}
export type Terminals = ReturnType<typeof createTerminals>;

const still = () => () => {};
const none = () => null;
export const useTerminals = (terminals: Terminals | undefined) => useSyncExternalStore(terminals?.listen ?? still, terminals?.view ?? none);
