import { Channel, invoke } from "@tauri-apps/api/core";
import type { LocalStart } from "@/components/workspace-v2/chat/chat-host";
import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import type { LocalFiles, LocalHistory, LocalMenus, LocalRuntime } from "@/components/workspace-v2/chat/runtime/types";
import { createClaudeHistory, createClaudeRuntime, createDelivered, familyOf, restorer, type Listed, type Waits } from "./claude-runtime";
import { createAccounts, type Accounts } from "./accounts";
import { createBoxes } from "./boxes";
import { createChanges, type Changed, type Changes } from "./changes";
import { createNotes, type Notes } from "./notes";
import { keepOff, signInToOpenLen, understood, untold, wasOff, type FolderLen } from "./folder-len";
import { createEarlier, paint, type Earlier, type Part } from "./earlier";
import { createFiles, shownAs, type Shown } from "./files";
import { createClosings, type Closings } from "./closings";
import { createCopies, type Copies } from "./copies";
import { createFolders, type Call, type Folders } from "./folders";
import { canInstall, type Install, type InstallStep } from "./installs";
import { createOutside, type Outside } from "./outside";
import { chosenOf, PLACE_CODES, putPlace } from "./places";
import { createMenus } from "./menus";
import type { LenLink, SignedIn } from "./len";
import { createModels, type Models, type Offer } from "./models";
import type { Notices } from "./notices";
import { createRewinds, type Rewinds } from "./rewinds";
import { createReviews, type Review, type Reviews } from "./reviews";
import { sayAbout, sayStep, type Draft, type LinkState } from "./openlen";
import { sayReply } from "./replies";
import { createSpent, GEMINIS, type Aside } from "./spent";
import { createUnsent } from "./unsent";
import { createTerminals, type Terminals } from "./terminals";
import type { DesktopText } from "./text";
import { createUsage, type Limits, type Usage } from "./usage";

/** What the window needs of an agent that lives on this computer. */
export interface LocalAgent {
  readonly openFolder?: (chat: string | null) => Promise<void>;
  readonly runtime: LocalRuntime;
  readonly history?: LocalHistory;
  readonly menus?: LocalMenus;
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
  /** Hears what there is to say of the account of the chat on screen, or null. */
  onAside?(listener: (aside: Aside | null) => void): () => void;
  /** Prepares a chat that goes on from that one in another account. Sends nothing. Rejects with a code. */
  continueWith?(from: string, account: string | null): Promise<LocalStart>;
  /** The chat on screen. */
  shown?(): string | null;
  /** The chats it keeps, without starting it nor asking whether it can work. */
  kept?(): Promise<readonly ChatSessionView[]>;
  /** Writes down what is in the boxes of its chats. Whether it could. */
  settle?(): Promise<boolean>;
  /** The person has seen what came of that chat. */
  seen?(chat: string): Promise<void>;
  /** A chat that hasn't begun is this one's now, with the folders it had with that other. */
  take?(chat: string, from: LocalRuntime["kind"]): Promise<unknown>;
  /** Which of its chats go on from another and haven't been sent. */
  readonly earlier?: Earlier;
  /** Prepares a chat that goes on from that one of another agent's, with what `look` holds in its box or, without it, the last
      thing that was asked. Sends nothing. Rejects with a code. */
  /** With `before`, only what was said before that message. */
  goOn?(of: LocalRuntime["kind"], from: string, look?: Held, before?: Before): Promise<LocalStart>;
  readonly rewinds?: Rewinds;
  /** Chats whose last turn was cut short. `goOn` rejects with a code. */
  readonly cuts?: { is(chat: string): Promise<boolean>; goOn(chat: string): Promise<void> };
  readonly reviews?: Reviews;
  /** Prepares a chat that reviews what that one of another agent's changed. Sends nothing. Rejects with a code. */
  review?(of: LocalRuntime["kind"], from: string, title: string, draft: string): Promise<LocalStart>;
  /** Hears that the chats have to be asked for again. */
  onChats?(listener: () => void): () => void;
  /** The person's yes to an account that may be charged apart (`paidApart`). */
  acceptBilling?(): Promise<void>;
  /** Hears whether what is in use may be charged apart from their plan. */
  onApart?(listener: (apart: boolean) => void): () => void;
  /** Signs the person in to an agent whose program this app brings. */
  readonly setup?: Setup;
  /** Puts the agent on this computer with its makers' installer. */
  readonly install?: Install;
  /** The chats that the person has with it out of this app. */
  readonly outside?: Outside;
  /** The person's yes to the model of the chat on screen, which spends their balance (`usesBalance`). */
  acceptModel?(): Promise<void>;
  /** Hears that the model of the chat on screen is busy, and when it is asked again. */
  onRetry?(listener: (at: Waits) => void): () => void;
  readonly openlen?: OpenLen;
  /** Only of Len. */
  readonly folderLen?: FolderLen;
  /** Hears whether this person can't use it, and it isn't offered. */
  onOff?(listener: (off: boolean) => void): () => void;
  readonly models?: Models;
  readonly usage?: Usage;
  /** Of the usual account, whichever is chosen: it is the one that Len's team works in. */
  readonly usualUsage?: Usage;
  readonly changes?: Changes;
  readonly notes?: Notes;
  readonly files?: LocalFiles;
  readonly delivered?: ReturnType<typeof createDelivered>;
  readonly folders?: Folders;
  /** The copies its chats work in, for when one is deleted. */
  readonly copies?: Copies;
  /** What is done with one when its chat is done. */
  readonly closings?: Closings;
  readonly terminals?: Terminals;
  /** Ends the turn that chat is in. */
  stop?(chat: string): Promise<void>;
}

/** A message to go back to, and the files of its that only their names are left of. */
export interface Before { readonly turn: string; readonly lost: readonly string[] }
/** `handover.rs`'s and `review.rs`'s, that go with the first message of a chat. */
const GIVEN_WORDS = "conversation.md";
const GIVEN: ReadonlySet<string> = new Set([GIVEN_WORDS, "changes.md"]);

export type Held = Pick<LocalStart, "files" | "images"> & {
  readonly text: string;
  /** What the chat it goes on from has in its box, when it isn't that. */
  readonly was?: string;
};

/** How far connecting it is, and the code of why it wasn't the last time. */
export interface SetupStep {
  readonly on: boolean;
  /** How much of the program has come, while it does. */
  readonly percent: number | null;
  /** What the browser has to show, once it is the person's turn. */
  readonly shows: string | null;
  readonly failed: string | null;
}
const IDLE: SetupStep = { on: false, percent: null, shows: null, failed: null };

/** It goes on whichever chat is on screen. */
export interface Setup {
  start(): Promise<void>;
  cancel(): Promise<void>;
  /** The page of the browser, again. */
  reopen(): Promise<void>;
  onStep(listener: (step: SetupStep) => void): () => void;
  /** Rejects if it couldn't. The chats stay. */
  signOut(): Promise<void>;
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

/** What only OpenLen says of Len, and stays until it says otherwise. */
const STAYS = new Set(["lenOff", "updateApp"]);
/** What the person can solve from the window; the rest is said in the turn itself. */
const SOLVABLE = new Set(["signedOut", "notInstalled", "paidApart", "noSandbox", "notApart"]);
const OF_LEN = new Set([...SOLVABLE, ...STAYS]);

/** The person's Claude Code or, by `kind`, their ChatGPT's or Gemini's agent, OpenCode, which this app brings, or Len, which needs their OpenLen's (`link`). `files`: what is dropped is heard once for both. */
export function createClaude({ own, messages, ends, locale, replies }: DesktopText, files: LocalFiles = createFiles(), kind: LocalRuntime["kind"] = "claude", notices?: Notices, link?: LenLink): LocalAgent {
  const claude = kind === "claude";
  /** What a chat says besides its agent's words. */
  const inChat = { ...own.ends, planBack: own.resume.says, cutBack: own.cut.says };
  const brought = kind === "opencode";
  const len = kind === "len";
  const solvable = len ? OF_LEN : SOLVABLE;
  // Without a name, Rust understands Claude.
  const call: Call = claude ? invoke : (command, args) => invoke(command, { ...args, agent: kind });
  const trouble = told<string | null>(null);
  const apart = told(false);
  const off = told(len && wasOff());
  const broke = told(false);
  const isOff = (now: boolean) => { if (now !== off.get()) { keepOff(now); off.tell(now); } };
  const aside = told<Aside | null>(null);
  /** Why each account can't work. Only what concerns the chat on screen is said. */
  const troubles = new Map<string | null, string>();
  const say = () => {
    const now = troubles.get(whose(open)) ?? null;
    if (now !== trouble.get()) trouble.tell(now);
    const note = spent.of(open) ?? null;
    if (JSON.stringify(note) !== JSON.stringify(aside.get())) aside.tell(note);
  };
  /** Whether the chosen model waits for a yes: said as soon as it is chosen, not once something was written. */
  const look = () => {
    const [model, offer] = [models.of(open), models.offer()];
    const about = troubles.get(null);
    if (!offer || (about !== undefined && about !== "usesBalance" && about !== "noneChosen")) return;
    const now = (code: string | null) => {
      if (code === null) troubles.delete(null);
      else troubles.set(null, code);
      say();
    };
    // It never takes by itself one that spends their balance.
    if (!offer.models.some((m) => m.id === model)) return now("noneChosen");
    void call<null>("check_model", { model }).then(() => null, (code) => code).then((code) => {
      if (models.of(open) === model && (code === null || code === "usesBalance")) now(code);
    });
  };
  const works = () => {
    if (brought) return look();
    if (len) return;
    const id = whose(open);
    void call<boolean>("pays_apart", { account: id }).then((now) => { if (whose(open) === id) apart.tell(now); }, () => {});
  };
  const shown = told<Draft | null>(null);
  const joined = told<LinkState>("none");
  /** Each conversation's project, while the app is open. */
  const drafts = new Map<string, Draft>();
  let open: string | null = null;
  const again = new Set<() => void>();
  const accounts = createAccounts(call, (gone) => {
    gone.forEach(forget);
    usage.settle();
    models.renew();
    say();
    for (const listener of again) listener();
  });
  const whose = (chat: string | null) => accounts.of(chat);
  const states = new Channel<LinkState>();
  states.onmessage = joined.tell;
  // Without it there is only no offer to connect: the conversation goes on.
  void call("watch_openlen", { states }).catch(() => {});
  const label = (step: string) => sayStep(own.openlen, step);
  const cancelled = (messages.panelsChat as { errors: { cancelled: string } }).errors.cancelled;
  const models = createModels(async () => {
    const asked = call<Offer>("read_models");
    if (brought) return asked.catch((code) => { if (code === "signedOut") isOut(); throw code; });
    if (!len) return asked;
    // It is OpenLen who says whether this person has it.
    try {
      const offer = await asked;
      if (STAYS.has(troubles.get(null) ?? "")) { troubles.delete(null); say(); }
      isOff(false);
      return offer;
    } catch (code) {
      if (code === "signedOut") isOff(false);
      if (typeof code === "string" && STAYS.has(code)) {
        troubles.set(null, code);
        isOff(code === "lenOff");
        say();
      }
      throw code;
    }
  }, claude ? "" : `:${kind}`);
  /** Nobody is signed in to the one this app brings: what it offered was that account's. */
  const isOut = () => { troubles.set(null, "signedOut"); models.clear(); say(); };
  const spent = createSpent(accounts, models, () => say(), kind === "gemini" ? GEMINIS : undefined);
  // Another model may have plan left.
  models.listen(() => { say(); if (brought) look(); });
  const menus = createMenus(call, own.commands);
  /** The chats whose model is busy, and until when. */
  const waits = new Map<string, Waits>();
  const waiting = told<Waits>(false);
  const setting = told<SetupStep>(IDLE);
  const installing = told<InstallStep>({ on: false, failed: null });
  const wait = (chat: string, at: Waits) => {
    waits.set(chat, at);
    if (chat === open) waiting.tell(at);
  };
  // A timer may be late after the computer has slept.
  window.addEventListener("focus", () => {
    say();
    // They may come from getting some.
    if (broke.get()) { usage.stale(); usage.look(); }
  });
  const usualUsage = createUsage(() => call<Limits>("read_account_limits", { account: null }));
  const usage = createUsage(async (chat) => {
    const limits = await call<Limits>("read_limits", { chat });
    if (limits?.credits) broke.tell(limits.credits.balance <= 0);
    return limits;
  }, claude || len, whose);
  const changes = createChanges((id) => call<Changed | null | undefined>("read_changes", { id }));
  const notes = createNotes();
  const folders = createFolders(own.plus.trust, call);
  folders.listen(() => {
    const where = open === null ? undefined : folders.of(open);
    if (open !== null && where) menus.at(open, JSON.stringify([where.folder, where.more, where.own]));
  });
  const copies = createCopies(call);
  const unsent = createUnsent(() => { for (const listener of again) listener(); });
  const terminals = createTerminals(own.terminal.failed, call);
  const reviews = createReviews(call);
  const earlier = createEarlier();
  const rewinds = createRewinds(call);
  const boxes = createBoxes(call, (id) => {
    const [its, source, rewound, place] = [notes.of(id), earlier.of(id), rewinds.of(id), folders.of(id)?.begun ? undefined : chosenOf(id)];
    return {
      more: {
        ...(its.length > 0 ? { notes: its } : {}),
        ...(place ? { place } : {}),
        ...(source ? { source: { of: source.of, id: source.id, draft: source.draft, ...(source.before ? { before: source.before } : {}) } } : {}),
        ...(rewound ? { rewound } : {}),
      },
      at: folders.of(id)?.begun ? null : folders.of(id) ?? null,
    };
  }, ({ id, more, review, home, begun }, files) => {
    if (more?.notes) notes.putBack(id, more.notes);
    if (begun) return;
    if (more?.place) putPlace(id, more.place);
    if (home) accounts.give(id, home[0]);
    if (review) reviews.prepared(id, review);
    if (more?.source) earlier.prepared(id, { ...more.source, files: files.filter((f) => GIVEN.has(f.name)).map((f) => f.url) });
    if (more?.rewound) rewinds.prepared(id, more.rewound);
  }, (name) => GIVEN.has(name));
  // Rust keeps where it works with it.
  const aboutOpen = () => { if (open !== null) boxes.look(open); };
  folders.listen(aboutOpen);
  notes.listen(aboutOpen);
  /** How to stop each turn there is. */
  const stops = new Map<string, () => Promise<void>>();
  /** Written to since the app opened. */
  const begun = new Set<string>();
  /** Why the chosen one can't work, when what is kept was listed all the same. */
  let stuck: string | null = null;
  const listing: Call = async <T,>(command: string, args?: Record<string, unknown>) => {
    if (command !== "list_threads") return call<T>(command, args);
    stuck = null;
    try {
      return await call<T>(command, args);
    } catch (code) {
      // Nothing can be sent, but whose they are is known.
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
  const whoseOf = () => {
    const all = accounts.list();
    return ({ home = null }: Listed) => (all.length > 1 ? all.find((a) => a.id === home)?.name ?? own.accounts.usual : undefined);
  };
  const kept = createClaudeHistory(inChat, cancelled, (heard) => {
    const code = heard ?? stuck;
    const chosen = whose(null);
    // Those are only over when OpenLen says so, and its chats can be read meanwhile.
    if (code !== null) troubles.set(chosen, code);
    else if (!STAYS.has(troubles.get(chosen) ?? "")) troubles.delete(chosen);
    if (brought && (code === "signedOut" || code === "notInstalled")) models.clear();
    say();
    recheck();
    if (code !== null) return;
    works();
    models.refresh();
  }, label, changes.add, listing, usage.set, async (list) => {
    await accounts.ready;
    accounts.heard(list);
    usage.settle();
    say();
    return whoseOf();
  }, copies, usage.spend, kind);
  const forget = (id: string) => {
    models.forget(id);
    changes.forget(id);
    notes.forget(id);
    usage.forget(id);
    folders.forget(id);
    copies.forget(id);
    unsent.forget(id);
    reviews.forget(id);
    earlier.forget(id);
    rewinds.forget(id);
    terminals.forget(id);
    menus.forget(id);
    boxes.forget(id);
  };
  /** What was said before that chat; what was changed then counts too. */
  const before = async (id: string) => {
    const parts = (await call<readonly Part[] | undefined>("read_earlier", { id })) ?? [];
    // Two agents may call two steps the same.
    parts.forEach((p, i) => changes.add(id, p.turns.flatMap((t) => t.changes ?? []).map((c) => ({ ...c, id: `${i}:${c.id}` }))));
    return parts;
  };
  const painted = (parts: readonly Part[]) => paint(parts, kind, own.earlier, (of, chat, turn) => restorer({ ...ends[of], planBack: own.resume.says, cutBack: own.cut.says }, cancelled, label, of, chat)(turn));
  /** `id`, which Rust has just prepared to go on from that one, for its box to be filled in. */
  const start = async (id: string, of: LocalRuntime["kind"], from: string, given: readonly Shown[], look?: Held, back?: Before): Promise<LocalStart> => {
    const parts = await before(id);
    const draft = look ? look.text : `${own.accounts.spent.draft}\n\n${parts.at(-1)?.turns.at(-1)?.text ?? ""}`.trim();
    const files = given.map(shownAs).map(({ url, name, size }) => ({ url, name, size }));
    const review = await call<Review | null | undefined>("read_review", { id });
    if (review) reviews.prepared(id, review);
    earlier.prepared(id, { of, id: from, draft: look?.was ?? draft, files: files.map((f) => f.url), ...(back ? { before: back } : {}) });
    if (!look) boxes.filled(id, draft);
    // That message may have carried its own.
    const isGiven = (name: string) => back !== undefined && GIVEN.has(name);
    if (back) rewinds.prepared(id, { kind: of, knows: files.some((f) => f.name === GIVEN_WORDS) ? "reads" : parts.length > 0 ? "itself" : "nothing", lost: back.lost.filter((n) => !isGiven(n)) });
    return { id, draft, files: [...(look?.files ?? []).filter((f) => !isGiven(f.name)), ...files], ...(look?.images ? { images: look.images } : {}), earlier: painted(parts), apart: true };
  };
  const signInTo = async (id: string | null, api = false) => {
    usage.stale();
    usualUsage.stale();
    try {
      await call("sign_in", { api, account: id });
    } catch (code) {
      // Signed in, and there is still something else to solve.
      if (typeof code === "string" && SOLVABLE.has(code)) troubles.set(id, code);
      say();
      throw code;
    }
    troubles.delete(id);
    accounts.renew(id);
    say();
  };
  /** Only where there is somebody to be signed in as. */
  const signing = {
    onAside: aside.listen,
    async continueWith(from: string, account: string | null) {
      const id = crypto.randomUUID();
      const files = await call<Shown[]>("continue_with", { from, id, account });
      accounts.give(id, account);
      return start(id, kind, from, files);
    },
    acceptBilling: async () => {
      await call("accept_billing", { account: whose(open) });
      troubles.delete(whose(open));
      say();
    },
    signIn: (api: boolean) => signInTo(whose(open), api),
    accounts,
    isUsual: () => whose(open) === null,
    signInTo: async (id: string | null) => {
      await signInTo(id);
      for (const listener of again) listener();
      accounts.look();
    },
    cancelSignIn: () => call<void>("cancel_sign_in"),
  };
  const listAgain = () => { for (const listener of again) listener(); };
  const ofLen = link && {
    async signIn() {
      await signInToOpenLen(link, locale);
      troubles.delete(null);
      say();
    },
    cancelSignIn: () => link.cancel(),
    onOff: off.listen,
    folderLen: { onBroke: broke.listen, plans: () => link.open(`/${locale}/pricing`), untold, understood },
  };
  if (len) {
    // They may sign in, or out, among their pages.
    let was: SignedIn | null = null;
    link?.onState((state) => {
      if (state !== "in" && state !== "out") return;
      const first = was === null;
      if (state === was) return;
      was = state;
      if (state === "in") models.renew();
      if (first) return;
      troubles.delete(null);
      broke.tell(false);
      usage.stale();
      say();
      listAgain();
    });
  }
  return {
    openFolder: (id) => call("open_folder", { id }),
    models,
    usage,
    usualUsage,
    changes,
    notes,
    files,
    folders,
    menus,
    copies,
    closings: createClosings(call),
    terminals,
    earlier,
    stop: async (id) => stops.get(id)?.(),
    rewinds,
    cuts: {
      is: (id) => call<boolean>("was_cut", { id }),
      goOn: (id) => call<void>("go_on", { id, choice: models.pickOf(id) }),
    },
    async goOn(of, from, look, before) {
      const id = crypto.randomUUID();
      return start(id, of, from, await call<Shown[]>("go_on_chat", { of, from, id, ...(before ? { before: before.turn } : {}) }), look, before);
    },
    delivered: createDelivered(own.delivered),
    runtime: createClaudeRuntime(inChat, {
      onStart: (threadId, stop) => void stops.set(threadId, stop),
      site: ({ host, home }) => ({ title: own.browser.wants.replace("{host}", () => host), detail: home ? own.browser.wantsHome : own.browser.wantsWhy, options: { yes: own.browser.allow, no: own.browser.refuse } }),
      onEnd(code, threadId, reason) {
        stops.delete(threadId);
        changes.ended(threadId);
        wait(threadId, false);
        folders.went(threadId, code !== null && PLACE_CODES.has(code));
        // What was stopped was stopped by them.
        if (reason === "ok" || reason === "cancelled") unsent.drop(threadId);
        folders.look();
        menus.stale(threadId);
        usage.stale();
        usualUsage.stale();
        if (code === "spent" && len) broke.tell(true);
        if (code === "lenOff") isOff(true);
        if (code !== null && solvable.has(code)) troubles.set(whose(threadId), code);
        else if (code === null) troubles.delete(whose(threadId));
        say();
        if (code === null) works();
        // It may have been signed out from elsewhere.
        else if (brought && code === "agent") models.renew();
        if (reason === "ok") spent.went(threadId);
        else if (code !== null && !len) void spent.failed(threadId, code);
      },
      onProject(threadId, draft) {
        drafts.set(threadId, draft);
        if (threadId === open) shown.tell(draft);
      },
      label,
      pick(threadId) {
        begun.add(threadId);
        reviews.sent(threadId);
        earlier.sent(threadId);
        rewinds.sent(threadId);
        return models.use(threadId);
      },
      place(threadId, text) {
        const place = folders.use(threadId);
        const where = folders.of(threadId);
        if (place) unsent.add(threadId, text, where?.own ? undefined : where?.copy ?? where?.folder);
        return place;
      },
      onGiven: models.given,
      onHeard(threadId) {
        // It is already where it was to work, and written down.
        if (folders.isGoing(threadId) && threadId === folders.shown()) folders.look();
        unsent.drop(threadId);
      },
      onChange: changes.add,
      onMode: models.setMode,
      onContext: usage.set,
      ...(len ? { answers: own.folderLen.answers, planned: own.folderLen.plan } : {}),
      reply: (label) => sayReply(replies, label),
      onSpent(threadId, runId, cost, balance) {
        usage.spend(threadId, runId, cost, balance);
        broke.tell(balance <= 0);
      },
      onRetry: wait,
      about: (about) => sayAbout(own.openlen, about),
      notices: notices?.of(kind, own.notices),
    }, call, kind),
    history: {
      ...kept,
      list: async () => {
        const list = await kept.list();
        await boxes.ready;
        return unsent.with(boxes.with(list));
      },
      async read(id) {
        await boxes.ready;
        return boxes.fresh(id) ? [] : kept.read(id);
      },
      box: boxes.of,
      keepBox: boxes.keep,
      earlier: async (id) => painted(await before(id)),
      async rename(id, title) {
        if (boxes.fresh(id)) boxes.rename(id, title);
        else if (unsent.has(id)) unsent.rename(id, title);
        else await kept.rename(id, title);
      },
      async remove(id) {
        const result = unsent.has(id) || boxes.fresh(id) ? "ok" : await kept.remove(id);
        if (result === "ok") forget(id);
        return result;
      },
      onOpen(id) {
        // A new conversation left without a word is gone, and nobody could go back to its terminal.
        if (open !== null && open !== id && !begun.has(open) && !folders.of(open)?.begun) terminals.forget(open);
        open = id;
        waiting.tell(waits.get(id) ?? false);
        usage.open(id);
        say();
        works();
        terminals.open(id);
        changes.open(id);
        folders.open(id);
        reviews.open(id);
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
    // Theirs can't sign in to it from here.
    ...(kind === "gemini" || brought || len ? {} : { openlen: {
      onProject: shown.listen,
      onLink: joined.listen,
      connect: () => call("connect_openlen"),
      skip: () => call("skip_openlen"),
    } }),
    async kept() {
      const list = await call<readonly Listed[]>("list_kept_threads");
      await accounts.ready;
      const noteOf = whoseOf();
      const chats = list.map((t) => { const note = noteOf(t); return { id: t.id, title: t.title, lastActiveAt: new Date(t.active).toISOString(), working: false, ...familyOf(t), ...(note === undefined ? {} : { note }) }; });
      await boxes.ready;
      return boxes.with(chats).map((c) => ({ ...c, working: false }));
    },
    settle: boxes.settle,
    reviews,
    async review(of, from, title, draft) {
      const id = crypto.randomUUID();
      const { url, name, size } = shownAs(await call<Shown>("review_chat", { of, from, id, title }));
      reviews.prepared(id, { of, id: from, title });
      if (draft === own.review.draft) boxes.filled(id, draft);
      return { id, draft, files: [{ url, name, size }], apart: true };
    },
    seen: (id) => call("see_child", { id }),
    take: (id, from) => call("carry_folders", { id, from }),
    onTrouble: trouble.listen,
    onApart: apart.listen,
    shown: () => open,
    ...(canInstall(kind) ? {
      install: {
        async start() {
          installing.tell({ on: true, failed: null });
          try {
            await call("install_agent");
          } catch (code) {
            return installing.tell({ on: false, failed: code === "cancelled" ? null : String(code) });
          }
          installing.tell({ on: false, failed: null });
          for (const [account, code] of troubles) if (code === "notInstalled") troubles.delete(account);
          models.renew();
          say();
          for (const listener of again) listener();
        },
        cancel: () => call<void>("cancel_install"),
        onStep: installing.listen,
      },
    } : {}),
    // The others keep theirs of this app and those of the terminal apart.
    ...(claude || kind === "codex" ? { outside: createOutside(call) } : {}),
    ...(brought ? {
      onRetry: waiting.listen,
      setup: {
        async start() {
          const steps = new Channel<{ done: number; all: number } | { code: string }>();
          steps.onmessage = (step) => setting.tell("code" in step ? { ...IDLE, on: true, shows: step.code } : { ...IDLE, on: true, percent: Math.floor((step.done / step.all) * 100) });
          setting.tell({ ...IDLE, on: true });
          try {
            await call("connect_opencode", { steps });
          } catch (code) {
            return setting.tell({ ...IDLE, failed: code === "cancelled" ? null : String(code) });
          }
          setting.tell(IDLE);
          troubles.delete(null);
          models.renew();
          say();
          for (const listener of again) listener();
        },
        cancel: () => call<void>("cancel_opencode"),
        reopen: () => call<void>("reopen_opencode"),
        onStep: setting.listen,
        signOut: async () => { await call("disconnect_opencode"); isOut(); },
      },
      acceptModel: async () => {
        const model = models.of(open);
        if (model !== null) await call("accept_model", { model });
        if (troubles.get(null) === "usesBalance") troubles.delete(null);
        say();
      },
    } : len ? ofLen : signing),
    onChats: (listener) => { again.add(listener); return () => void again.delete(listener); },
  };
}
