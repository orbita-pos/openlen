import { Channel, invoke } from "@tauri-apps/api/core";
import type { LocalFiles, LocalHistory, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { createClaudeHistory, createClaudeRuntime } from "./claude-runtime";
import { createAccounts, type Accounts } from "./accounts";
import { createChanges, type Changes } from "./changes";
import { createFiles } from "./files";
import { createFolders, type Call, type Folders } from "./folders";
import { createModels, type Models, type Offer } from "./models";
import { sayAbout, sayStep, type Draft, type LinkState } from "./openlen";
import { createTerminals, type Terminals } from "./terminals";
import type { DesktopText } from "./text";
import { createUsage, type Limits, type Usage } from "./usage";

/** What the window needs of an agent that lives on this computer. */
export interface LocalAgent {
  readonly openFolder?: (chat: string | null) => Promise<void>;
  readonly runtime: LocalRuntime;
  readonly history?: LocalHistory;
  /** Hears the code that keeps the agent from working, or null once it can. Returns how to stop listening. */
  onTrouble?(listener: (code: string | null) => void): () => void;
  /** With the person's plan or, `api`, with Anthropic's Console. Rejects with a code. */
  signIn?(api: boolean): Promise<void>;
  cancelSignIn?(): Promise<void>;
  /** Theirs of this agent, where the app can keep more than one. */
  readonly accounts?: Accounts;
  /** Signs in in that one of them. */
  signInTo?(id: string | null): Promise<void>;
  /** Whether what doesn't work is the account the agent uses by itself: the only one that can go with an API key. */
  isUsual?(): boolean;
  /** Hears that the chats have to be asked for again. */
  onChats?(listener: () => void): () => void;
  /** The person's yes to an account that may be charged apart (`paidApart`). */
  acceptBilling?(): Promise<void>;
  /** Hears whether what is in use may be charged apart from their plan. */
  onApart?(listener: (apart: boolean) => void): () => void;
  readonly openlen?: OpenLen;
  readonly models?: Models;
  readonly usage?: Usage;
  readonly changes?: Changes;
  readonly files?: LocalFiles;
  readonly folders?: Folders;
  readonly terminals?: Terminals;
}

/** The person's OpenLen, as far as the agent's tools have shown it. */
export interface OpenLen {
  /** Hears the project of the conversation on screen, or null. */
  onProject(listener: (draft: Draft | null) => void): () => void;
  /** Hears whether OpenLen waits for the person to sign in. */
  onLink(listener: (state: LinkState) => void): () => void;
  /** Opens OpenLen's sign-in in the browser. */
  connect(): Promise<void>;
  skip(): Promise<void>;
}

/** One value and who wants to know it. */
function told<T>(first: T) {
  const listeners = new Set<(value: T) => void>();
  let now = first;
  return {
    get: () => now,
    tell(value: T) {
      now = value;
      for (const listener of listeners) listener(value);
    },
    listen(listener: (value: T) => void) {
      listeners.add(listener);
      listener(now);
      return () => void listeners.delete(listener);
    },
  };
}

/** What the person can solve from the window; the rest is said in the turn itself. */
const SOLVABLE = new Set(["signedOut", "notInstalled", "paidApart"]);

/** The person's Claude Code or, by `kind`, their ChatGPT's or Gemini's agent. `files`: what is dropped is heard once for both. */
export function createClaude({ own, messages }: DesktopText, files: LocalFiles = createFiles(), kind: LocalRuntime["kind"] = "claude"): LocalAgent {
  const claude = kind === "claude";
  // Without a name, Rust understands Claude.
  const call: Call = claude ? invoke : (command, args) => invoke(command, { ...args, agent: kind });
  const trouble = told<string | null>(null);
  const apart = told(false);
  /** Why each account can't work. Only what concerns the chat on screen is said. */
  const troubles = new Map<string | null, string>();
  const say = () => {
    const now = troubles.get(whose(open)) ?? null;
    if (now !== trouble.get()) trouble.tell(now);
  };
  const works = () => {
    const id = whose(open);
    void call<boolean>("pays_apart", accounts ? { account: id } : undefined).then((now) => { if (whose(open) === id) apart.tell(now); }, () => {});
  };
  const shown = told<Draft | null>(null);
  const link = told<LinkState>("none");
  /** Each conversation's project, while the app is open. */
  const drafts = new Map<string, Draft>();
  let open: string | null = null;
  const again = new Set<() => void>();
  const accounts = claude ? createAccounts(call, (gone) => {
    gone.forEach(forget);
    usage.settle();
    models.renew();
    say();
    for (const listener of again) listener();
  }) : null;
  const whose = (chat: string | null) => accounts?.of(chat) ?? null;
  const states = new Channel<LinkState>();
  states.onmessage = link.tell;
  // Without it there is only no offer to connect: the conversation goes on.
  void call("watch_openlen", { states }).catch(() => {});
  const label = (step: string) => sayStep(own.openlen, step);
  const cancelled = (messages.panelsChat as { errors: { cancelled: string } }).errors.cancelled;
  const models = createModels(() => call<Offer>("read_models"), claude ? "" : `:${kind}`);
  const usage = createUsage((chat) => call<Limits>("read_limits", accounts ? { chat } : undefined), claude, whose);
  const changes = createChanges();
  const folders = createFolders(own.plus.trust, call);
  const terminals = createTerminals(own.terminal.failed, call);
  /** Written to since the app opened. */
  const begun = new Set<string>();
  /** Why the chosen one can't work, when the chats of the others were listed all the same. */
  let stuck: string | null = null;
  const listing: Call = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (!accounts || command !== "list_threads") return call<T>(command, args);
    stuck = null;
    try {
      return await call<T>(command, args);
    } catch (code) {
      await accounts.ready;
      if (accounts.list().length < 2) throw code;
      stuck = typeof code === "string" ? code : "unknown";
      return call<T>("list_kept_threads");
    }
  };
  /** The list only asks for the chosen one: another, on screen and with something to solve, is looked at apart. */
  const recheck = () => {
    const id = whose(open);
    if (id === whose(null) || !troubles.has(id)) return;
    void call("check_account", { account: id }).then(() => void troubles.delete(id), (code) => void (typeof code === "string" && troubles.set(id, code))).then(say);
  };
  const kept = createClaudeHistory(own.ends, cancelled, (heard) => {
    const code = heard ?? stuck;
    const chosen = whose(null);
    if (code === null) troubles.delete(chosen);
    else troubles.set(chosen, code);
    say();
    recheck();
    if (code !== null) return;
    works();
    models.refresh();
  }, label, changes.add, listing, usage.set, async (list) => {
    await accounts?.ready;
    accounts?.heard(list);
    usage.settle();
    say();
    const all = accounts?.list() ?? [];
    return ({ home = null }) => (all.length > 1 ? all.find((a) => a.id === home)?.name ?? own.accounts.usual : undefined);
  });
  const forget = (id: string) => {
    models.forget(id);
    changes.forget(id);
    usage.forget(id);
    folders.forget(id);
    terminals.forget(id);
  };
  const signInTo = async (id: string | null, api = false) => {
    usage.stale();
    try {
      await call("sign_in", accounts ? { api, account: id } : { api });
    } catch (code) {
      // Signed in, and there is still something else to solve.
      if (accounts && typeof code === "string" && SOLVABLE.has(code)) troubles.set(id, code);
      say();
      throw code;
    }
    troubles.delete(id);
    accounts?.renew(id);
    say();
  };
  return {
    openFolder: (id) => call("open_folder", { id }),
    models,
    usage,
    changes,
    files,
    folders,
    terminals,
    runtime: createClaudeRuntime(own.ends, {
      onEnd(code, threadId) {
        folders.look();
        usage.stale();
        if (code === null) works();
        if (code !== null && SOLVABLE.has(code)) troubles.set(whose(threadId), code);
        else if (code === null) troubles.delete(whose(threadId));
        say();
      },
      onProject(threadId, draft) {
        drafts.set(threadId, draft);
        if (threadId === open) shown.tell(draft);
      },
      label,
      pick(threadId) {
        begun.add(threadId);
        return models.use(threadId);
      },
      onChange: changes.add,
      onMode: models.setMode,
      onContext: usage.set,
      about: (about) => sayAbout(own.openlen, about),
    }, call, kind),
    history: {
      ...kept,
      async remove(id) {
        const result = await kept.remove(id);
        if (result === "ok") forget(id);
        return result;
      },
      onOpen(id) {
        // A new conversation left without a word is gone, and nobody could go back to its terminal.
        if (open !== null && open !== id && !begun.has(open) && !folders.of(open)?.begun) terminals.forget(open);
        open = id;
        usage.open(id);
        say();
        if (accounts) works();
        terminals.open(id);
        changes.open(id);
        folders.open(id);
        shown.tell(drafts.get(id) ?? null);
        if (drafts.has(id)) return;
        call<Pick<Draft, "id" | "title" | "editor"> | null>("read_project", { id }).then(
          (project) => {
            if (!project || drafts.has(id)) return;
            const draft: Draft = { ...project, state: "open", capture: null, note: null, link: null };
            drafts.set(id, draft);
            if (open === id) shown.tell(draft);
          },
          () => {},
        );
      },
    },
    // Gemini's agent can't sign in to it from here.
    ...(kind === "gemini" ? {} : { openlen: {
      onProject: shown.listen,
      onLink: link.listen,
      connect: () => call("connect_openlen"),
      skip: () => call("skip_openlen"),
    } }),
    onTrouble: trouble.listen,
    onApart: apart.listen,
    acceptBilling: async () => {
      await call("accept_billing", accounts ? { account: whose(open) } : undefined);
      troubles.delete(whose(open));
      say();
    },
    signIn: (api) => signInTo(whose(open), api),
    ...(accounts ? { accounts, isUsual: () => whose(open) === null } : {}),
    signInTo: async (id) => {
      await signInTo(id);
      for (const listener of again) listener();
      accounts?.look();
    },
    onChats: (listener) => { again.add(listener); return () => void again.delete(listener); },
    cancelSignIn: () => call("cancel_sign_in"),
  };
}
