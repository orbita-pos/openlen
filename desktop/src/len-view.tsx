import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ExternalLink } from "lucide-react";
import { ChatHostProvider, type ChatHost, type HostFrame, type NoticesProps } from "@/components/workspace-v2/chat/chat-host";
import { ChatPanelView } from "@/components/workspace-v2/chat/chat-panel-view";
import { LenFace } from "@/components/workspace-v2/chat/len-face";
import { forgetUnsent } from "@/components/workspace-v2/chat/unsent";
import { ProjectNotices } from "@/components/workspace-v2/chat/project-notices";
import { ReplaceAssetModal, type AssetUpload, type ReplaceAssetModalProps } from "@/components/workspace-v2/replace-asset-modal";
import { ALLOW_REMOTO, SANDBOX_REMOTO } from "@/components/workspace-v2/sandbox-del-lienzo";
import { BackToChats, EngineContext } from "./engine";
import { logoOf, type LenLink, type SignedIn } from "./len";
import { LenSide, titleOf, useLenProjects, type LenWords } from "./len-projects";
import type { NaceComo } from "@/components/workspace-v2/tarjetas-nace-como";
import { camposDeNacer } from "@/components/workspace-v2/chat/nace-como";
import type { LatestTurn } from "@/lib/workspace-v2/app-birth";
import { onFolderChanged } from "@/lib/lienzo/carpeta-cambiada";
import { uploadChatPhoto } from "@/lib/workspace-v2/upload-attachment";
import { UnderLen, useKindWords, useLenAccount } from "./len-start";
import { OldContext, OldOverChat, OldVersion } from "./old-version";
import { Scene } from "./scene";
import { createWork, PanelBack, PanelBackProvider, PanelButton, PanelHome, usePanelKeys } from "./side-panel";
import type { TeamLink } from "./team";
import { useLocalTeam, type TeamProject, type TeamWords } from "./team-panel";
import type { useTheme } from "./themes";
import type { Words } from "./title-bar";
import { useTurnNews, type TurnNews } from "./turn-news";

// As a pasted one: it answers with an address this window can show.
const upload: AssetUpload = async (file, projectId) => {
  const done = await uploadChatPhoto(file, projectId);
  return done.ok ? done.image.url : null;
};
const Photos = (props: ReplaceAssetModalProps) => <ReplaceAssetModal {...props} upload={upload} />;

// Publishing and comparing an A/B test are done on the web, in the browser.
function Notices(props: NoticesProps) {
  const side = useContext(LenSide);
  const onWeb = () => side?.openWeb(props.projectId);
  return (
    <>
      <OldOverChat />
      <ProjectNotices {...props} onOpenPublish={onWeb} onCompare={onWeb} />
    </>
  );
}

// The «Crear» cards navigate the web's workspace: they stay there.
export const PARTS = { Notices, ToolCards: () => null, AssetPicker: Photos };

interface LenViewProps {
  readonly len: LenLink;
  /** What is dropped on the window is for whoever is in it. */
  readonly shown: boolean;
  readonly state: SignedIn;
  readonly words: LenWords;
  readonly locale: string;
  readonly theme: ReturnType<typeof useTheme>;
  /** The window's bar and side. */
  readonly frame: HostFrame;
  /** Where the bar's button goes, and its words. */
  readonly tools: HTMLElement | null;
  readonly bar: Words;
  readonly team?: TeamLink;
  readonly teamWords: TeamWords;
  /** The project whose team the window's bar shows. */
  readonly onTeam: (project: TeamProject | null) => void;
  /** Len began or ended a turn in the project called `title`. */
  readonly onTurn?: ((how: TurnNews, title: string) => void) | undefined;
}

export function LenView(props: LenViewProps) {
  return props.state === "in" ? <Workspace {...props} /> : <SignIn {...props} />;
}

function SignIn({ len, state, words, locale }: LenViewProps) {
  const waiting = state === "waiting";
  return (
    <div className="nc flex h-full flex-col items-center justify-center gap-4 px-6 text-center" data-len-sign-in={state}>
      <LenFace size={64} />
      <h1 className="m-0 text-[22px] font-medium fg">{words.title}</h1>
      <p className="m-0 max-w-[420px] text-[14.5px] fg-muted" role="status">{state === "failed" ? words.failed : waiting ? words.waiting : words.says}</p>
      <div className="flex gap-2">
        {waiting && <button type="button" className="nc-btn" onClick={() => void len.cancel()}>{words.cancel}</button>}
        <button type="button" className={waiting ? "nc-btn" : "nc-btn nc-btn-primary"} onClick={() => void len.signIn(locale).catch(() => {})}>{waiting ? words.again : words.signIn}</button>
      </div>
      <BackToChats className="back-to-chats" />
    </div>
  );
}

function Workspace({ len, shown, words, locale, theme, frame, tools, bar, team, teamWords, onTeam, onTurn }: LenViewProps) {
  const projects = useLenProjects();
  const { open, failed, reload, retry } = projects;
  // How many times the page may have changed: the picture beside is asked for again.
  const [version, setVersion] = useState(0);
  const painted = useCallback(() => setVersion((n) => n + 1), []);
  const settled = useCallback(() => {
    painted();
    void reload();
  }, [painted, reload]);
  const page = open && (open.data.html?.trim() || open.data.app) ? open.id : null;
  // What a notice brought into the project, without a turn of Len's.
  const openId = open?.id;
  useEffect(() => (openId ? onFolderChanged(openId, ({ outside }) => outside && painted()) : undefined), [openId, painted]);
  const [side, setSide] = useState<"home" | "project" | null>("project");
  const last = useRef<"home" | "project">("project");
  const now = side === "project" && !page ? null : side;
  const turn = (to: typeof side) => {
    if (to) last.current = to;
    setSide(to);
  };
  const flip = () => turn(now ? null : page ? last.current : "home");
  usePanelKeys(shown, (e) => {
    if (e.shiftKey && e.code === "KeyP" && page) return () => turn(now === "project" ? null : "project");
    return !e.shiftKey && e.code === "Backslash" ? flip : null;
  });
  const [work] = useState(createWork);
  const openWeb = useCallback((id: string) => void len.open(`/${locale}/new?project=${encodeURIComponent(id)}`).catch(() => {}), [len, locale]);
  const place = useMemo(() => ({ projects, words, signOut: () => { forgetUnsent(); void len.signOut(); }, openWeb }), [projects, words, len, openWeb]);
  const [ownId, shared] = open?.localTeam ? [open.id, open.shared === true] : [null, false];
  const ours = useMemo(() => (team && ownId ? { id: ownId, shared } : null), [team, ownId, shared]);
  useEffect(() => {
    onTeam(ours);
    return () => onTeam(null);
  }, [ours, onTeam]);
  const localTeam = useLocalTeam(team, ours, teamWords);
  const { account, old, look } = useLenAccount();
  const tooOld = useMemo(() => (old ? { words, onOutside: (url: string) => void len.outside(url).catch(() => {}) } : null), [old, words, len]);
  const [busy, setBusy] = useState(false);
  // What was chosen is of the project it was chosen in.
  const [chosen, setChosen] = useState<{ readonly of: string; readonly kind: NaceComo } | null>(null);
  const blank = open !== null && open.rol === "dueno" && !open.data.app && !projects.list.some((p) => p.id === open.id);
  const kind = blank && chosen?.of === open.id ? chosen.kind : "pagina";
  const said = useKindWords(kind);
  const title = open ? titleOf(open, projects.list, words) : "Len";
  const news = useTurnNews((how) => {
    if (how !== "began") look();
    onTurn?.(how, title);
  });
  const followTurn = (turn: LatestTurn | null) => {
    setBusy(turn?.status === "streaming");
    news(turn);
  };
  const toHer = useContext(EngineContext)?.toHer;
  const host = useMemo<ChatHost>(() => ({ kind: "web", person: null, parts: PARTS, sideQuestions: false, onTurns: work.put, logoOf, openOutside: (url) => void len.outside(url).catch(() => {}), ...(toHer ? { openAssistant: toHer } : {}), ...(shown && len.onDrops ? { onDrops: len.onDrops } : {}), ...(localTeam ? { localTeam } : {}), ...frame }), [frame, len, shown, localTeam, toHer, work]);
  return (
    <LenSide.Provider value={place}>
      <OldContext.Provider value={tooOld}>
      <ChatHostProvider value={host}>
        {shown && open && tools && createPortal(<PanelButton words={bar} shown={now !== null} count={0} fresh={null} onToggle={flip} />, tools)}
        {tooOld && !open && <OldVersion {...tooOld} />}
        {failed && (
          <div className="nc flex shrink-0 items-center justify-center gap-3 px-4 py-2 text-[14px] fg" role="alert">
            {words.unreachable}
            <button type="button" className="nc-btn nc-btn-sm" onClick={retry}>{words.retry}</button>
            {/* With no project there is no side to go back from. */}
            {!open && <BackToChats className="back-to-chats" />}
          </div>
        )}
        {open ? (
          <div className="flex min-h-0 flex-1 flex-col min-[900px]:flex-row" data-len-project={open.id}>
            <div className="relative isolate min-h-0 min-w-0 flex-1" data-stage="len">
              {theme && <Scene key={theme.id} theme={theme} />}
              <ChatPanelView
                key={open.id}
                flatProjectId={open.id}
                flatProjectHtml={open.data.html ?? ""}
                flatProjectChat={open.chatHistory}
                chatId={open.chatId}
                onFlatHtmlUpdate={painted}
                onChatChange={settled}
                onLatestTurnChange={followTurn}
                centered
                esApp={Boolean(open.data.app)}
                esJuego={Boolean(open.data.game)}
                soloLectura={open.rol === "lector"}
                birth={camposDeNacer({ naceComo: kind, idioma: locale })}
                {...said}
                {...(account ? { underBox: <UnderLen account={account} kind={blank ? kind : null} onKind={(k) => setChosen({ of: open.id, kind: k })} busy={busy} credits={open.rol === "dueno"} words={words} onPlans={() => void len.open(`/${locale}/pricing`).catch(() => {})} /> } : {})}
              />
            </div>
            <PanelBackProvider value={{ name: bar.panelBack, go: () => turn("home") }}>
              {now === "home" && <PanelHome words={bar} work={work} project={page && title} onTool={() => turn("project")} onClose={() => turn(null)} />}
              {page && now === "project" && <PageBeside key={page} project={page} title={title} version={version} words={words} onOpen={() => openWeb(page)} />}
            </PanelBackProvider>
          </div>
        ) : (
          !failed && <p className="m-auto text-[14px] fg-muted" role="status">{words.loading}</p>
        )}
      </ChatHostProvider>
      </OldContext.Provider>
    </LenSide.Provider>
  );
}

/** The draft, running where the web's workspace runs it. */
function PageBeside({ project, title, version, words, onOpen }: {
  readonly project: string;
  readonly title: string;
  readonly version: number;
  readonly words: LenWords;
  readonly onOpen: () => void;
}) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  const first = useRef(true);
  useEffect(() => {
    let gone = false;
    // Len writes in bursts: once he stops for a moment.
    const timer = setTimeout(async () => {
      const answer = await fetch("/api/movil/canvas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId: project, desktop: true }) })
        .then((r) => (r.ok ? (r.json() as Promise<{ url?: string; desktop?: boolean }>) : null), () => null);
      // Without `desktop` that server doesn't let this window frame it.
      if (!gone) setUrl((before) => (answer?.desktop && answer.url ? answer.url : (before ?? null)));
    }, first.current ? 0 : 900);
    first.current = false;
    return () => { gone = true; clearTimeout(timer); };
  }, [project, version]);
  return (
    <aside className="nc side-panel flex shrink-0 flex-col bd bg-side" aria-label={title} data-project="">
      <header className="flex shrink-0 items-center gap-2 px-4 py-2.5">
        <PanelBack />
        <h2 className="m-0 min-w-0 flex-1 truncate text-[15px] font-medium fg">{title}</h2>
        <button type="button" className="nc-btn nc-btn-sm inline-flex items-center gap-1.5" onClick={onOpen}>{words.browser}<ExternalLink size={13} aria-hidden /></button>
      </header>
      {url ? (
        <iframe src={url} title={title} sandbox={SANDBOX_REMOTO} allow={ALLOW_REMOTO} className="min-h-0 w-full flex-1 border-0 bg-white" />
      ) : (
        <p className="m-0 px-4 text-[13.5px] fg-muted" role="status">{url === null ? words.noPage : words.loading}</p>
      )}
    </aside>
  );
}
