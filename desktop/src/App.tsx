import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NextIntlClientProvider } from "next-intl";
import type { LocalBarProps, LocalGo } from "@/components/workspace-v2/chat/chat-host";
import type { ChatSessionsListProps } from "@/components/workspace-v2/chat/chat-sessions-list";
import { ToastProvider } from "@/components/workspace-v2/toast";
import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import { createBoard, type Agents, type LocalEngine } from "./board";
import type { LocalAgent } from "./claude";
import { EngineContext, FACES, NAMES, type Engine, type Engines } from "./engine";
import type { LenLink, SignedIn } from "./len";
import { LenView, type PageOnBar } from "./len-view";
import { LocalView } from "./local-view";
import { LenSidebar, Sidebar, type AllChats } from "./sidebar";
import type { TeamLink } from "./team";
import { TeamButton, type TeamProject } from "./team-panel";
import { aboutChatGPT, aboutGemini, aboutOpenCode, type DesktopText } from "./text";
import { BarTools, ChatOnBar, TitleBar, type NativeWindow } from "./title-bar";
import { useTheme } from "./themes";

const ENGINE = "len:engine";
/** The chat that was on screen, to begin there the next time. */
const LAST = "len:last-chat";
const EVERY: readonly LocalEngine[] = ["claude", "chatgpt", "gemini", "opencode"];
function lastChat(all: readonly LocalEngine[]): { engine: LocalEngine; id: string } | null {
  try {
    const { engine, id } = JSON.parse(localStorage.getItem(LAST) ?? "{}") as { engine?: LocalEngine; id?: string };
    return engine && all.includes(engine) && typeof id === "string" ? { engine, id } : null;
  } catch {
    return null;
  }
}
const Nothing = () => null;
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

/** One window and everybody the person can talk to in it. */
export function DesktopApp({ agent, chatgpt, gemini, opencode, text, native, len, team }: { agent: LocalAgent; chatgpt?: LocalAgent; gemini?: LocalAgent; opencode?: LocalAgent; text: DesktopText; native?: NativeWindow; len?: LenLink; team?: TeamLink }) {
  const { own, locale, messages, lenMessages } = text;
  const agents = useMemo<Agents>(() => ({ claude: agent, ...(chatgpt ? { chatgpt } : {}), ...(gemini ? { gemini } : {}), ...(opencode ? { opencode } : {}) }), [agent, chatgpt, gemini, opencode]);
  const locals = useMemo(() => EVERY.filter((e) => agents[e]), [agents]);
  const [last] = useState(() => lastChat(locals));
  const [engine, setEngine] = useState<Engine>(() => ([...locals, ...(len ? ["len" as const] : [])]).find((e) => e === localStorage.getItem(ENGINE)) ?? "claude");
  /** Whose chat is on screen or, with Len, was. */
  const [local, setLocal] = useState<LocalEngine>(() => (engine !== "len" ? engine : (last?.engine ?? "claude")));
  // Once visited each stays, out of sight: its turn is followed from its view.
  const [visited, setVisited] = useState<readonly Engine[]>(["claude", engine]);
  const board = useMemo(() => createBoard(agents), [agents]);
  // What each keeps is read at once; what an open view says, once it knows whose they are, is over it.
  useEffect(() => { for (const e of locals) void board.look(e); }, [board, locals]);

  /** Which chat each has open. */
  const open = useRef<Partial<Record<LocalEngine, string>>>({});
  const localRef = useRef(local);
  const remember = useCallback(() => {
    const id = open.current[localRef.current];
    if (id) localStorage.setItem(LAST, JSON.stringify({ engine: localRef.current, id }));
  }, []);
  const choose = useCallback((to: Engine) => {
    localStorage.setItem(ENGINE, to);
    setEngine(to);
    setVisited((v) => (v.includes(to) ? v : [...v, to]));
    if (to === "len") return;
    localRef.current = to;
    setLocal(to);
    remember();
  }, [remember]);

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
  const stay = useCallback(() => { asks.current += 1; wanted.current = null; }, []);
  const [asked, setAsked] = useState<Partial<Record<LocalEngine, number>>>({});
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
    },
  }])) as Record<LocalEngine, { onWent(n: number): void; onSessions(sessions: readonly ChatSessionView[] | null, id: string | null): void }>, [board, choose, remember]);

  const chats = useMemo<AllChats>(() => {
    const chatsOf = (e: LocalEngine) => ((e === "claude" ? text : e === "chatgpt" ? aboutChatGPT(text) : e === "gemini" ? aboutGemini(text) : aboutOpenCode(text)).messages.panelsChat as { chats: { deleteConfirm: string; busy: string } }).chats;
    const again = (e: LocalEngine) => { setAsked((n) => ({ ...n, [e]: (n[e] ?? 0) + 1 })); void board.look(e); };
    return {
      board,
      owners: Object.fromEntries(locals.map((e) => { const Face = FACES[e]; const { deleteConfirm, busy } = chatsOf(e); return [e, { name: NAMES[e], face: <Face size={16} />, deleteConfirm, busy }]; })),
      place: { top: 0, focus: false },
      open: (row) => wish(row.engine, { open: row.id }),
      stay,
      async rename(row, title) {
        await agents[row.engine]?.history?.rename(row.id, title).catch(() => {});
        again(row.engine);
      },
      async remove(row) {
        if (row.working) return "busy";
        const result = (await agents[row.engine]?.history?.remove(row.id).catch(() => "error" as const)) ?? "error";
        if (result !== "ok") return result;
        board.drop(row.engine, row.id);
        // At once, and to the next of all of them: its view would wait for its own list.
        const next = board.rows()[0];
        if (row.engine === localRef.current && open.current[row.engine] === row.id) {
          if (next?.engine !== row.engine) wish(row.engine, "another");
          if (next) wish(next.engine, { open: next.id });
        }
        again(row.engine);
        return "ok";
      },
    };
  }, [agents, board, locals, stay, text, wish]);
  const removeOpen = useCallback(async () => {
    const row = board.rows().find((r) => r.engine === localRef.current && r.id === open.current[r.engine]);
    return row ? chats.remove(row) : ("error" as const);
  }, [board, chats]);

  const engines = useMemo<Engines>(() => ({
    now: engine,
    all: locals,
    words: own.len,
    ...(len ? { toLen: () => { stay(); choose("len"); } } : {}),
    board,
    changes: engine === "len" ? undefined : agents[engine]?.changes,
    reviewWords: own.review,
    open: () => open.current[localRef.current],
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
    giveBack: (to, chat, says) => wish(to, { open: chat, add: says }),
    toChats: () => { stay(); choose(localRef.current); },
    give(to, chat, look) {
      const from = localRef.current;
      if (chat === null || look().begun) return wish(to, "new");
      // A review that hasn't been sent is prepared again for that one, with what it was going to be asked.
      const its = agents[from]?.reviews?.of(chat);
      if (its) {
        const prepare = agents[to]?.review;
        if (its.of === agents[to]?.runtime.kind || !prepare) return wish(to, "new");
        stay();
        const now = asks.current;
        void prepare(its.of, its.id, its.title, look().text).then((begin) => {
          if (asks.current !== now) return;
          // Meanwhile they sent it.
          if (look().begun) return wish(to, "new");
          wish(to, { begin }, () => void tell(from, "another"));
        }, () => { if (asks.current === now) wish(to, "new"); });
        return;
      }
      stay();
      const mine = asks.current;
      void Promise.resolve(agents[to]?.take?.(chat, agents[from]!.runtime.kind)).catch(() => {}).then(() => {
        // Meanwhile they went somewhere else, or sent it.
        if (asks.current !== mine) return;
        const { text, files, images, begun } = look();
        if (begun) return wish(to, "new");
        // How much it asks is each one's: it begins asking for everything.
        agents[to]?.models?.forget(chat);
        wish(to, { begin: { id: chat, draft: text, files, images } }, () => void tell(from, "another"));
      });
    },
  }), [agents, choose, engine, len, locals, own, stay, tell, wish]);
  const withLen = engine === "len";
  const lenVisited = visited.includes("len");
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  useEffect(() => (lenVisited ? len?.onState(setSignedIn) : undefined), [len, lenVisited]);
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
        return el && createPortal(<ChatOnBar {...chat} words={own.window} />, el);
      };
    const All = (props: ChatSessionsListProps) => <Sidebar {...props} all={chats} words={own.window} />;
    const Lens = (props: ChatSessionsListProps) => <LenSidebar {...props} words={own.window} />;
    const Bar = barIn(slot);
    const LocalBar = (chat: LocalBarProps) => <Bar {...chat} {...(chat.onDelete ? { onDelete: removeOpen } : {})} {...(chat.onNewChat ? { onNewChat: () => { stay(); chat.onNewChat!(); } } : {})} />;
    return [{ Bar: LocalBar, Sidebar: All }, { Bar, Sidebar: Lens }, { Bar: Nothing, Sidebar: Nothing }];
  }, [slot, own, chats, removeOpen, stay]);
  const frameOf = (of: Engine) => (engine !== of ? hidden : of === "len" ? lenFrame : frame);
  const others = useMemo(() => [
    { engine: "chatgpt" as const, agent: chatgpt, text: aboutChatGPT(text) },
    { engine: "gemini" as const, agent: gemini, text: aboutGemini(text) },
    { engine: "opencode" as const, agent: opencode, text: aboutOpenCode(text) },
  ], [chatgpt, gemini, opencode, text]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      <EngineContext.Provider value={engines}>
        <div className="workspace-v2 flex h-screen flex-col overflow-hidden bg-app fg" {...(theme ? { "data-scene": theme.window, style: theme.style } : {})}>
          <TitleBar slot={setSlot} tools={setTools} words={own.window} locale={locale} native={native} />
          {withLen && tools && createPortal(<BarTools words={own.window} team={team && teamOf && gemini?.usage && <TeamButton key={teamOf.id} team={team} project={teamOf} usage={gemini.usualUsage ?? gemini.usage} words={own.team} />} project={page && signedIn === "in" ? { shown: pageShown, onToggle: () => setPageShown((s) => !s) } : null} />, tools)}
          <ToastProvider dismissLabel={(messages.common as { close: string }).close}>
            <LocalView agent={agent} text={text} shown={engine === "claude"} theme={theme} frame={frameOf("claude")} tools={tools} go={gos.claude} again={asked.claude ?? 0} {...views.claude} />
            {others.map((o) => o.agent && visited.includes(o.engine) && <LocalView key={o.engine} agent={o.agent} text={o.text} shown={engine === o.engine} theme={theme} frame={frameOf(o.engine)} tools={tools} go={gos[o.engine]} again={asked[o.engine] ?? 0} {...views[o.engine]} />)}
            {len && lenVisited && signedIn && (
              <NextIntlClientProvider locale={locale} messages={lenMessages} timeZone={timeZone}>
                <div data-view="" hidden={!withLen} className={withLen ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
                  <LenView len={len} state={signedIn} words={own.len} locale={locale} theme={theme} frame={frameOf("len")} pageShown={pageShown} onPage={setPage} team={team} teamWords={own.team} onTeam={setTeamOf} />
                </div>
              </NextIntlClientProvider>
            )}
          </ToastProvider>
        </div>
      </EngineContext.Provider>
    </NextIntlClientProvider>
  );
}
