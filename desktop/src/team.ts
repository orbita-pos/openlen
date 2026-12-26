import { Channel, invoke } from "@tauri-apps/api/core";
import type { LocalEvent, PermissionAsked } from "@/components/workspace-v2/chat/runtime/types";
import type { askLen, SignedIn } from "./len";

/** Len's team on this computer: the window takes the tasks he leaves on the server, has one of the person's agents do them
 *  and takes back what it says. Which agent, which folder and how much are Rust's to decide (`team.rs`). */

export type TeamAgent = "gemini";
type Permission = Extract<LocalEvent, { kind: "permission" }>;

/** `team.rs`'s TeamState. */
export interface TeamState {
  readonly device: string;
  readonly team: {
    readonly on: boolean;
    readonly agents: readonly TeamAgent[];
    readonly folder: string | null;
    readonly mode: "default" | "acceptEdits";
  };
}

export interface TeamRun {
  readonly id: string;
  readonly project: string;
  readonly agent: TeamAgent;
  readonly description: string;
  readonly prompt: string;
  readonly state: "needsOk" | "working" | "sending";
  readonly asked: readonly PermissionAsked[];
}

export interface TeamLink {
  read(project: string): Promise<TeamState>;
  /** What was last read of it. */
  of(project: string): TeamState | undefined;
  set(project: string, next: { on: boolean; agents: readonly TeamAgent[]; mode: "default" | "acceptEdits" }): Promise<TeamState>;
  pickFolder(project: string, title: string): Promise<TeamState>;
  /** Why the agent can't be in the team, `ok` when it can, or null while nobody knows. */
  ready(): string | null;
  /** Looks again whether it can. */
  look(): Promise<void>;
  /** What goes with a message to Len, or nothing. */
  body(project: string): { team?: { deviceId: string; agents: readonly string[] } };
  subscribe(told: () => void): () => void;
  runs(): readonly TeamRun[];
  allow(id: string): Promise<void>;
  decide(id: string, request: string, option: string): Promise<void>;
  stop(id: string): Promise<void>;
  stopAll(project: string): Promise<void>;
}

const SOON = 2_000;
const LATER = 15_000;
/** Without work nor words to Len for this long, it asks less often. */
const QUIET = 2 * 60_000;
const BEAT = 5_000;
const FRESH = 60_000;
/** A server that fails this many times with a result (some 8 minutes, more than a deploy takes) won't keep it. */
const FAILS = 20;
const STEPS = 200;
const FILES = 200;
const TEXT = 200_000;

/** For Len: why his task didn't get done. */
const WHY: Readonly<Record<string, string>> = {
  teamOff: "The person turned this agent off in Len's team on their computer.",
  folderGone: "The folder the person chose isn't there any more. They have to choose another in the team's panel.",
  teamBusy: "The person's computer is already working on another task.",
  teamLimit: "This message of the person's has already had its 8 tasks on their computer.",
  planLimit: "More than 90 % of the person's own plan is used, so the app didn't start it.",
  paidApart: "That agent's account is charged apart from the person's plan, so it isn't used.",
  notInstalled: "The agent isn't installed on the person's computer.",
  signedOut: "The person is signed out of that agent on their computer.",
  tooLong: "It worked for 30 minutes and was stopped.",
  limit: "It stopped at one of its own limits before it finished.",
  exited: "The agent closed before it finished.",
  refused: "The agent refused to do it.",
};
const STOPPED = "The person stopped it.";

interface Step { status: "running" | "done" | "error"; summary: string }
interface Work {
  readonly id: string;
  readonly project: string;
  readonly steps: Map<string, Step>;
  readonly files: Set<string>;
  readonly refused: string[];
  text: string;
  fetched: boolean;
  /** Said to stop by the person or by the server. */
  stopped: boolean;
  /** The server no longer waits for it. */
  gone: boolean;
}
interface End { readonly kind: "end"; readonly reason: "ok" | "cancelled" | "failed" | "limit"; readonly code: string | null; readonly detail: string | null }
type Said =
  | { readonly kind: "delta"; readonly text: string }
  | { readonly kind: "tool"; readonly id: string; readonly label: string; readonly state: "running" | "done" | "failed"; readonly does?: string | null }
  | Permission
  | { readonly kind: "settled"; readonly id: string; readonly allowed?: boolean | null }
  | { readonly kind: "change"; readonly edits: readonly { readonly path: string }[] }
  | { readonly kind: "project" | "mode" | "context" }
  | End;
interface Offered { readonly id: string; readonly projectId: string; readonly preset: string; readonly description: string; readonly prompt: string; readonly needsOk: boolean }

const keyOf = (id: string) => ({ threadId: id, runId: id, projectId: "team" });
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** It went out to the network, whatever kind of step it says it is. */
const goesOut = (label: string) => /https?:\/\/|\b(curl|wget|Invoke-WebRequest|iwr)\b/i.test(label);
const under = (folder: string | null | undefined, path: string) => (folder && path.toLowerCase().startsWith(`${folder.toLowerCase()}\\`) ? path.slice(folder.length + 1) : path);
/** The beginning and the end of what is too long. */
const fit = (text: string) => (text.length <= TEXT ? text : `${text.slice(0, TEXT / 2)}\n[…]\n${text.slice(-TEXT / 2)}`);

interface IO {
  readonly ask: typeof askLen;
  now(): number;
  /** What waits for the person's yes, or null once nothing does. */
  attention(what: string | null): void;
  onState(told: (state: SignedIn) => void): void;
}

export function createTeam({ ask, now, attention, onState }: IO): TeamLink {
  const teams = new Map<string, TeamState>();
  const listeners = new Set<() => void>();
  let runs: readonly TeamRun[] = [];
  const working = new Map<string, Work>();
  /** Asked for without hearing the answer: the server may have given them to this computer. */
  const unsure = new Map<string, Offered>();
  let signedIn = false;
  let ready: string | null = null;
  let looked = -Infinity;
  let looking: Promise<void> | null = null;
  let active = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;

  const tell = () => { for (const l of listeners) l(); };
  const waits = (all: readonly TeamRun[]) => all.some((r) => r.state === "needsOk" || r.asked.length > 0);
  const show = (next: readonly TeamRun[]) => {
    const over = waits(runs) && !waits(next);
    runs = next;
    tell();
    if (over) attention(null);
  };
  const change = (id: string, some: (run: TeamRun) => Partial<TeamRun>) => show(runs.map((r) => (r.id === id ? { ...r, ...some(r) } : r)));
  const drop = (id: string) => show(runs.filter((r) => r.id !== id));
  /** What waited for a yes nobody can give any more. */
  const forget = () => { if (runs.some((r) => r.state === "needsOk")) show(runs.filter((r) => r.state !== "needsOk")); };
  const keep = (project: string, state: TeamState) => { teams.set(project, state); tell(); return state; };
  const anyOn = () => [...teams.values()].some((s) => s.team.on);
  const device = () => teams.values().next().value?.device;
  const post = (id: string, what: string, body: object = {}) =>
    ask(`/api/agent/device-runs/${encodeURIComponent(id)}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ deviceId: device(), ...body }) });

  function look(): Promise<void> {
    if (now() - looked < FRESH) return Promise.resolve();
    looking ??= (async () => {
      try {
        // The usual account, whichever is chosen: it is where he works.
        await invoke("check_account", { agent: "gemini", account: null });
        ready = (await invoke<boolean>("pays_apart", { agent: "gemini" })) ? "paidApart" : "ok";
        looked = now();
      } catch (code) {
        // Asked again the next time: the person may be putting it right.
        ready = typeof code === "string" ? code : "unknown";
      } finally {
        looking = null;
        tell();
      }
    })();
    return looking;
  }

  /** The next question, sooner when something may come. */
  function schedule(soon = false) {
    clearTimeout(timer);
    if (!signedIn || !anyOn()) return;
    if (soon) active = now();
    const busy = runs.length > 0 || unsure.size > 0 || now() - active < QUIET;
    timer = setTimeout(() => void poll(), busy ? SOON : LATER);
  }

  async function poll() {
    if (polling) return;
    polling = true;
    try {
      const res = await ask(`/api/agent/device-runs?device=${device()}`);
      if (res.status === 404) forget(); // The team is off on the server.
      if (!res.ok) return;
      const { runs: offered } = (await res.json()) as { runs: Offered[] };
      if (offered.length > 0) active = now();
      const waiting = offered.filter((o) => o.needsOk && o.preset === "gemini");
      // What waited for a yes and no longer does was answered, or stopped.
      const others = runs.filter((r) => r.state !== "needsOk");
      const fresh = waiting.filter((o) => !runs.some((r) => r.id === o.id));
      if (fresh.length > 0 || others.length + waiting.length !== runs.length) show([...others, ...waiting.map((o) => runOf(o, "needsOk"))]);
      if (fresh.length > 0) attention(fresh.at(-1)!.description);
      const all = new Map([...unsure, ...offered.map((o) => [o.id, o] as const)]);
      for (const o of all.values()) if (!o.needsOk && o.preset === "gemini" && !working.has(o.id)) await take(o);
    } catch { /* No network: asked again. */ } finally {
      polling = false;
      schedule();
    }
  }
  const runOf = (o: Offered, state: TeamRun["state"]): TeamRun => ({ id: o.id, project: o.projectId, agent: "gemini", description: o.description, prompt: o.prompt, state, asked: [] });

  async function take(o: Offered) {
    let prompt: string;
    try {
      const res = await post(o.id, "claim", unsure.has(o.id) ? { again: true } : {});
      if (res.status >= 500) throw new Error(String(res.status));
      if (!res.ok) return void unsure.delete(o.id);
      ({ prompt } = (await res.json()) as { prompt: string });
    } catch {
      unsure.set(o.id, o);
      return;
    }
    unsure.delete(o.id);
    const work: Work = { id: o.id, project: o.projectId, steps: new Map(), files: new Set(), refused: [], text: "", fetched: false, stopped: false, gone: false };
    working.set(o.id, work);
    show([...runs.filter((r) => r.id !== o.id), runOf(o, "working")]);
    void carry(work, prompt);
  }

  /** From its start until the server has what it said. */
  async function carry(work: Work, prompt: string) {
    const folder = teams.get(work.project)?.team.folder;
    const beats = setInterval(() => void beat(work), BEAT);
    const end = await new Promise<End>((resolve) => {
      const updates = new Channel<{ event: Said }>();
      updates.onmessage = ({ event }) => (event.kind === "end" ? resolve(event) : hear(work, folder, event));
      invoke("start_team_run", { project: work.project, agent: "gemini", id: work.id, text: prompt, updates }).then(
        // Told to stop while Rust was still looking at the plan: there was nothing to stop yet.
        () => (work.stopped ? halt(work) : undefined),
        (code: unknown) => resolve({ kind: "end", reason: "failed", code: typeof code === "string" ? code : null, detail: null }),
      );
    });
    clearInterval(beats);
    change(work.id, () => ({ state: "sending", asked: [] }));
    if (!work.gone) await giveBack(work, end);
    working.delete(work.id);
    drop(work.id);
    // Len hears of it now, and may want more.
    schedule(true);
  }

  function hear(work: Work, folder: string | null | undefined, event: Exclude<Said, End>) {
    if (event.kind === "delta") work.text += event.text;
    if (event.kind === "tool") {
      work.steps.set(event.id, { status: event.state === "failed" ? "error" : event.state, summary: event.label.slice(0, 500) });
      if (event.does === "fetch" || goesOut(event.label)) work.fetched = true;
    }
    if (event.kind === "change") for (const e of event.edits) work.files.add(under(folder, e.path));
    if (event.kind === "permission") {
      const { kind: _, ...asked } = event;
      change(work.id, (r) => ({ asked: [...r.asked, asked] }));
      attention(runs.find((r) => r.id === work.id)?.description ?? "Len");
    }
    if (event.kind === "settled") {
      const asked = runs.find((r) => r.id === work.id)?.asked.find((a) => a.id === event.id);
      if (asked && event.allowed === false) work.refused.push((asked.title ?? "").slice(0, 1_000));
      change(work.id, (r) => ({ asked: r.asked.filter((a) => a.id !== event.id) }));
    }
  }

  const stepsOf = (work: Work) => [...work.steps.values()].slice(-STEPS);

  async function beat(work: Work) {
    try {
      const res = await post(work.id, "beat", { steps: stepsOf(work) });
      // 410: it is over there. 404: the team is off on the server.
      if (res.status === 410 || res.status === 404) work.gone = true;
      if (work.gone || (res.ok && ((await res.json()) as { stop: boolean }).stop)) await halt(work);
    } catch { /* The next one says it. */ }
  }

  async function halt(work: Work) {
    work.stopped = true;
    await invoke("cancel_run", { agent: "gemini", key: keyOf(work.id) });
  }

  async function giveBack(work: Work, { reason, code, detail }: End) {
    const status = reason === "ok" ? "completed" : reason === "cancelled" ? "aborted" : "error";
    const why = reason === "ok" ? null : reason === "cancelled" ? STOPPED : ((code && WHY[code]) || detail || "It failed on the person's computer.");
    const result = {
      status,
      text: fit(work.text),
      diagnostic: why?.slice(0, 2_000) ?? null,
      steps: stepsOf(work).map((s) => (s.status === "running" ? { ...s, status: "error" } : s)),
      files: [...work.files].slice(0, FILES).map((f) => f.slice(0, 1_000)),
      refused: work.refused.slice(0, FILES),
      fetched: work.fetched,
    };
    let fails = 0;
    for (let pause = SOON; ; pause = Math.min(pause * 2, 30_000)) {
      try {
        const { status: said } = await post(work.id, "finish", result);
        // A 401 waits for the person to sign in again; what it says is wrong with it won't be right later.
        if (said < 500 ? said !== 401 && said !== 408 && said !== 429 : ++fails >= FAILS) return;
      } catch { /* No network. */ }
      await wait(pause);
    }
  }

  onState((state) => {
    signedIn = state === "in";
    if (state === "out") {
      // Nobody would hear what it says, and it would go on spending the plan.
      forget();
      unsure.clear();
      for (const work of working.values()) void halt(work).catch(() => {});
    }
    schedule(true);
  });

  const link: TeamLink = {
    async read(project) {
      const state = keep(project, await invoke<TeamState>("read_team", { project }));
      if (state.team.on) void look();
      schedule();
      return state;
    },
    of: (project) => teams.get(project),
    async set(project, next) {
      const state = keep(project, await invoke<TeamState>("set_team", { project, ...next }));
      if (!next.on || !state.team.agents.includes("gemini")) await link.stopAll(project).catch(() => {});
      schedule();
      return state;
    },
    pickFolder: async (project, title) => keep(project, await invoke<TeamState>("pick_team_folder", { project, title })),
    ready: () => ready,
    look,
    body(project) {
      const state = teams.get(project);
      if (!state?.team.on) return {};
      void look();
      schedule(true);
      const agents = state.team.agents.filter(() => ready === "ok");
      return agents.length > 0 ? { team: { deviceId: state.device, agents } } : {};
    },
    subscribe(told) {
      listeners.add(told);
      return () => void listeners.delete(told);
    },
    runs: () => runs,
    async allow(id) {
      const res = await post(id, "allow");
      // Somebody else answered it, or it is over.
      if (res.ok || res.status === 409) drop(id);
      schedule(true);
    },
    decide: (id, request, option) => invoke("decide_permission", { agent: "gemini", key: keyOf(id), id: request, option }),
    async stop(id) {
      const work = working.get(id);
      if (work) return halt(work);
      const res = await ask(`/api/agent/subagents/${encodeURIComponent(id)}/stop`, { method: "POST" });
      if (res.ok || res.status === 404) drop(id);
    },
    async stopAll(project) {
      const each = await Promise.allSettled(runs.filter((r) => r.project === project && r.state !== "sending").map((r) => link.stop(r.id)));
      const failed = each.find((e) => e.status === "rejected");
      if (failed) throw failed.reason;
    },
  };
  return link;
}
