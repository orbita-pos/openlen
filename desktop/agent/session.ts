// A CONVERSATION WITH LEN IN A FOLDER: the web's own loop, with this computer's tools. Every step goes through `permissions.ts`
// before it is taken, whatever the model or the server say.
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { version as system } from "node:os";
import type { InlineImage, Message, StreamEvent } from "@/lib/ai-gateway";
import { ASK_USER_QUESTION } from "@/lib/agent/ask-user-question";
import { CHARS_PER_TOKEN } from "@/lib/agent/compaction/estimate";
import { parseCompactCommand } from "@/lib/agent/compaction/manual";
import { POST_COMPACT_MAX_FILES, restoredFilesMessage } from "@/lib/agent/compaction/restore-files";
import { SPILL_MAX_INLINE_TOKENS } from "@/lib/agent/compaction/spill";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import { runAgentLoop, type AgentStreamEvent } from "@/lib/agent/loop";
import { NIVELES, type NivelEsfuerzo } from "@/lib/agent/esfuerzo";
import { EXTRA_NAME, LOCAL_CONTRACT, MAX_CONNECTOR_TOOLS, type LocalOffer } from "@/lib/agent/local/contract";
import { EXIT_PLAN_MODE } from "@/lib/agent/plan-mode";
import { TODO_WRITE } from "@/lib/agent/todo-list";
import { toolTodoWrite } from "@/lib/agent/todo-write";
import type { ToolOutcome } from "@/lib/agent/tools";
import { AppTools } from "./app-tools";
import { Brain, type Refusal } from "./brain";
import { Disk, FILE_TOOLS, type Change, type FileTool, type ReadPdf } from "./disk";
import { instructionsOf } from "./instructions";
import { absolute, isNetwork, realOf, toPosix } from "./paths";
import { decide, type Mode, type Where } from "./permissions";
import { RpcError, type Host } from "./rpc";
import type { Search } from "./search";
import type { Resultado } from "@/lib/agent/ficheros/resultado";
import { Shells, type Shell } from "./shell";
import type { Skills } from "./skills";
import { changeOf, saidBy, serviceTitle, stepOf } from "./steps";
import type { Store } from "./store";

export interface Computer {
  readonly shell: Shell;
  search(s: Search, signal?: AbortSignal): Promise<Resultado>;
  readonly readPdf: ReadPdf;
  readonly env?: NodeJS.ProcessEnv;
}
export interface Block {
  readonly type: string;
  readonly text?: string;
  readonly uri?: string;
  readonly name?: string;
  readonly data?: string;
  readonly mimeType?: string;
  readonly resource?: { readonly uri: string; readonly mimeType?: string; readonly blob?: string; readonly text?: string };
}
interface Turn {
  readonly id: string;
  readonly stop: AbortController;
  readonly steering: string[];
}

/** What the app tells apart. The first two are the ACP's own. */
export const CODES: Readonly<Record<Refusal, number>> = {
  unauthorized: -32000, no_credits: -32003, update_app: -32010, busy: -32011, plan: -32012, off: -32013, network: -32014, too_big: -32015, invalid: -32603, server: -32603,
};
/** The server is who declares them (`lib/agent/local/tools.ts`): here only how they are called. */
export const toolNames = (shell: "bash" | "powershell"): string[] => [...FILE_TOOLS, shell, "bash_output", "kill_shell", ASK_USER_QUESTION, EXIT_PLAN_MODE, TODO_WRITE, "web_search", "web_fetch"];
const STOPPED: Message = { role: "user", content: "[Request interrupted by user]" };
/** What is waited for what the person has in OpenLen: the chat goes on without it. */
export const LIST_MS = 5_000;
const MODES: readonly string[] = ["default", "acceptEdits", "plan"];

const answer = (ok: boolean, text: string): ToolOutcome => ({ response: ok ? { ok, [CLAVE_TOOL_RESULT]: text } : { ok, error: text.slice(0, 400), [CLAVE_TOOL_RESULT]: text } });

export class Session {
  mode: Mode = "default";
  model: string;
  private effort: NivelEsfuerzo | undefined;
  /** Null: OpenLen hasn't said. */
  private connectors: ReadonlySet<string> | null = null;
  private readonly folders: string[];
  private readonly always = new Set<string>();
  private readonly outputs: string;
  private readonly disk: Disk;
  private readonly shells: Shells;
  private readonly brain: Brain;
  private readonly instructions: string | null;
  private turn: Turn | null = null;
  /** What the turn has added to the conversation, as it goes. */
  private own: () => Message[] = () => [];

  constructor(
    readonly id: string,
    private readonly cwd: string,
    more: readonly string[],
    private readonly o: { host: Host; offer: LocalOffer; store: Store; computer: Computer; apps: AppTools; skills: Skills; version: string },
  ) {
    this.folders = [cwd, ...more.flatMap((f) => realOf(f) ?? [])];
    this.outputs = join(o.store.folder, "outputs");
    this.instructions = instructionsOf(cwd);
    this.disk = new Disk({ cwd, search: o.computer.search, readPdf: o.computer.readPdf });
    this.shells = new Shells({ shell: o.computer.shell, cwd, folders: this.folders, scratch: this.outputs, env: o.computer.env });
    this.model = o.offer.modes[0]!.id;
    // One of the repository's, above the folder of the chat.
    for (const at of o.skills.paths) this.always.add(`read:${at.toLowerCase()}`);
    const skills = o.skills.catalog;
    this.brain = new Brain({
      host: o.host,
      contract: LOCAL_CONTRACT,
      shape: () => ({
        chat: id,
        mode: this.model as LocalOffer["modes"][number]["id"],
        plan: this.mode === "plan",
        shell: o.computer.shell.kind,
        place: { cwd: o.computer.shell.kind === "bash" ? toPosix(cwd) : cwd, platform: system(), instructions: this.instructions, ...(skills ? { skills } : {}) },
        extras: o.apps.extras,
        ...(this.effort && this.efforts.includes(this.effort) ? { effort: this.effort } : {}),
        ...(this.connectors ? { connectors: [...this.connectors] } : {}),
      }),
      charged: (centicredits, balance) => this.tell({ sessionUpdate: "session_info_update", _meta: { "openlen/charged": { centicredits, balance } } }),
      used: (used) => this.tell({ sessionUpdate: "usage_update", used, size: this.policy.thresholdTokens }),
    });
  }

  get options(): unknown[] {
    const { modes } = this.o.offer;
    return [
      { id: "model", name: "Model", category: "model", type: "select", currentValue: this.model, options: modes.map((m) => ({ value: m.id, name: m.name })) },
      ...(this.efforts.length > 0
        ? [{ id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: this.effort ?? this.o.offer.effort ?? "high", options: this.efforts.map((e) => ({ value: e, name: e })) }]
        : []),
    ];
  }

  /** Those the model it answers with lets choose. */
  private get efforts(): readonly NivelEsfuerzo[] {
    return this.o.offer.modes.find((m) => m.id === this.model)?.efforts ?? [];
  }

  setMode(mode: unknown): void {
    if (typeof mode !== "string" || !MODES.includes(mode)) throw new RpcError(-32602, "unknown mode");
    this.mode = mode as Mode;
  }

  setModel(model: unknown): void {
    if (!this.o.offer.modes.some((m) => m.id === model)) throw new RpcError(-32602, "unknown model");
    this.model = model as string;
    // What was chosen went with the other: the window says it again if it still holds.
    this.effort = undefined;
  }

  setEffort(effort: unknown): void {
    if (!NIVELES.includes(effort as NivelEsfuerzo)) throw new RpcError(-32602, "unknown effort");
    this.effort = effort as NivelEsfuerzo;
  }

  line(id: unknown, line: unknown): void {
    this.brain.line(id, line);
  }

  cancel(): void {
    this.turn?.stop.abort();
  }

  async close(): Promise<void> {
    this.cancel();
    await this.shells.killAll();
  }

  /** True: Len will hear it in this turn. */
  steer(blocks: readonly Block[]): boolean {
    if (!this.turn || this.turn.stop.signal.aborted) return false;
    const { text: said, images } = this.hear(blocks);
    const text = this.o.skills.asked(said);
    this.turn.steering.push(images.length > 0 ? `${text}\n[Read the attached images to see them.]` : text);
    return true;
  }

  async prompt(blocks: readonly Block[]): Promise<{ stopReason: string }> {
    if (this.turn) throw new RpcError(-32600, "It is still answering.");
    const turn: Turn = { id: randomUUID(), stop: new AbortController(), steering: [] };
    this.turn = turn;
    try {
      const { text, images } = this.hear(blocks);
      await this.findConnectors(turn.stop.signal);
      let end = await this.round({ role: "user", content: this.o.skills.asked(text), ...(images.length > 0 ? { images } : {}) }, turn);
      // Said when it was already closing.
      while (end === "end_turn" && turn.steering.length > 0) end = await this.round({ role: "user", content: turn.steering.splice(0).join("\n\n") }, turn);
      return { stopReason: end };
    } finally {
      // Said, and the turn ended before hearing it: it is there for the next one.
      if (turn.steering.length > 0) this.o.store.begin({ role: "user", content: turn.steering.splice(0).join("\n\n") });
      this.turn = null;
    }
  }

  /** The services the person has connected in OpenLen: they may have added one since the last message. */
  private async findConnectors(signal: AbortSignal): Promise<void> {
    const asked = this.web("connectors", {}, randomUUID()).catch(() => null);
    const said = await until(asked, AbortSignal.any([signal, AbortSignal.timeout(LIST_MS)]));
    const names = said?.body?.response?.names;
    if (!Array.isArray(names)) return;
    // One called like the app's would be taken for it.
    const own = new Set(this.o.apps.extras.map((e) => e.name.split("__")[1]));
    this.connectors = new Set(names.filter((n): n is string => typeof n === "string" && EXTRA_NAME.test(n) && !own.has(n.split("__")[1])).slice(0, MAX_CONNECTOR_TOOLS));
  }

  private web(tool: string, args: Record<string, unknown>, turn: string) {
    return this.o.host.request<{ status: number; body?: { response?: ToolOutcome["response"]; images?: ToolOutcome["images"]; code?: string } }>("_openlen/web", { body: { tool, args, turn } });
  }

  private get policy() {
    return this.o.offer.modes.find((m) => m.id === this.model)!.compaction;
  }

  private tell(update: object): void {
    this.o.host.notify("session/update", { sessionId: this.id, update });
  }

  private say(text: string): void {
    if (text) this.tell({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  }

  /** What the app sends, in one message. What the person attaches may be read, wherever it is. */
  private hear(blocks: readonly Block[]): { text: string; images: InlineImage[] } {
    const images: InlineImage[] = [];
    const said = blocks.flatMap((b): string[] => {
      if (b.type === "text") return b.text ? [b.text] : [];
      if (b.type === "image" && b.data && b.mimeType) return images.push({ mimeType: b.mimeType, dataBase64: b.data }), [];
      const uri = b.type === "resource_link" ? b.uri : b.resource?.uri;
      const at = uri && pathOf(uri);
      if (!at) return [];
      const real = realOf(at);
      if (real) this.always.add(`read:${real.toLowerCase()}`);
      const { mimeType = "", blob, text } = b.resource ?? {};
      if (blob && /^image\/(png|jpeg|gif|webp)$/.test(mimeType)) images.push({ mimeType, dataBase64: blob });
      const inside = text ?? (blob && mimeType === "text/plain" ? Buffer.from(blob, "base64").toString("utf8") : null);
      return [inside === null ? `[Attached by the user: ${toPosix(at)}]` : `<file path="${toPosix(at)}">\n${inside}\n</file>`];
    });
    return { text: said.join("\n\n"), images };
  }

  private async round(said: Message, turn: Turn): Promise<string> {
    const { store } = this.o;
    const { signal } = turn.stop;
    const compact = said.images ? null : parseCompactCommand(said.content);
    // The command isn't for the model: the loop takes it off.
    const messages = compact ? [...store.begin(null), said] : store.begin(said);
    this.own = () => [];
    const ask = (kind: "step" | "close", all: Message[], unlock?: "high"): AsyncIterable<StreamEvent> => {
      store.keep(this.own());
      return this.brain.open(kind, all, signal, unlock);
    };
    const result = await runAgentLoop({
      messages,
      tools: [...toolNames(this.o.computer.shell.kind), ...this.o.apps.extras.map((e) => e.name), ...(this.connectors ?? [])].map((name) => ({ name })),
      signal,
      openStream: (all, opts) => ask("step", all, opts?.effortUnlock),
      closeOut: (all) => ask("close", all),
      liveTranscript: (read) => (this.own = read),
      leerDireccion: () => (turn.steering.length > 0 ? turn.steering.splice(0).join("\n\n") : null),
      spill: { maxInlineTokens: SPILL_MAX_INLINE_TOKENS, folder: `${toPosix(this.outputs)}/${turn.id}`, save: (path, text) => this.leave(path, text) },
      compaction: {
        policy: this.policy,
        firstIndex: 0,
        recoveryFolder: toPosix(this.outputs),
        saveRecovery: (path, text) => this.leave(path, text),
        saveMark: async (mark) => store.summarized(mark, this.own().slice(0, mark.fromTranscript)),
        restoreFiles: async (paths) => {
          this.disk.forget();
          const files = [];
          for (const path of paths.slice(0, POST_COMPACT_MAX_FILES)) {
            // Only what may be read without asking comes back by itself.
            if (decide({ tool: "Read", args: { file_path: path } }, this.where).say !== "allow") continue;
            const { response, images } = await this.disk.run("Read", { file_path: path });
            const output = response.ok && !images ? String(response[CLAVE_TOOL_RESULT]) : null;
            files.push({ path, output, tokens: Math.ceil((output?.length ?? 0) / CHARS_PER_TOKEN) });
          }
          return restoredFilesMessage(files);
        },
      },
      ...(compact ? { manualCompaction: compact } : {}),
      runTool: (name, args) => this.run(name, args, turn),
      emit: (ev: AgentStreamEvent) => {
        if (ev.type === "text") this.say(ev.text);
        else if (ev.type === "retry" && ev.discardChars > 0) this.say("\n\n");
        // Pruned, what was read is no longer whole in front of it.
        else if (ev.type === "compaction" && !ev.summarized) this.disk.forget();
      },
    });
    store.keep(result.transcripcion ?? []);
    if (signal.aborted) {
      store.keep([...(result.transcripcion ?? []), STOPPED]);
      return "cancelled";
    }
    if (this.brain.refusal) throw new RpcError(CODES[this.brain.refusal], "");
    if (result.errorCode === "truncated") return "max_tokens";
    if (result.terminalError) throw new RpcError(CODES.server, "");
    if (compact) this.say("Compacting completed.");
    return "end_turn";
  }

  private async leave(path: string, text: string): Promise<boolean> {
    const at = absolute(path, this.cwd);
    if ("error" in at) return false;
    await fs.mkdir(dirname(at.path), { recursive: true });
    await fs.writeFile(at.path, text);
    return true;
  }

  private get where(): Where {
    return { mode: this.mode, folders: this.folders, outputs: realOf(this.outputs) ?? undefined, cwd: this.cwd, always: this.always, connectors: this.connectors ?? undefined };
  }

  private async run(name: string, args: Record<string, unknown>, turn: Turn): Promise<ToolOutcome> {
    const { signal } = turn.stop;
    if (signal.aborted) return answer(false, "Stopped by the user before it began.");
    if (name === TODO_WRITE) {
      const done = toolTodoWrite(args);
      if (done.todos) this.tell({ sessionUpdate: "plan", entries: done.todos.map((t) => ({ content: t.content, status: t.status, priority: "medium" })) });
      return done;
    }
    if (name === ASK_USER_QUESTION) return this.question(args, signal);
    if (name === EXIT_PLAN_MODE) return this.plan(args, signal);

    const isCommand = name === "bash" || name === "powershell";
    const where = isCommand ? { ...this.where, cwd: this.shells.at } : this.where;
    let step = stepOf(`len_${randomUUID()}`, name, args, where.cwd);
    if (this.connectors?.has(name)) step = { ...step, title: serviceTitle(name) };
    const verdict = decide({ tool: name, args }, where);
    if (name === "Edit" || name === "MultiEdit" || name === "Write") {
      // Only looking at a place of the network would already tell it who is here.
      const far = step.locations?.some((l) => isNetwork(l.path)) && verdict.say !== "allow";
      const seen = verdict.say === "deny" || far ? null : await this.disk.preview(name, args);
      if (seen && "failed" in seen) return this.end(step, seen.failed, true);
      if (seen) step = { ...step, ...changeOf(seen.change) };
    }
    this.tell({ sessionUpdate: "tool_call", status: "pending", ...step });
    if (verdict.say === "deny") return this.end(step, answer(false, "Plan mode: nothing is changed until the user approves the plan. Present it with exit_plan_mode."));
    if (verdict.say === "ask") {
      const options = [
        { optionId: "once", name: "Allow", kind: "allow_once" },
        ...(verdict.key && !verdict.sticks ? [{ optionId: verdict.key === "edits" ? "edits" : "always", name: verdict.key === "edits" ? "Allow all edits in this chat" : "Always allow in this chat", kind: "allow_always" }] : []),
        { optionId: "no", name: "Reject", kind: "reject_once" },
      ];
      const said = await this.ask(step, options, signal);
      if (signal.aborted) return this.end(step, answer(false, "Stopped by the user before it began."));
      if (said === null || said === "no") return this.end(step, answer(false, "The user said no to this. Don't look for another way to the same end: ask, or go on with the rest."));
      if (verdict.key && (said !== "once" || verdict.sticks)) this.always.add(verdict.key);
      // It may have been told to only plan while it was asked.
      if (decide({ tool: name, args }, { ...where, mode: this.mode }).say === "deny") return this.end(step, answer(false, "Plan mode: nothing is changed until the user approves the plan."));
    }
    if (!(FILE_TOOLS as readonly string[]).includes(name) || step.kind === "edit") this.o.store.about(this.own());
    this.tell({ sessionUpdate: "tool_call_update", toolCallId: step.toolCallId, status: "in_progress" });
    return this.end(step, await this.take(name, args, turn).catch((err: unknown) => answer(false, `It failed: ${err instanceof Error ? err.message : "error"}`)));
  }

  private end(step: ReturnType<typeof stepOf>, outcome: ToolOutcome & { change?: Change }, whole = false): ToolOutcome {
    const { change, ...said } = outcome;
    this.tell({
      ...(whole ? { sessionUpdate: "tool_call", ...step } : { sessionUpdate: "tool_call_update", toolCallId: step.toolCallId }),
      status: said.response.ok === false ? "failed" : "completed",
      ...(change ? changeOf(change) : { content: [...(said.response.ok === false ? [] : (step.content ?? [])), ...saidBy(said)] }),
    });
    return said;
  }

  private async take(name: string, args: Record<string, unknown>, turn: Turn): Promise<ToolOutcome> {
    const { signal } = turn.stop;
    if ((FILE_TOOLS as readonly string[]).includes(name)) return this.disk.run(name as FileTool, args, signal);
    if (this.connectors?.has(name)) {
      const done = await until(this.web(name, args, turn.id), signal);
      if (!done) return answer(false, "Stopped by the user. It may have been done: check before asking for it again.");
      const { response, images, code } = done.body ?? {};
      if (!response) return answer(false, `OpenLen didn't answer (${code ?? "network"}). It may have been done: check before asking for it again.`);
      return { response, ...(images?.length ? { images } : {}) };
    }
    if (name.startsWith("mcp__")) return this.o.apps.run(name, args, signal);
    switch (name) {
      case "bash":
      case "powershell":
        if (name !== this.o.computer.shell.kind) return answer(false, `Commands here run with ${this.o.computer.shell.kind}.`);
        return this.shells.run(String(args.command ?? ""), { timeout: Number(args.timeout) || undefined, background: args.run_in_background === true, signal });
      case "bash_output":
        return this.shells.output(String(args.id));
      case "kill_shell":
        return this.shells.kill(String(args.id));
      case "web_search":
      case "web_fetch": {
        const done = await until(this.web(name, args, turn.id), signal);
        if (!done) return answer(false, "Stopped by the user.");
        return done.body?.response ? { response: done.body.response } : answer(false, `The web can't be reached now (${done.body?.code ?? "network"}).`);
      }
      default:
        return answer(false, `${name} isn't a tool here.`);
    }
  }

  private async ask(toolCall: object, options: readonly object[], signal: AbortSignal): Promise<string | null> {
    const asked = this.o.host.request<{ outcome: { outcome: string; optionId?: string } }>("session/request_permission", { sessionId: this.id, toolCall, options });
    const said = await until(asked, signal);
    return said?.outcome.outcome === "selected" ? (said.outcome.optionId ?? null) : null;
  }

  private async question(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolOutcome> {
    const question = typeof args.question === "string" ? args.question.trim() : "";
    const options = (Array.isArray(args.options) ? args.options : []).filter((o): o is string => typeof o === "string" && o.trim() !== "").slice(0, 4);
    if (!question || options.length < 2) return answer(false, "It needs a question and from 2 to 4 options.");
    const step = { toolCallId: `ask_${randomUUID()}`, title: question, kind: "think", _meta: { claudeCode: { toolName: "AskUserQuestion" } } };
    const said = await this.ask(step, [...options.map((name, i) => ({ optionId: `answer_${i}`, name, kind: "allow_once" })), { optionId: "other", name: "Something else", kind: "reject_once" }], signal);
    const chosen = said?.startsWith("answer_") ? options[Number(said.slice(7))] : undefined;
    if (chosen) return answer(true, `The user chose: ${chosen}`);
    return { ...answer(false, "The user prefers to say it in their own words: stop here and wait for their message."), dismissed: true };
  }

  private async plan(args: Record<string, unknown>, signal: AbortSignal): Promise<ToolOutcome> {
    if (this.mode !== "plan") return answer(false, "This isn't plan mode: go on with the work.");
    const plan = typeof args.plan === "string" ? args.plan.trim() : "";
    if (!plan) return answer(false, "The plan is empty.");
    this.say(`\n\n${plan}\n\n`);
    const step = { toolCallId: `plan_${randomUUID()}`, title: "Go ahead with this plan?", kind: "switch_mode", _meta: { claudeCode: { toolName: "ExitPlanMode" } } };
    const said = await this.ask(
      step,
      [
        { optionId: "plan_edits", name: "Yes, and allow edits in the folder", kind: "allow_always" },
        { optionId: "plan_ask", name: "Yes, and ask me for each change", kind: "allow_once" },
        { optionId: "plan_no", name: "Keep planning", kind: "reject_once" },
      ],
      signal,
    );
    if (said !== "plan_edits" && said !== "plan_ask") {
      return { ...answer(false, "The user didn't approve the plan yet: stop here and wait for what they say about it."), dismissed: true };
    }
    this.mode = said === "plan_edits" ? "acceptEdits" : "default";
    this.tell({ sessionUpdate: "current_mode_update", currentModeId: this.mode });
    return answer(true, "The user approved the plan. Plan mode is over: carry it out.");
  }
}

/** Null: stopped before it came. */
export function until<T>(asked: Promise<T>, signal: AbortSignal): Promise<T | null> {
  return new Promise((yes, no) => {
    const stop = () => yes(null);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    asked.then(yes, no).finally(() => signal.removeEventListener("abort", stop));
  });
}

function pathOf(uri: string): string | null {
  // The app writes them as they are, spaces included.
  const plain = /^file:\/\/\/([a-zA-Z]:\/.*)$/.exec(uri)?.[1];
  if (plain) return plain.replaceAll("/", "\\");
  try {
    return uri.startsWith("file:") ? fileURLToPath(uri) : null;
  } catch {
    return null;
  }
}
