import { Channel, invoke } from "@tauri-apps/api/core";
import type { Key, LocalEvent, LocalHistory, LocalPeer, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import type { StoredChatTurn } from "@/lib/projects/types";
import { taskCard } from "@/components/workspace-v2/chat/task-card";
import type { TodoItem } from "@/lib/agent/todo-list";
import { LOCAL_FILE } from "@/lib/projects/chat-files";
import type { Change } from "./changes";
import type { Copies } from "./copies";
import { idOf } from "./files";
import type { Call } from "./folders";
import type { Mode, Pick } from "./models";
import type { TurnNotices } from "./notices";
import type { Place } from "./places";
import type { About, Draft } from "./openlen";
import type { Context } from "./usage";

type End = { kind: "end"; reason: "ok" | "cancelled" | "failed" | "limit"; code: string | null; detail: string | null };
type Asked = Extract<LocalEvent, { kind: "permission" }>;
type NativeEvent =
  | Exclude<LocalEvent, { kind: "end" } | { kind: "permission" } | { kind: "from" }>
  | { kind: "from"; peers: readonly LocalPeer[]; pick: Given }
  | (Asked & { readonly openlen?: About | null; readonly site?: SiteAsk | null })
  | { kind: "project"; draft: Draft }
  | ({ kind: "change" } & Change)
  | { kind: "mode"; mode: Mode }
  | { kind: "retry"; waiting: boolean; at: number | null }
  | ({ kind: "context" } & Context)
  | { kind: "spent"; spent: number; balance: number }
  | End;
/** `browser.rs`'s SiteAsk: where the browser wants to be. `home`: in the person's own network. */
export interface SiteAsk { readonly host: string; readonly home: boolean }
/** `models.rs`'s Pick, as Rust says it. */
export interface Given { readonly model: string | null; readonly effort: string | null; readonly mode: Mode | null }
/** `runs.rs`'s Update: whose it is, its place in the turn and what happened. */
interface Update { readonly key: Key; readonly seq: number; readonly event: NativeEvent }

/** Each of Rust's codes in the reader's language. */
export type Words = Readonly<Record<string, string>> & { readonly unknown: string };
const sayer = (words: Words) => (code: unknown) => (typeof code === "string" && Object.hasOwn(words, code) ? words[code]! : words.unknown);

/** What this app says to an agent is told to the person in their language: `family.rs`'s GoOn. */
const heard = (words: Words, peers: readonly LocalPeer[]) => peers.map((p) => (p.kind === "app" && (p.id === "plan" || p.id === "cut") ? { ...p, text: words[`${p.id}Back`] ?? p.text } : p));

export type Waits = number | null | false;
/** The agent's own words and, where there is something else to try, what. */
const inFull = (words: Words, code: unknown, detail: string) =>
  // Git's: they don't say that nothing was sent.
  code === "notSwitched" || code === "notCopied" ? `${sayer(words)(code)}\n\n${detail}` : code === "agent" && words.tryAnother ? `${detail}\n\n${words.tryAnother}` : detail;

/** What the runtime tells the window besides the conversation, and how it names OpenLen's tools. */
export interface Ears {
  /** Why each turn ended badly, or null. */
  readonly onEnd?: (code: string | null, threadId: string, reason: End["reason"]) => void;
  readonly onProject?: (threadId: string, draft: Draft) => void;
  /** `run`: the turn at work; without it, of turns that were over. */
  readonly onChange?: (threadId: string, changes: readonly Change[], run?: string) => void;
  readonly onMode?: (threadId: string, mode: Mode) => void;
  readonly onContext?: (threadId: string, context: Context) => void;
  /** What that turn has cost so far, in hundredths of a credit, and what is left. */
  readonly onSpent?: (threadId: string, runId: string, spent: number, balance: number) => void;
  /** How to say what a permission can be answered with, by the agent's own names. */
  readonly answers?: Readonly<Record<string, string>>;
  /** What the agent wrote on a button, in the reader's words. */
  readonly reply?: (label: string) => string;
  /** How to ask for the yes to a plan. */
  readonly planned?: string;
  /** The model is busy and is asked again at that time, or at one that isn't known. False once it goes on. */
  readonly onRetry?: (threadId: string, at: Waits) => void;
  readonly label?: (label: string) => string;
  /** What that conversation is answered with. */
  readonly pick?: (threadId: string) => Pick;
  /** What a conversation that went on by itself is answered with. */
  readonly onGiven?: (threadId: string, pick: Given) => void;
  /** On which branch it begins, or in a copy. Null: as its folder is. */
  readonly place?: (threadId: string, text: string) => Place | null;
  /** The first that is heard of a turn that goes on. */
  readonly onHeard?: (threadId: string) => void;
  /** For whoever isn't looking. */
  readonly notices?: TurnNotices | undefined;
  /** How to stop the turn that begins in that chat. */
  readonly onStart?: (threadId: string, stop: () => Promise<void>) => void;
  readonly site?: (site: SiteAsk) => { readonly title: string; readonly detail: string; readonly options: Readonly<Record<string, string>> };
  readonly about?: (about: About) => { readonly title: string; readonly detail: string | null };
}

/** An agent of this computer, run by the app itself. */
export function createClaudeRuntime(words: Words, { onEnd, onProject, onChange, onMode, onContext, onSpent, answers, planned, reply, onRetry, label = (l) => l, about, pick, onGiven, place, onHeard, notices, onStart, site: siteOf }: Ears = {}, call: Call = invoke, kind: LocalRuntime["kind"] = "claude"): LocalRuntime {
  const say = sayer(words);
  return {
    kind,
    start(key, text, files = [], mentions = [], delivery) {
      const queue: LocalEvent[] = [];
      let wake = () => {};
      let next = 0;
      let over = false;
      const push = (event: LocalEvent) => {
        if (over) return;
        over = event.kind === "end";
        queue.push(event);
        wake();
      };
      notices?.began(key.threadId, text);
      const updates = new Channel<Update>();
      updates.onmessage = ({ key: of, seq, event }) => {
        if (of.runId !== key.runId || of.threadId !== key.threadId || seq < next) return;
        next = seq + 1;
        if (seq === 0 && event.kind !== "end") onHeard?.(key.threadId);
        if (event.kind === "project") return onProject?.(key.threadId, event.draft);
        if (event.kind === "change") return onChange?.(key.threadId, [{ id: event.id, edits: event.edits }], key.runId);
        if (event.kind === "mode") return onMode?.(key.threadId, event.mode);
        if (event.kind === "retry") return onRetry?.(key.threadId, event.waiting && event.at);
        if (event.kind === "spent") return onSpent?.(key.threadId, key.runId, event.spent, event.balance);
        if (event.kind === "context") return onContext?.(key.threadId, { used: event.used, size: event.size });
        if (event.kind === "from") {
          if (delivery !== undefined) onGiven?.(key.threadId, event.pick);
          return push({ kind: "from", peers: heard(words, event.peers) });
        }
        if (event.kind === "tool") return push({ ...event, label: label(event.label) });
        if (event.kind === "permission") {
          const { openlen, site, ...asked } = event;
          const its = site && siteOf?.(site);
          const shown = asked.questions ? asked : its
            ? { ...asked, title: its.title, detail: its.detail, options: asked.options.map((o) => ({ ...o, label: its.options[o.id] ?? o.label })) }
            : openlen && about ? { ...asked, ...about(openlen), options: asked.options.map((o) => ({ ...o, label: reply?.(o.label) ?? o.label })) }
            : answers ? { ...asked, ...(planned && asked.options.some((o) => o.id === "plan_edits") ? { title: planned } : {}), options: asked.options.map((o) => ({ ...o, label: answers[o.id] ?? o.label })) }
            : reply ? { ...asked, options: asked.options.map((o) => ({ ...o, label: reply(o.label) })) } : asked;
          notices?.asked(key.threadId, shown.id, shown.title ?? "", !!shown.questions);
          return push(shown);
        }
        if (event.kind === "settled") notices?.settled(key.threadId, event.id);
        if (event.kind !== "end") return push(event);
        const { reason, code, detail } = event;
        onEnd?.(code, key.threadId, reason);
        const message = detail ? inFull(words, code, detail) : say(code);
        if (!over) notices?.ended(key.threadId, reason, message);
        push(reason === "ok" || reason === "cancelled" ? { kind: "end", reason } : { kind: "end", reason, message });
      };
      const at = place?.(key.threadId, text);
      const started = call<void>("start_run", { key, text, ...(at ? { place: at } : {}), ...(pick ? { choice: pick(key.threadId) } : {}), ...(files.length > 0 ? { files: files.map(idOf) } : {}), ...(mentions.length > 0 ? { mentions } : {}), ...(delivery === undefined ? {} : { delivery }), updates }).catch((code: unknown) => {
        // The person wrote first, and it goes with that; or another turn has it.
        if (delivery !== undefined && (code === "stale" || code === "busy")) return push({ kind: "end", reason: "cancelled", nothing: true });
        if (!over) notices?.ended(key.threadId, "failed", say(code));
        push({ kind: "end", reason: "failed", message: say(code) });
      });
      const cancel = async () => {
        // Rust can't stop what it hasn't heard of yet.
        await started;
        await call("cancel_run", { key });
      };
      onStart?.(key.threadId, cancel);
      return {
        events: (async function* () {
          for (;;) {
            const event = queue.shift();
            if (!event) {
              await new Promise<void>((resolve) => { wake = resolve; });
              continue;
            }
            yield event;
            if (event.kind === "end") return;
          }
        })(),
        cancel,
        async add(more, attached, said = []) {
          await started;
          return over ? false : call<boolean>("add_to_run", { key, text: more, files: attached.map(idOf), ...(said.length > 0 ? { mentions: said } : {}) });
        },
        decide: (id, option, answers) => call("decide_permission", { key, id, option, ...(answers ? { answers } : {}) }),
      };
    },
  };
}

/** `history.rs`'s Turn. */
export interface Kept {
  readonly id: string;
  readonly text: string;
  /** What other chats said, that it began with. */
  readonly from?: readonly LocalPeer[];
  /** Said while it worked. */
  readonly added?: readonly string[];
  readonly files?: readonly { readonly name: string; readonly size: number }[];
  readonly answer: string;
  readonly tools: readonly { readonly id: string; readonly label: string; readonly state: "running" | "done" | "failed"; readonly output?: string }[];
  readonly changes?: readonly Change[];
  readonly tasks?: readonly TodoItem[];
  readonly context?: Context | null;
  /** In hundredths of a credit. */
  readonly spent?: number;
  readonly started: number;
  readonly ended: number | null;
  readonly end: { readonly reason: End["reason"]; readonly code: string | null; readonly detail: string | null } | null;
}

/** `commands.rs`'s Listed. */
export interface Listed { readonly id: string; readonly home?: string | null; readonly title: string; readonly active: number; readonly parent?: { readonly id: string } | null; readonly state?: "working" | "done" | "stopped" | null; readonly folder?: string | null }
/** What the list says of a chat's family, and of where it works. */
export const familyOf = ({ parent, state, folder }: Listed) => ({ ...(parent ? { parentId: parent.id } : {}), ...(state ? { state } : {}), ...(folder ? { folder } : {}) });

/** A turn as the panel paints it. `words`: those of the agent that answered it. */
export const restorer = (words: Words, cancelled: string, label: (label: string) => string) => {
  const say = sayer(words);
  return ({ id, text, from = [], added = [], files = [], answer, tools, tasks = [], started, ended, end }: Kept): StoredChatTurn => ({
    id,
    userText: [text, ...added].join("\n↳ "),
    ...(from.length > 0 ? { peerMessages: heard(words, from).map((p) => ({ fromChatId: p.id, fromTitle: p.title, ...(p.kind === "message" ? {} : { kind: p.kind }), text: p.text })) } : {}),
    // Their names are kept, not where they were.
    ...(files.length > 0 ? { attachedFiles: files.map(({ name, size }, i) => ({ url: `${LOCAL_FILE}${id}/${i}`, name, size })) } : {}),
    assistantReasoning: answer,
    appliedAt: ended ?? started,
    ...(ended === null ? {} : { durationMs: ended - started }),
    ...(tools.length + tasks.length === 0
      ? {}
      : {
          actions: [
            ...tools.map((t) => ({ tool: "local", label: label(t.label), status: t.state === "done" ? ("done" as const) : ("error" as const), summary: "", ...(t.output ? { output: t.output } : {}) })),
            ...(tasks.length > 0 ? [taskCard(tasks)] : []),
          ],
        }),
    ...(end?.reason === "ok"
      ? { status: "applied", noDocChange: true }
      : { status: "error", errorText: end === null ? say("interrupted") : end.reason === "cancelled" ? cancelled : end.detail ? inFull(words, end.code, end.detail) : say(end.code) }),
  });
};

/** The conversations Rust keeps on this computer. `note` says whose one is, where that isn't plain. `onList` hears why they can't be listed, or null. */
export function createClaudeHistory(words: Words, cancelled: string, onList: (code: string | null) => void = () => {}, label: (label: string) => string = (l) => l, onChange: Ears["onChange"] = () => {}, call: Call = invoke, onContext: (id: string, context: Context) => void = () => {}, note: (list: readonly Listed[]) => Promise<(chat: Listed) => string | undefined> = async () => () => undefined, copies?: Copies, onSpent: (id: string, turn: string, spent: number) => void = () => {}): LocalHistory {
  const restore = restorer(words, cancelled, label);
  return {
    async list() {
      try {
        const list = await call<Listed[]>("list_threads");
        const noteOf = await note(list);
        onList(null);
        return list.map((t) => {
          const its = noteOf(t);
          return { id: t.id, title: t.title, lastActiveAt: new Date(t.active).toISOString(), ...familyOf(t), ...(its === undefined ? {} : { note: its }) };
        });
      } catch (code) {
        onList(typeof code === "string" ? code : "unknown");
        throw code;
      }
    },
    async read(id) {
      const turns = await call<Kept[]>("read_thread", { id });
      onChange(id, turns.flatMap((t) => t.changes ?? []));
      for (const t of turns) if (t.spent) onSpent(id, t.id, t.spent);
      const last = turns.findLast((t) => t.context)?.context;
      if (last) onContext(id, last);
      return turns.map(restore);
    },
    rename: (id, title) => call("rename_thread", { id, title }),
    remove: (id) => call("delete_thread", { id, ...(copies?.goes(id) ? { copy: true } : {}) }).then(() => "ok" as const, (code) => { copies?.failed(id, code); return code === "busy" ? "busy" : "error"; }),
  };
}
