import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { NextIntlClientProvider } from "next-intl";
import { ChatHostProvider, type ChatHost, type LocalAfterProps, type LocalBelowProps, type LocalCutProps, type LocalGo, type LocalPlusProps, type LocalRewindProps, type LocalSend } from "@/components/workspace-v2/chat/chat-host";
import type { ChatSessionView } from "@/components/workspace-v2/chat/use-chat-sessions";
import { ChatPanelView } from "@/components/workspace-v2/chat/chat-panel-view";
import { AccountsContext } from "./accounts-menu";
import type { Row } from "./board";
import type { LocalAgent } from "./claude";
import type { Draft, LinkState } from "./openlen";
import { Notice } from "./notice";
import { canInstall, InstallNotice } from "./installs";
import { ConnectOpenLen, ProjectPreview } from "./project-preview";
import { useChanges, useKnown, useScope, within } from "./changes";
import { textOf, useNotes } from "./notes";
import { ChangesPanel } from "./changes-panel";
import { CopyClose } from "./copy-close";
import { BelowBox } from "./below-box";
import { EarlierNote, useEarlier } from "./earlier";
import { RewindButton, RewindNote } from "./rewind";
import { ENGINE_OF, EngineContext, EnginePicker, FACES } from "./engine";
import { GiveBack, ReviewNote } from "./review";
import { createWork, PanelBackProvider, PanelButton, PanelHome, type Tool } from "./side-panel";
import { useReview } from "./reviews";
import { isBlank, sayTaken, useBrowser, type Browsers } from "./browser";
import { shownAs } from "./files";
import { BrowserPanel } from "./browser-panel";
import type { Family } from "./family";
import { Proposals } from "./proposals";
import { UploadCards } from "./upload-card";
import type { Uploads } from "./uploads";
import { PlusMenu } from "./plus-menu";
import { Connect, SPENDING, UsesBalance } from "./connect";
import { Scene } from "./scene";
import type { Aside } from "./spent";
import { CutShort } from "./cut-short";
import { ResumeNotice } from "./resume-notice";
import { useResume, type Resumes } from "./resumes";
import { SpentNotice } from "./spent-notice";
import type { DesktopText } from "./text";
import type { ChatFrame } from "./chat-frame";
import { TerminalPanel } from "./terminal-panel";
import { useTerminals } from "./terminals";
import type { useTheme } from "./themes";
import { Trouble } from "./trouble";
import { resetOf } from "./usage-menu";
import type { Waits } from "./claude-runtime";

const noPage = () => {};
const isWide = () => window.innerWidth >= 900;
const onWide = (listener: () => void) => { window.addEventListener("resize", listener); return () => window.removeEventListener("resize", listener); };
const still = () => () => {};
const NONE: readonly Row[] = [];
const none = () => NONE;
const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

/** One line over the chat, and what can be done about it. */
function Note({ face, says, action, onAction }: { readonly face: (typeof FACES)[keyof typeof FACES]; readonly says: string; readonly action?: string; readonly onAction?: () => Promise<void> }) {
  return (
    <div className="nc shrink-0 px-4 py-2" data-note="">
      <Notice face={face} actions={onAction && <button type="button" className="nc-btn nc-btn-sm nc-btn-primary" onClick={() => void onAction()}>{action}</button>}>{says}</Notice>
    </div>
  );
}
function busyUntil(at: number | null, words: DesktopText["own"]["connect"], locale: string) {
  const when = at === null ? null : resetOf(at / 1000, locale);
  return when ? words.busyUntil.replace("{when}", () => when) : words.busy;
}

/** The web's chat panel with an agent of this computer behind it. Out of sight it goes on: its turn is followed from here. */
export function LocalView({ agent, withheld = false, text, shown, theme, frame, tools, go, sends, family, browsers, uploads, resumes, onWent, onSessions, again = 0 }: {
  readonly agent: LocalAgent;
  /** Nobody is offered it: its chats are only read. */
  readonly withheld?: boolean;
  /** Its own: it speaks of this agent. */
  readonly text: DesktopText;
  readonly shown: boolean;
  readonly theme: ReturnType<typeof useTheme>;
  readonly frame: ChatFrame;
  /** Where the bar's buttons go. */
  readonly tools: HTMLElement | null;
  /** Which chat it is to have on screen. */
  readonly go?: LocalGo | undefined;
  /** What starts by itself in its chats. */
  readonly sends?: readonly LocalSend[] | undefined;
  readonly family?: Family | undefined;
  readonly browsers?: Browsers | undefined;
  readonly uploads?: Uploads | undefined;
  readonly resumes?: Resumes | undefined;
  readonly onWent?: (n: number) => void;
  readonly onSessions?: (sessions: readonly ChatSessionView[] | null, open: string | null) => void;
  /** Another number: one of its chats was changed from outside, and they are asked for again. */
  readonly again?: number;
}) {
  const { own, locale, messages } = text;
  const { runtime } = agent;
  const { kind } = runtime;
  const Face = FACES[ENGINE_OF[kind]];
  const engines = useContext(EngineContext);
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => agent.onTrouble?.(setTrouble), [agent]);
  const [apart, setApart] = useState(false);
  useEffect(() => agent.onApart?.(setApart), [agent]);
  const [aside, setAside] = useState<Aside | null>(null);
  useEffect(() => agent.onAside?.(setAside), [agent]);
  const { folderLen } = agent;
  const [broke, setBroke] = useState(false);
  useEffect(() => folderLen?.onBroke(setBroke), [folderLen]);
  const [untold, setUntold] = useState(() => folderLen?.untold() === true);
  const [waits, setWaits] = useState<Waits>(false);
  useEffect(() => agent.onRetry?.(setWaits), [agent]);
  const { openlen } = agent;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [link, setLink] = useState<LinkState>("none");
  const [say, setSay] = useState<string | null>(null);
  useEffect(() => openlen?.onProject(setDraft), [openlen]);
  useEffect(() => openlen?.onLink(setLink), [openlen]);
  const files = useChanges(agent.changes);
  const scope = useScope(agent.changes);
  const known = useKnown(agent.changes);
  const { terminals } = agent;
  const terminal = useTerminals(terminals);
  useEffect(() => {
    if (!terminals || !shown) return;
    // The key under Escape, whatever the keyboard has on it.
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Backquote" || !e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      e.preventDefault();
      terminals.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [terminals, shown]);
  // Another program may have changed the branch meanwhile.
  const { folders } = agent;
  useEffect(() => {
    if (!folders || !shown) return;
    window.addEventListener("focus", folders.look);
    return () => window.removeEventListener("focus", folders.look);
  }, [folders, shown]);
  // One at a time beside the chat.
  const [side, setSide] = useState<"home" | "project" | "changes" | null>("project");
  /** The chat on screen, for what is said over it. */
  const [chat, setChat] = useState<string | null>(null);
  const tab = useBrowser(browsers, kind, chat);
  const resume = useResume(resumes, kind, chat);
  const { models: choosing } = agent;
  useEffect(() => {
    if (!resumes || !choosing) return;
    const check = () => resumes.check(kind, choosing);
    check();
    return choosing.listen(check);
  }, [resumes, choosing, kind]);
  const said = useNotes(agent.notes, chat);
  const place = agent.folders?.of(chat);
  const at = place && !place.own ? place.folder : null;
  const toBox = () => {
    if (chat === null || !engines) return;
    engines.toBox(chat, { text: textOf(said, own.changes.note, (path) => within(path, at)), files: [], images: [] });
    agent.notes?.forget(chat);
  };
  const surfs = !terminal && tab.shown;
  const surf = (on: boolean) => { if (chat !== null) browsers?.show(kind, chat, on); };
  const now: Tool | "home" | null = terminal ? "terminal" : surfs ? "browser" : side === "project" && !draft ? null : side;
  const turn = (to: Tool | "home" | null) => {
    // The terminal and the browser are over whichever it was.
    if (terminal && to !== "terminal") terminals?.toggle();
    if (tab.shown && to !== "browser") surf(false);
    if (!terminal && to === "terminal") terminals?.toggle();
    if (!tab.shown && to === "browser") surf(true);
    setSide(to === "terminal" || to === "browser" ? null : to);
  };
  /** Where each chat's panel was, for when it opens again. */
  const [lasts] = useState(() => new Map<string | null, Tool | "home">());
  useEffect(() => { if (now) lasts.set(chat, now); }, [lasts, chat, now]);
  const flip = () => {
    const last = lasts.get(chat) ?? "home";
    turn(now ? null : last === "project" && !draft ? "home" : last);
  };
  const keys = useRef<(e: KeyboardEvent) => (() => void) | null>(() => null);
  keys.current = (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return null;
    if (e.shiftKey && e.code === "KeyD" && agent.changes) return () => turn(now === "changes" ? null : "changes");
    if (e.shiftKey && e.code === "KeyP" && browsers && chat !== null) return () => turn(now === "browser" ? null : "browser");
    // In a terminal it is the terminal's.
    if (!e.shiftKey && e.code === "Backslash" && !(e.target instanceof Element && e.target.closest(".terminal-panel"))) return flip;
    return null;
  };
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      const act = keys.current(e);
      if (!act) return;
      e.preventDefault();
      if (!e.repeat) act();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown]);
  const [work] = useState(createWork);
  const beside = terminal !== null || side === "changes" || (side === "project" && draft !== null);
  const wide = useSyncExternalStore(onWide, isWide);
  useEffect(() => (browsers && shown && chat !== null ? browsers.front(kind, chat, wide && !beside) : undefined), [browsers, shown, chat, kind, wide, beside]);
  const box = useMemo(() => {
    const { models, folders, usage, openFolder, terminals, reviews } = agent;
    const After = (after: LocalAfterProps) => <GiveBack {...after} reviews={reviews} by={ENGINE_OF[kind]} words={own.review} />;
    // What is dropped on the window is for whoever is in it.
    const files = shown ? agent.files : undefined;
    if (!models || !folders) return { After, Below: ({ chat, look }: LocalBelowProps) => <div className="below-box"><div className="ml-auto"><EnginePicker chat={chat} look={look} /></div></div> };
    return {
      After,
      ...(files ? { files } : {}),
      Plus: (menu: LocalPlusProps) => <PlusMenu {...menu} models={models} folders={folders} words={own.plus} modes={own.modes} reviews={reviews} />,
      Below: (below: LocalBelowProps) => (
        <BelowBox
          engine={ENGINE_OF[kind]}
          {...below}
          models={models}
          folders={folders}
          own={own}
          reviews={reviews}
          onCompact={() => setSay("/compact")}
          account={agent.setup && { words: own.connect, href: SPENDING, signOut: agent.setup.signOut }}
          {...(usage ? { usage } : {})}
          {...(openFolder ? { onShow: (chat: string) => void openFolder(chat) } : {})}
          {...(terminals ? { onTerminal: () => { if (!terminals.view()) terminals.toggle(); } } : {})}
        />
      ),
    };
  }, [agent, own, shown, kind]);
  const [asked, setAsked] = useState(0);
  useEffect(() => agent.onChats?.(() => setAsked((n) => n + 1)), [agent]);
  // A new object each time: the chats are asked for again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const history = useMemo(() => agent.history && { ...agent.history }, [agent, asked, again]);
  const heard = useMemo(() => (sessions: readonly ChatSessionView[] | null, id: string | null) => { setChat(id); onSessions?.(sessions, id); }, [onSessions]);
  const reviewing = useReview(agent.reviews, chat) !== null;
  const board = engines?.board;
  const rows = useSyncExternalStore(board?.listen ?? still, board?.rows ?? none);
  const its = rows.find((r) => r.engine === ENGINE_OF[kind] && r.id === chat)?.parentId;
  const opener = its ? rows.find((r) => r.id === its) : undefined;
  const openedFrom = useMemo(() => (opener && engines ? { title: opener.title, open: () => engines.openChat(opener.engine, opener.id) } : null), [opener, engines]);
  const Cards = useMemo(() => (family || uploads) && (({ rowId }: { rowId: string }) => (
    <>
      {family && <Proposals rowId={rowId} kind={kind} family={family} own={own} />}
      {uploads && <UploadCards rowId={rowId} kind={kind} uploads={uploads} words={own.upload} />}
    </>
  )), [family, uploads, kind, own]);
  const { rewinds } = agent;
  const cuts = withheld ? undefined : agent.cuts;
  const Cut = useMemo(() => cuts && ((its: LocalCutProps) => <CutShort {...its} cuts={cuts} words={own.cut} />), [cuts, own]);
  const toRewind = useRef(engines);
  toRewind.current = engines;
  const Rewind = useMemo(() => !withheld && rewinds && ((its: LocalRewindProps) => toRewind.current && <RewindButton {...its} rewinds={rewinds} engines={toRewind.current} words={own.rewind} />), [rewinds, own, withheld]);
  const host = useMemo<ChatHost>(
    () => ({
      kind: "local",
      runtime,
      ...(agent.menus ? { menus: agent.menus } : {}),
      ...(agent.delivered ? { delivered: agent.delivered } : {}),
      ...frame,
      ...box,
      ...(sends ? { sends } : {}),
      ...(Cards ? { Proposals: Cards } : {}),
      ...(Rewind ? { Rewind } : {}),
      ...(Cut ? { Cut } : {}),
      openedFrom,
      onTurns: work.put,
      onOpenChat: (id) => { const row = board?.rows().find((r) => r.id === id); if (row) engines?.openChat(row.engine, row.id); },
      later: { waits: own.later.waits, take: own.later.take, ...(kind === "gemini" ? { box: { placeholder: own.later.placeholder, send: own.later.send } } : {}) },
      ...(history ? { history, go, ...(onWent ? { onWent } : {}), onSessions: heard } : {}),
      ...(withheld
        ? { notice: <Note face={Face} says={own.ends.notOffered} /> }
        : agent.setup && (trouble === "notInstalled" || trouble === "signedOut")
        ? { notice: <Connect words={own.connect} setup={agent.setup} comes={trouble === "notInstalled"} /> }
        : agent.setup && trouble === "startFailed"
        ? { notice: <Note face={Face} says={own.ends.startFailed} action={own.signIn.retry} onAction={async () => setAsked((n) => n + 1)} /> }
        : trouble === "notInstalled" && agent.install && canInstall(kind)
        ? { notice: <InstallNotice whose={kind} install={agent.install} own={own} onSolved={() => setAsked((n) => n + 1)} /> }
        : trouble === "usesBalance" && agent.acceptModel && agent.models
        ? { notice: <UsesBalance face={Face} words={own.connect.balance} models={agent.models} chat={chat} onYes={agent.acceptModel} /> }
        : trouble === "noneChosen" || trouble === "lenOff" || trouble === "updateApp"
        ? { notice: <Note face={Face} says={own.ends[trouble]} /> }
        : waits !== false
        ? { notice: <Note face={Face} says={busyUntil(waits, own.connect, locale)} /> }
        : trouble && agent.signIn && agent.cancelSignIn
        ? { notice: <Trouble key={trouble} whose={kind} code={trouble} own={own} onSignIn={agent.signIn} onCancel={agent.cancelSignIn} onAccept={agent.acceptBilling} api={kind === "claude" && (agent.isUsual?.() ?? true)} onSolved={() => setAsked((n) => n + 1)} /> }
        : folderLen && broke
        ? { notice: <Note face={Face} says={own.ends.spent} action={own.folderLen.plans} onAction={folderLen.plans} /> }
        : folderLen && untold
        ? { notice: <Note face={Face} says={own.folderLen.first} action={own.folderLen.understood} onAction={async () => { folderLen.understood(); setUntold(false); }} /> }
        : resume && resumes && chat !== null
        ? { notice: <ResumeNotice key={`resume:${chat}`} by={ENGINE_OF[kind]} resume={resume} words={own.resume} onOff={() => resumes.off(kind, chat)} onNow={() => resumes.now(kind, chat, agent.models)} /> }
        : aside && agent.accounts
          ? { notice: <SpentNotice by={ENGINE_OF[kind]} aside={aside} accounts={agent.accounts} own={own} engines={engines} others={engines?.others(ENGINE_OF[kind], chat) ?? []} onWait={resumes && chat !== null && !apart ? () => resumes.on(kind, chat, agent.models) : undefined} /> }
        : openlen && link !== "none" && !reviewing
          ? { notice: <ConnectOpenLen state={link} words={own.openlen} onConnect={openlen.connect} onSkip={openlen.skip} /> }
          : {}),
      agent: {
        name: own.agent,
        asks: own.asks,
        wonders: own.wonders,
        face: <Face size={44} />,
      },
    }),
    [runtime, own, agent, withheld, history, trouble, waits, folderLen, broke, untold, locale, aside, apart, resume, resumes, go, onWent, heard, reviewing, openlen, link, frame, box, kind, Face, engines, chat, sends, Cards, Rewind, Cut, openedFrom, board, work],
  );
  const back = { name: own.window.panelBack, go: () => turn("home") };
  const { openFolder, reviews, earlier } = agent;
  const source = useEarlier(earlier, chat);
  const passed = source !== null && source.of !== kind;
  const whole = useMemo(() => (reviews && host.kind === "local" ? { ...host, notice: <>{passed ? <EarlierNote by={ENGINE_OF[kind]} words={own.earlier} /> : <ReviewNote reviews={reviews} chat={chat} by={ENGINE_OF[kind]} words={own.review} />}<RewindNote key={chat} chat={chat} by={ENGINE_OF[kind]} rewinds={rewinds} words={own.rewind} />{host.notice}</> } : host), [reviews, rewinds, host, chat, kind, own, passed]);
  const accounts = useMemo(() => (agent.accounts && agent.signInTo ? { accounts: agent.accounts, own, signIn: agent.signInTo } : null), [agent, own]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={timeZone}>
      {shown && tools && createPortal(
        <PanelButton words={own.window} shown={now !== null} count={files.length} fresh={tab.fresh ? own.browser.fresh : null} onToggle={flip} />,
        tools,
      )}
      <AccountsContext.Provider value={accounts}>
      <ChatHostProvider value={whole}>
        <div data-view="" hidden={!shown} className={!shown ? "hidden" : "flex min-h-0 flex-1 flex-col min-[900px]:flex-row"}>
          <PanelBackProvider value={back}>
          {now === "home" && (
            <PanelHome
              words={own.window}
              chat={chat}
              work={work}
              project={draft && (draft.title ?? "")}
              changes={agent.changes ? files.length : null}
              browser={browsers && chat !== null ? { name: own.browser.title, open: !isBlank(tab.page), fresh: tab.fresh } : null}
              terminal={terminals ? { name: own.terminal.title, terminals } : null}
              folder={openFolder ? { folders, open: () => void openFolder(agent.folders?.shown() ?? null) } : null}
              onTool={turn}
              onClose={() => turn(null)}
            />
          )}
          {now === "project" && draft && <ProjectPreview draft={draft} words={own.openlen} onLook={setSay} />}
          {now === "changes" && (
            <ChangesPanel
              key={chat}
              files={files}
              words={own.changes}
              onClose={() => setSide(null)}
              folder={at}
              known={known}
              {...(agent.changes ? { scope: { now: scope, see: agent.changes.see } } : {})}
              {...(agent.notes && chat !== null && engines ? { notes: { all: said, write: (note) => agent.notes!.write(chat, note), take: toBox } } : {})}
              {...(agent.closings && folders && chat !== null && engines ? { foot: <CopyClose key={chat} chat={chat} closings={agent.closings} folders={folders} own={own} onBox={(says) => engines.toBox(chat, { text: says, files: [], images: [] })} /> } : {})}
            />
          )}
          {browsers && surfs && shown && chat !== null && <BrowserPanel key={chat} browsers={browsers} kind={kind} chat={chat} tab={tab} words={own.browser} onStop={agent.stop && (() => void agent.stop!(chat))} onTake={engines ? (what) => engines.toBox(chat, { text: sayTaken(what, own.browser.point), files: [], images: what.image?.image ? [{ url: shownAs(what.image).url, alt: what.image.name }] : [] }) : undefined} onClose={() => surf(false)} />}
          </PanelBackProvider>
          <div className="relative isolate min-h-0 min-w-0 flex-1" data-stage="local">
            {theme && <Scene key={theme.id} theme={theme} />}
            <ChatPanelView
              flatProjectId={kind === "claude" ? "local" : `local-${kind}`}
              onFlatHtmlUpdate={noPage}
              centered
              noPage
              pendingDraft={say}
              onPendingDraftConsumed={() => setSay(null)}
              placeholder={own.placeholder}
              // Of what it was: the notice over the box says how it is now.
              disclaimer={withheld ? "\u00a0" : apart ? own.disclaimerApart : own.disclaimer}
              emptyState={{
                title: reviewing ? own.review.heading : own.title,
                subtitle: reviewing ? own.review.readsSays : own.subtitle,
                suggestions: openlen && !reviewing ? [{ key: "projects", label: own.openlen.suggestion, text: own.openlen.suggestionText }] : [],
              }}
            />
          </div>
          {terminals && terminal && <PanelBackProvider value={back}><TerminalPanel terminals={terminals} view={terminal} look={theme?.id} words={own.terminal} /></PanelBackProvider>}
        </div>
      </ChatHostProvider>
      </AccountsContext.Provider>
    </NextIntlClientProvider>
  );
}
