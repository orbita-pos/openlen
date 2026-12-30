import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NextIntlClientProvider } from "next-intl";
import type { LocalBarProps, LocalGo, LocalSend, LocalStart } from "@/components/workspace-v2/chat/chat-host";
import type { ChatSessionsListProps } from "@/components/workspace-v2/chat/chat-sessions-list";
import type { AssistantView } from "@/lib/assistants/view";
import { ToastProvider } from "@/components/workspace-v2/toast";
import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import { useAssistants } from "./assistants";
import { createBoard, type Agents, type LocalEngine } from "./board";
import type { Before, Held, LocalAgent } from "./claude";
import { CopyQuestion } from "./copy-question";
import { ENGINE_OF, EngineContext, FACES, NAMES, type Engine, type Engines } from "./engine";
import type { Browsers } from "./browser";
import type { Family } from "./family";
import type { Resumes } from "./resumes";
import type { Uploads } from "./uploads";
import type { Shelf } from "./shelf";
import { ShelfPanel } from "./shelf-panel";
import type { LenLink, SignedIn } from "./len";
import { HerView, HerWait } from "./her-view";
import { LenView, type PageOnBar } from "./len-view";
import { LocalView } from "./local-view";
import { herOf, type Notices } from "./notices";
import { BringPanel } from "./bring";
import { LenSidebar, Sidebar, type AllChats } from "./sidebar";
import type { TeamLink } from "./team";
import { TeamButton, type TeamProject } from "./team-panel";
import { aboutChatGPT, aboutGemini, aboutLen, aboutOpenCode, type DesktopText } from "./text";
import { BarTools, ChatOnBar, TitleBar, type NativeWindow } from "./title-bar";
import { useTheme } from "./themes";
import { UpdatesContext, type Updates } from "./updates";

const ENGINE = "len:engine";
/** The assistant that was on screen. Then `len:engine` is `len`: a version without them opens Len. */
const HER = "len:her";
/** The chat that was on screen, to begin there the next time. */
const LAST = "len:last-chat";
const EVERY: readonly LocalEngine[] = ["claude", "chatgpt", "gemini", "opencode", "lenLocal"];
function lastChat(all: readonly LocalEngine[]): { engine: LocalEngine; id: string } | null {
  try {
    const { engine, id } = JSON.parse(localStorage.getItem(LAST) ?? "{}") as { engine?: LocalEngine; id?: string };
    return engine && all.includes(engine) && typeof id === "string" ? { engine, id } : null;
  } catch {
    return null;
  }
}
const NOBODY: readonly LocalEngine[] = [];
const NO_HERS: readonly AssistantView[] = [];
const Nothing = () => null;
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

/** One window and everybody the person can talk to in it. */
export function DesktopApp({ agent, chatgpt, gemini, opencode, lenLocal, withheld = NOBODY, text, native, len, team, notices, family, browsers, uploads, shelf, resumes, updates }: { agent: LocalAgent; chatgpt?: LocalAgent; gemini?: LocalAgent; opencode?: LocalAgent; lenLocal?: LocalAgent; withheld?: readonly LocalEngine[]; text: DesktopText; native?: NativeWindow; len?: LenLink; team?: TeamLink; notices?: Notices; family?: Family; browsers?: Browsers; uploads?: Uploads; shelf?: Shelf; resumes?: Resumes; updates?: Updates }) {
  const { own, locale, messages, lenMessages } = text;
  const agents = useMemo<Agents>(() => ({ claude: agent, ...(chatgpt ? { chatgpt } : {}), ...(gemini ? { gemini } : {}), ...(opencode ? { opencode } : {}), ...(lenLocal ? { lenLocal } : {}) }), [agent, chatgpt, gemini, opencode, lenLocal]);
  const locals = useMemo(() => EVERY.filter((e) => agents[e]), [agents]);
  // It begins with who can answer.
  const [last] = useState(() => lastChat(locals.filter((e) => !withheld.includes(e))));
  const [engine, setEngine] = useState<Engine>(() => ([...locals.filter((e) => !withheld.includes(e)), ...(len ? ["len" as const] : [])]).find((e) => e === localStorage.getItem(ENGINE)) ?? "claude");
  /** Whose chat is on screen or, with Len, was. */
  const [local, setLocal] = useState<LocalEngine>(() => (engine !== "len" ? engine : (last?.engine ?? "claude")));
  /** With `engine` in `len`: the assistant on screen, or null for Len. */
  const [her, setHer] = useState<string | null>(() => (engine === "len" ? localStorage.getItem(HER) : null));
  const [hersWorking, setHersWorking] = useState<readonly string[]>([]);
  const herWorks = useCallback((id: string, on: boolean) => setHersWorking((now) => (now.includes(id) === on ? now : on ? [...now, id] : now.filter((x) => x !== id))), []);
  const [hersVisited, setHersVisited] = useState<readonly string[]>(her ? [her] : []);
  // Once visited each stays, out of sight: its turn is followed from its view.
  const [visited, setVisited] = useState<readonly Engine[]>(her ? ["claude"] : ["claude", engine]);
  const board = useMemo(() => createBoard(agents), [agents]);
  // What each keeps is read at once; what an open view says, once it knows whose they are, is over it.
  useEffect(() => { for (const e of locals) void board.look(e); }, [board, locals]);

  /** Which chat each has open. */
  const open = useRef<Partial<Record<LocalEngine, string>>>({});
  const localRef = useRef(local);
  /** Who is in front, Len too. */
  const front = useRef(engine);
  const herRef = useRef(her);
  const remember = useCallback(() => {
    const id = open.current[localRef.current];
    if (id) localStorage.setItem(LAST, JSON.stringify({ engine: localRef.current, id }));
  }, []);
  const choose = useCallback((to: Engine, who: string | null = null) => {
    localStorage.setItem(ENGINE, to);
    if (who) localStorage.setItem(HER, who);
    else localStorage.removeItem(HER);
    front.current = to;
    herRef.current = who;
    setEngine(to);
    setHer(who);
    if (who) setHersVisited((v) => (v.includes(who) ? v : [...v, who]));
    else setVisited((v) => (v.includes(to) ? v : [...v, to]));
    if (to !== "len") {
      localRef.current = to;
      setLocal(to);
      remember();
    }
    notices?.look();
  }, [notices, remember]);

  // One wish at a time: its view comes to the front once the chat is there, and the last click is the one that counts.
  const asks = useRef(0);
  const wanted = useRef<{ readonly n: number; readonly then?: (() => void) | undefined } | null>(null);
  const [gos, setGos] = useState<Partial<Record<LocalEngine, LocalGo>>>(() => (last ? { [last.engine]: { n: 0, to: { open: last.id } } } : {}));
  const tell = useCallback((engine: LocalEngine, to: LocalGo["to"]) => {
    const n = ++asks.current;
    setGos((g) => ({ ...g, [engine]: { n, to } }));
    return n;
  }, []);
  const wish = useCallback((engine: LocalEngine, to: LocalGo["to"], then?: () => void) => {
    wanted.current = { n: tell(engine, to), then };
    setVisited((v) => (v.includes(engine) ? v : [...v, engine]));
  }, [tell]);
  /** What each has to start by itself. Its view is there for it, out of sight, and nothing comes to the front. */
  const [sends, setSends] = useState<Partial<Record<LocalEngine, readonly LocalSend[]>>>({});
  useEffect(() => family?.sends((id, chat) => {
    const of = ENGINE_OF[chat.of];
    setSends((s) => ({ ...s, [of]: [...(s[of] ?? []), { id, chat: chat.id }] }));
    setVisited((v) => (v.includes(of) ? v : [...v, of]));
  }), [family]);
  const stay = useCallback(() => { asks.current += 1; wanted.current = null; }, []);
  /** A new chat, never with one that nobody is offered. */
  const fresh = useCallback((here: () => void) => {
    if (withheld.includes(localRef.current)) return wish("claude", "new");
    stay();
    here();
  }, [stay, wish, withheld]);
  const [asked, setAsked] = useState<Partial<Record<LocalEngine, number>>>({});
  /** What came of a chat is said in the list until it is looked at. */
  const told = useRef(new Set<string>());
  const look = useCallback(() => {
    const of = localRef.current;
    const row = front.current === of && board.rows().find((r) => r.engine === of && r.id === open.current[of]);
    if (!row || row.working || !row.state || row.state === "working") return;
    const key = `${row.id} ${row.lastActiveAt} ${row.state}`;
    if (told.current.has(key)) return;
    told.current.add(key);
    void agents[of]?.seen?.(row.id).then(() => setAsked((n) => ({ ...n, [of]: (n[of] ?? 0) + 1 })), () => {});
  }, [agents, board]);
  const views = useMemo(() => Object.fromEntries(EVERY.map((of) => [of, {
    onWent(n: number) {
      if (wanted.current?.n !== n) return;
      const { then } = wanted.current;
      wanted.current = null;
      choose(of);
      then?.();
    },
    onSessions(sessions: readonly ChatSessionView[] | null, id: string | null) {
      if (sessions) board.heard(of, sessions);
      if (id !== null) open.current[of] = id;
      if (of === localRef.current) remember();
      look();
      notices?.look();
    },
  }])) as Record<LocalEngine, { onWent(n: number): void; onSessions(sessions: readonly ChatSessionView[] | null, id: string | null): void }>, [board, choose, look, notices, remember]);
  useEffect(look, [engine, look]);
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  useEffect(() => len?.onState(setSignedIn), [len]);
  const { list: assistants, failed: herLost, look: lookHers } = useAssistants(signedIn === "in");
  const hers = useRef(assistants);
  hers.current = assistants;
  const toHer = useCallback(async (id: string) => {
    stay();
    const mine = asks.current;
    // One that was just made isn't in the list yet.
    if (!hers.current?.some((a) => a.id === id)) await lookHers();
    // Meanwhile they went somewhere else.
    if (asks.current === mine) choose("len", id);
  }, [choose, lookHers, stay]);
  // Signed out, or it is no longer theirs: Len, who says how to sign in.
  useEffect(() => {
    if (her && signedIn && (signedIn !== "in" || (assistants && !assistants.some((a) => a.id === her)))) choose("len");
  }, [assistants, choose, her, signedIn]);
  useEffect(() => notices?.watch({
    sees: ({ kind, chat }) => document.hasFocus() && (kind === null ? front.current === "len" && herRef.current === herOf({ kind, chat }) : front.current === ENGINE_OF[kind] && open.current[ENGINE_OF[kind]] === chat),
    titleOf: ({ kind, chat }) => (kind === null ? undefined : board.rows().find((r) => r.engine === ENGINE_OF[kind] && r.id === chat)?.title),
    open({ kind, chat }) {
      if (kind === null) { stay(); return choose("len", herOf({ kind, chat })); }
      // It may have been deleted meanwhile: the window is in front, and that is all.
      const row = board.rows().find((r) => r.engine === ENGINE_OF[kind] && r.id === chat);
      if (row) wish(row.engine, { open: chat });
    },
  }), [board, choose, notices, stay, wish]);

  const [bringing, setBringing] = useState(false);
  /** Shows the first of those that came, once the list has it: before that its view wouldn't open it. */
  const brought = useCallback(async (came: readonly { engine: LocalEngine; id: string }[]) => {
    stay();
    const mine = asks.current;
    const engines = new Set(came.map((c) => c.engine));
    setAsked((n) => ({ ...n, ...Object.fromEntries([...engines].map((e) => [e, (n[e] ?? 0) + 1])) }));
    for (const engine of engines) void board.look(engine);
    const { engine, id } = came[0]!;
    const there = () => board.rows().some((r) => r.engine === engine && r.id === id);
    await new Promise<void>((done) => {
      const end = () => { clearTimeout(late); off(); done(); };
      const late = setTimeout(end, 10_000);
      const off = board.listen(() => { if (there()) end(); });
      if (there()) end();
    });
    // Meanwhile they went somewhere else.
    if (asks.current === mine) wish(engine, { open: id });
  }, [board, stay, wish]);

  const [shelved, setShelved] = useState(false);
  const [shelfOpen, setShelfOpen] = useState(false);
  useEffect(() => {
    if (!shelf) return;
    let [here, late] = [true, 0];
    const look = () => void shelf.any().then((any) => { if (here) setShelved(any); });
    // A chat may have made one, or gone with its own.
    const soon = () => { clearTimeout(late); late = window.setTimeout(look, 1_000); };
    look();
    const off = board.listen(soon);
    window.addEventListener("focus", soon);
    return () => { here = false; clearTimeout(late); off(); window.removeEventListener("focus", soon); };
  }, [board, shelf]);

  const chats = useMemo<AllChats>(() => {
    const chatsOf = (e: LocalEngine) => ((e === "claude" ? text : e === "chatgpt" ? aboutChatGPT(text) : e === "gemini" ? aboutGemini(text) : e === "lenLocal" ? aboutLen(text) : aboutOpenCode(text)).messages.panelsChat as { chats: { deleteConfirm: string; busy: string } }).chats;
    const again = (e: LocalEngine) => { setAsked((n) => ({ ...n, [e]: (n[e] ?? 0) + 1 })); void board.look(e); };
    return {
      board,
      owners: Object.fromEntries(locals.map((e) => { const Face = FACES[e]; const { deleteConfirm, busy } = chatsOf(e); const copies = agents[e]?.copies; return [e, { name: NAMES[e], face: <Face size={16} />, deleteConfirm, busy, ...(copies ? { asking: (id: string) => <CopyQuestion key={id} chat={id} copies={copies} words={own.place} /> } : {}) }]; })),
      place: { top: 0, focus: false },
      open: (row) => wish(row.engine, { open: row.id }),
      ...(EVERY.some((e) => agents[e]?.outside) ? { bring: () => setBringing(true) } : {}),
      ...(shelved ? { copies: () => setShelfOpen(true) } : {}),
      fresh,
      async rename(row, title) {
        await agents[row.engine]?.history?.rename(row.id, title).catch(() => {});
        again(row.engine);
      },
      async remove(row) {
        if (row.working) return "busy";
        const result = (await agents[row.engine]?.history?.remove(row.id).catch(() => "error" as const)) ?? "error";
        if (result !== "ok") return result;
        board.drop(row.engine, row.id);
        notices?.gone({ kind: agents[row.engine]!.runtime.kind, chat: row.id });
        // At once, and to the next of all of them: its view would wait for its own list.
        const next = board.rows()[0];
        if (row.engine === localRef.current && open.current[row.engine] === row.id) {
          if (next?.engine !== row.engine) wish(row.engine, "another");
          if (next) wish(next.engine, { open: next.id });
          else if (withheld.includes(row.engine)) wish("claude", "new");
        }
        again(row.engine);
        return "ok";
      },
    };
  }, [agents, board, fresh, locals, notices, own, shelved, text, wish, withheld]);
  const askingOpen = useCallback(() => {
    const id = open.current[localRef.current];
    return id === undefined ? null : chats.owners[localRef.current]?.asking?.(id);
  }, [chats]);
  const removeOpen = useCallback(async () => {
    const row = board.rows().find((r) => r.engine === localRef.current && r.id === open.current[r.engine]);
    return row ? chats.remove(row) : ("error" as const);
  }, [board, chats]);

  /** The last one prepared from each chat for each agent. */
  const passed = useRef(new Map<string, { readonly at: string | undefined; readonly look: Held | undefined; readonly begin: LocalStart }>());
  /** Prepares that chat for another agent and shows it. Nothing is sent. */
  const goOn = useCallback(async (to: LocalEngine, from: LocalEngine, id: string | undefined, look?: Held, then?: () => void, before?: Before) => {
    const prepare = agents[to]?.goOn;
    if (id === undefined || !prepare) throw "stale";
    stay();
    const mine = asks.current;
    const [key, at] = [`${to} ${from} ${id} ${before?.turn ?? ""}`, board.rows().find((r) => r.engine === from && r.id === id)?.lastActiveAt];
    // One that was left without being sent, with nothing new since: that one, as it was left.
    const left = passed.current.get(key);
    const same = left && left.at === at && left.look?.text === look?.text && String(left.look?.files.map((f) => f.url)) === String(look?.files.map((f) => f.url)) && left.look?.images?.length === look?.images?.length;
    if (same && agents[to]!.earlier?.of(left.begin.id)) return wish(to, { begin: left.begin }, then);
    const begin = await prepare(agents[from]!.runtime.kind, id, look, before);
    passed.current.set(key, { at, look, begin });
    // Meanwhile they went somewhere else.
    if (asks.current === mine) wish(to, { begin }, then);
  }, [agents, board, stay, wish]);
  /** OpenLen doesn't give this person Len in their folders: it isn't offered. */
  const [lenOff, setLenOff] = useState(false);
  useEffect(() => lenLocal?.onOff?.(setLenOff), [lenLocal]);
  const offered = useMemo(() => locals.filter((e) => !withheld.includes(e) && (e !== "lenLocal" || !lenOff || engine === e)), [locals, lenOff, engine, withheld]);
  const engines = useMemo<Engines>(() => ({
    now: engine,
    all: offered,
    words: own.len,
    ...(len ? { toLen: () => { stay(); choose("len"); } } : {}),
    hers: assistants ?? NO_HERS,
    her,
    hersWorking,
    toHer: (id) => void toHer(id),
    board,
    changes: engine === "len" ? undefined : agents[engine]?.changes,
    reviewWords: own.review,
    earlierWords: own.earlier,
    prepared: () => agents[localRef.current]?.earlier?.of(open.current[localRef.current] ?? null) != null,
    others(from, chat) {
      // A review isn't given to who made the changes.
      const review = agents[from]?.reviews?.of(chat);
      return offered.filter((e) => e !== from && agents[e]!.goOn && agents[e]!.runtime.kind !== review?.of);
    },
    goOn: (to) => goOn(to, localRef.current, open.current[localRef.current]),
    open: () => open.current[localRef.current],
    async rewind(chat, turn, look, lost, files) {
      const by = localRef.current;
      const agent = agents[by];
      if (!agent?.goOn) throw "stale";
      stay();
      const mine = asks.current;
      const begin = await agent.goOn(agent.runtime.kind, chat, look, { turn, lost });
      if (files.length > 0) await agent.rewinds!.give(chat, turn, begin.id, files);
      // Meanwhile they went somewhere else.
      if (asks.current === mine) wish(by, { begin });
    },
    engineOf: (kind) => locals.find((e) => agents[e]!.runtime.kind === kind),
    async review(by) {
      const [from, id] = [localRef.current, open.current[localRef.current]];
      const prepare = agents[by]?.review;
      if (id === undefined || !prepare) throw "stale";
      stay();
      const mine = asks.current;
      const title = board.rows().find((r) => r.engine === from && r.id === id)?.title ?? "";
      const begin = await prepare(agents[from]!.runtime.kind, id, own.review.title.replace("{title}", () => title), own.review.draft);
      // Meanwhile they went somewhere else.
      if (asks.current === mine) wish(by, { begin });
    },
    openChat: (to, id) => wish(to, { open: id }),
    giveBack: (to, chat, says) => wish(to, { open: chat, add: says }),
    toBox: (chat, { text, files, images }) => wish(localRef.current, { open: chat, add: text, files, images }),
    toChats: () => { stay(); choose(localRef.current); },
    async give(to, chat, look) {
      const from = localRef.current;
      if (chat === null) return wish(to, "new");
      // A last message that got no answer goes along, unless they are writing another.
      const held = () => {
        const { failed, ...box } = look();
        return failed && !box.text.trim() && box.files.length + box.images.length === 0 ? failed : box;
      };
      const { text, files, images } = held();
      const begun = look().begun;
      if (begun) {
        try {
          return await goOn(to, from, chat, { text, files, images, was: look().text });
        } catch (code) {
          // Its agent couldn't even start: there is nothing there to go on from.
          if (code !== "notBegun") throw code;
          if (localRef.current !== from || open.current[from] !== chat) return;
        }
      }
      const sent = () => !begun && look().begun;
      // One that goes on from another and hasn't been sent goes on from that one, with somebody else.
      const source = agents[from]?.earlier?.from(chat);
      if (source) {
        const drop = () => void tell(from, "another");
        if (agents[to]?.runtime.kind === source.of && !source.before) {
          const own = files.filter((f) => !source.files.includes(f.url));
          return wish(to, { open: source.id, add: text === source.draft ? "" : text, instead: source.draft, files: own, images }, drop);
        }
        return goOn(to, ENGINE_OF[source.of], source.id, { text, was: source.draft, files: files.filter((f) => !source.files.includes(f.url)), images }, drop, source.before);
      }
      // A review that hasn't been sent is prepared again for that one, with what it was going to be asked.
      const its = agents[from]?.reviews?.of(chat);
      if (its) {
        const prepare = agents[to]?.review;
        if (its.of === agents[to]?.runtime.kind || !prepare) return wish(to, "new");
        stay();
        const now = asks.current;
        void prepare(its.of, its.id, its.title, text).then((begin) => {
          if (asks.current !== now) return;
          // Meanwhile they sent it.
          if (sent()) return wish(to, "new");
          wish(to, { begin }, () => void tell(from, "another"));
        }, () => { if (asks.current === now) wish(to, "new"); });
        return;
      }
      stay();
      const mine = asks.current;
      void Promise.resolve(agents[to]?.take?.(chat, agents[from]!.runtime.kind)).catch(() => {}).then(() => {
        // Meanwhile they went somewhere else, or sent it.
        if (asks.current !== mine) return;
        const { text, files, images } = held();
        if (sent()) return wish(to, "new");
        // How much it asks is each one's: it begins asking for everything.
        agents[to]?.models?.forget(chat);
        wish(to, { begin: { id: chat, draft: text, files, images } }, () => void tell(from, "another"));
      });
    },
  }), [agents, assistants, board, choose, engine, goOn, her, hersWorking, len, locals, offered, own, stay, tell, toHer, wish]);
  const withLen = engine === "len" && her === null;
  const lenVisited = visited.includes("len");
  const [page, setPage] = useState<PageOnBar>(null);
  const [teamOf, setTeamOf] = useState<TeamProject | null>(null);
  const [pageShown, setPageShown] = useState(true);
  const theme = useTheme();
  // The chat's part of the title bar is drawn by the open conversation, wherever in the tree it is.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [frame, lenFrame, hidden] = useMemo(() => {
    const barIn = (el: HTMLElement | null) =>
      function Bar(chat: LocalBarProps) {
        return el && createPortal(<ChatOnBar {...chat} words={own.window} asking={askingOpen} />, el);
      };
    const All = (props: ChatSessionsListProps) => <Sidebar {...props} all={chats} words={own.window} />;
    const Lens = (props: ChatSessionsListProps) => <LenSidebar {...props} words={own.window} />;
    const Bar = barIn(slot);
    const LocalBar = (chat: LocalBarProps) => <Bar {...chat} {...(chat.onDelete ? { onDelete: removeOpen } : {})} {...(chat.onNewChat ? { onNewChat: () => fresh(chat.onNewChat!) } : {})} />;
    return [{ Bar: LocalBar, Sidebar: All }, { Bar, Sidebar: Lens }, { Bar: Nothing, Sidebar: Nothing }];
  }, [slot, own, chats, askingOpen, removeOpen, fresh]);
  const frameOf = (of: Engine) => (engine !== of || (of === "len" && her) ? hidden : of === "len" ? lenFrame : frame);
  const others = useMemo(() => [
    { engine: "chatgpt" as const, agent: chatgpt, text: aboutChatGPT(text) },
    { engine: "gemini" as const, agent: gemini, text: aboutGemini(text) },
    { engine: "opencode" as const, agent: opencode, text: aboutOpenCode(text) },
    { engine: "lenLocal" as const, agent: lenLocal, text: aboutLen(text) },
  ], [chatgpt, gemini, opencode, lenLocal, text]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      <EngineContext.Provider value={engines}>
      <UpdatesContext.Provider value={updates ?? null}>
        <div className="workspace-v2 flex h-screen flex-col overflow-hidden bg-app fg" {...(theme ? { "data-scene": theme.window, style: theme.style } : {})}>
          <TitleBar slot={setSlot} tools={setTools} words={own.window} locale={locale} native={native} />
          {withLen && tools && createPortal(<BarTools words={own.window} team={team && teamOf && gemini?.usage && <TeamButton key={teamOf.id} team={team} project={teamOf} usage={gemini.usualUsage ?? gemini.usage} words={own.team} />} project={page && signedIn === "in" ? { shown: pageShown, onToggle: () => setPageShown((s) => !s) } : null} />, tools)}
          <ToastProvider dismissLabel={(messages.common as { close: string }).close}>
            <LocalView agent={agent} text={text} shown={engine === "claude"} theme={theme} frame={frameOf("claude")} tools={tools} go={gos.claude} sends={sends.claude} family={family} browsers={browsers} uploads={uploads} resumes={resumes} again={asked.claude ?? 0} {...views.claude} />
            {others.map((o) => o.agent && visited.includes(o.engine) && <LocalView key={o.engine} withheld={withheld.includes(o.engine)} agent={o.agent} text={o.text} shown={engine === o.engine} theme={theme} frame={frameOf(o.engine)} tools={tools} go={gos[o.engine]} sends={sends[o.engine]} family={family} browsers={browsers} uploads={uploads} resumes={resumes} again={asked[o.engine] ?? 0} {...views[o.engine]} />)}
            {bringing && <BringPanel agents={agents} words={own.bring} locale={locale} onBrought={(came) => void brought(came)} onClose={() => setBringing(false)} />}
            {shelf && shelfOpen && (
              <ShelfPanel
                shelf={shelf} words={own.shelf} more={own.place.andMore} locale={locale}
                titleOf={({ of, id }) => board.rows().find((r) => r.id === id && agents[r.engine]?.runtime.kind === of)?.title}
                onCleared={() => { for (const e of locals) agents[e]?.folders?.look(); }}
                onClose={() => { setShelfOpen(false); void shelf.any().then(setShelved); }}
              />
            )}
            {len && lenVisited && signedIn && (
              <NextIntlClientProvider locale={locale} messages={lenMessages} timeZone={timeZone}>
                <div data-view="" hidden={!withLen} className={withLen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                  <LenView len={len} shown={withLen} state={signedIn} words={own.len} locale={locale} theme={theme} frame={frameOf("len")} pageShown={pageShown} onPage={setPage} team={team} teamWords={own.team} onTeam={setTeamOf} onTurn={(how, title) => notices?.lenTurn(how, title, own.notices)} />
                </div>
              </NextIntlClientProvider>
            )}
            {len && signedIn === "in" && (
              <NextIntlClientProvider locale={locale} messages={lenMessages} timeZone={timeZone}>
                {(assistants ?? NO_HERS).filter((a) => hersVisited.includes(a.id)).map((a) => (
                  <div key={a.id} data-view="" hidden={her !== a.id} className={her === a.id ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                    <HerView her={a} len={len} shown={her === a.id} words={own.len} locale={locale} theme={theme} frame={her === a.id ? lenFrame : hidden} onWorking={herWorks} onTurn={(how) => notices?.herTurn(how, a, own.notices)} />
                  </div>
                ))}
              </NextIntlClientProvider>
            )}
            {her && !assistants && signedIn !== "out" && <HerWait failed={herLost} words={own.len} onRetry={() => void lookHers()} />}
          </ToastProvider>
        </div>
      </UpdatesContext.Provider>
      </EngineContext.Provider>
    </NextIntlClientProvider>
  );
}
