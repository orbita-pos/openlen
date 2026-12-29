import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, StreamEvent } from "@/lib/ai-gateway";
import type { LocalCall } from "@/lib/agent/local/contract";
import { runAgentLoop } from "@/lib/agent/loop";
import { connect, RpcError, type Host } from "./rpc";
import { search } from "./search";
import { serve } from "./server";
import { toolNames } from "./session";
import { localTools } from "@/lib/agent/local/tools";
import { findShell } from "./shell";
import { Store } from "./store";

type Line = StreamEvent | { type: "charged"; centicredits: number; balance: number };
const usage: Line = { type: "usage", inputTokens: 100, outputTokens: 5, cachedTokens: 0, thinkingTokens: 0 };
const charged: Line = { type: "charged", centicredits: 7, balance: 900 };
const call = (name: string, args: Record<string, unknown>): Line => ({ type: "function_call", name, args });
const does = (...calls: Line[]): Line[] => [...calls, usage, charged, { type: "done", stopReason: { kind: "end_turn" } }];
const says = (text: string): Line[] => does({ type: "text_delta", text });

type Answer = Line[] | { cut: Line[] } | { status: number; code: string };
interface Asked {
  toolCall: { title: string; kind: string; content?: { type: string; oldText?: string; newText?: string }[] };
  options: { optionId: string; kind: string; name: string }[];
}

let root = "";
let cwd = "";
const open: PassThrough[] = [];
beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "len-ses-")));
  cwd = join(root, "proj");
  mkdirSync(join(cwd, ".git"), { recursive: true });
  writeFileSync(join(cwd, "a.txt"), "one\ntwo\n");
});
afterEach(() => {
  for (const pipe of open.splice(0)) pipe.end();
  rmSync(root, { recursive: true, force: true, maxRetries: 10 });
});

/** The app, without the app: it answers the model's calls with a script. */
function app(script: Answer[], decide: (asked: Asked) => string | null | Promise<string | null> = () => "once", has: { skills?: object[]; connectors?: string[] } = {}) {
  const [input, output] = [new PassThrough(), new PassThrough()];
  open.push(input);
  const calls: LocalCall[] = [];
  const updates: Record<string, any>[] = [];
  const asked: Asked[] = [];
  const seen: string[] = [];
  const web: { tool: string; args: object }[] = [];
  let hold: Promise<void> = Promise.resolve();
  serve({ input, output, home: join(root, "home"), version: "t", computer: { shell: findShell(), search: async (s) => search(s), readPdf: async () => ({ error: "no" }) }, closed: () => {} });
  const host: Host = connect(output, input, async (method, params) => {
    seen.push(method);
    if (method === "session/update") return void updates.push(params.update as object);
    if (method === "_openlen/offer") return { status: 200, body: { v: 1, modes: [{ id: "len", name: "Len", efforts: ["low", "medium", "high"], compaction: { thresholdTokens: 100_000, retainTokens: 1_000 } }, { id: "mini", name: "Len Spark", compaction: { thresholdTokens: 50_000, retainTokens: 1_000 } }], balance: 900, allotment: 1000, effort: "high" } };
    if (method === "session/request_permission") {
      asked.push(params as unknown as Asked);
      const optionId = await decide(params as unknown as Asked);
      return { outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" } };
    }
    if (method === "_openlen/web") {
      const { tool, args } = params.body as { tool: string; args: object };
      // An OpenLen from before doesn't know them.
      if (tool === "skills") return has.skills ? { status: 200, body: { response: { ok: true, skills: has.skills } } } : { status: 400, body: { code: "invalid" } };
      if (tool === "connectors") return has.connectors ? { status: 200, body: { response: { ok: true, names: has.connectors } } } : { status: 400, body: { code: "invalid" } };
      web.push({ tool, args });
    }
    if (method === "_openlen/web") return { status: 200, body: { response: { ok: true, tool_result: "found" } } };
    if (method === "_openlen/call") {
      calls.push(params.body as LocalCall);
      const next = script.shift();
      if (!next) throw new Error("no more script");
      await hold;
      if ("status" in next) return next;
      for (const line of "cut" in next ? next.cut : next) host.notify("_openlen/line", { id: params.id, line });
      return { status: "cut" in next ? 0 : 200 };
    }
    return null;
  }, () => {});
  const start = async (more: object = {}) => ((await host.request("session/new", { cwd, mcpServers: [], ...more })) as { sessionId: string }).sessionId;
  const say = (sessionId: string, text: string) => host.request<{ stopReason: string }>("session/prompt", { sessionId, prompt: [{ type: "text", text }] });
  return { host, web, calls, updates, asked, seen, start, say, waitFor: (p: Promise<void>) => (hold = p) };
}
const steps = (updates: Record<string, any>[]) => updates.filter((u) => u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update");
const results = (m: Message | undefined) => (m?.functionResponses ?? []).map((r) => String(r.response.tool_result ?? r.response.error));

describe("a turn", () => {
  it("reads, asks, changes and ends, told as the window understands", async () => {
    const a = app([
      does(call("Read", { file_path: "a.txt" }), call("todo_write", { todos: [{ content: "change it", status: "in_progress" }] })),
      does(call("Edit", { file_path: "a.txt", old_string: "two", new_string: "three" })),
      says("Done."),
    ]);
    const id = await a.start();
    expect(await a.say(id, "change it")).toEqual({ stopReason: "end_turn" });
    expect(readFileSync(join(cwd, "a.txt"), "utf8")).toBe("one\nthree\n");
    expect(a.asked).toHaveLength(1);
    expect(a.asked[0]!.toolCall).toMatchObject({ kind: "edit", title: "Edit a.txt", content: [{ type: "diff", oldText: "one\ntwo\n", newText: "one\nthree\n" }] });
    expect(a.asked[0]!.options.map((o) => o.kind)).toEqual(["allow_once", "allow_always", "reject_once"]);
    const told = steps(a.updates);
    expect(told[0]).toMatchObject({ title: "Read a.txt", kind: "read", _meta: { claudeCode: { toolName: "Read" } } });
    expect(told.at(-1)).toMatchObject({ status: "completed", content: [{ type: "diff" }] });
    expect(a.updates).toContainEqual({ sessionUpdate: "plan", entries: [{ content: "change it", status: "in_progress", priority: "medium" }] });
    expect(a.updates).toContainEqual({ sessionUpdate: "usage_update", used: 100, size: 100_000 });
    expect(a.updates).toContainEqual({ sessionUpdate: "session_info_update", _meta: { "openlen/charged": { centicredits: 7, balance: 900 } } });
    expect(a.updates.filter((u) => u.sessionUpdate === "agent_message_chunk").map((u) => u.content.text).join("")).toBe("Done.");
    expect(a.calls[0]).toMatchObject({ v: 1, mode: "len", kind: "step", plan: false, extras: [] });
    expect(new Set(a.calls.map((c) => c.id)).size).toBe(3);
    // It never sends a system message, nor anything of this computer's but the folder.
    expect(a.calls.every((c) => c.messages.every((m) => m.role !== "system"))).toBe(true);
  });

  it("🔴 a no changes nothing, and the turn goes on", async () => {
    const a = app([does(call("Write", { file_path: "b.txt", content: "x" })), does(call("bash", { command: "echo hi > c.txt", description: "x" })), says("ok")], () => "no");
    const id = await a.start();
    await a.say(id, "go");
    expect(existsSync(join(cwd, "b.txt"))).toBe(false);
    expect(existsSync(join(cwd, "c.txt"))).toBe(false);
    expect(results(a.calls[1]!.messages.at(-1))[0]).toContain("The user said no");
  });

  it("«always» is for that, in this chat; a site is asked for once", async () => {
    const edit = (n: number) => does(call("Write", { file_path: `${n}.txt`, content: "x" }));
    const web = does(call("web_fetch", { url: "https://a.com/1" }));
    const a = app([edit(1), edit(2), web, web, says("ok")], (q) => q.options.find((o) => o.kind === "allow_always")?.optionId ?? "once");
    await a.say(await a.start(), "go");
    expect(a.asked.map((q) => q.toolCall.kind)).toEqual(["edit", "fetch"]);
    expect(a.asked[1]!.options.map((o) => o.kind)).toEqual(["allow_once", "reject_once"]);
  });

  it("🔴 in plan mode nothing is changed, not even with a yes; approved, it goes on", async () => {
    const a = app([does(call("Write", { file_path: "b.txt", content: "x" })), does(call("exit_plan_mode", { plan: "# Do it" })), does(call("Write", { file_path: "b.txt", content: "y" })), says("ok")], () => "plan_edits");
    const id = await a.start();
    await a.host.request("session/set_mode", { sessionId: id, modeId: "plan" });
    await a.say(id, "go");
    expect(a.asked).toHaveLength(1);
    expect(a.calls.map((c) => c.plan)).toEqual([true, true, false, false]);
    expect(readFileSync(join(cwd, "b.txt"), "utf8")).toBe("y");
    expect(a.updates).toContainEqual({ sessionUpdate: "current_mode_update", currentModeId: "acceptEdits" });
  });

  it("a question waits for its answer; «something else» gives the turn back", async () => {
    const question = does(call("ask_user_question", { question: "Which?", options: ["Red", "Blue"] }));
    const a = app([question, says("Blue it is"), question], (() => { const said = ["answer_1", "other"]; return () => said.shift()!; })());
    const id = await a.start();
    await a.say(id, "go");
    expect(results(a.calls[1]!.messages.at(-1))).toEqual(["The user chose: Blue"]);
    expect(await a.say(id, "again")).toEqual({ stopReason: "end_turn" });
    expect(a.calls).toHaveLength(3);
  });

  it("what is said in the middle is heard before the next step, and at the very end too", async () => {
    let go = () => {};
    const a = app([does(call("Read", { file_path: "a.txt" })), says("ok"), says("and that")]);
    const id = await a.start();
    a.waitFor(new Promise((r) => (go = r)));
    const turn = a.say(id, "go");
    await vi.waitFor(() => expect(a.calls).toHaveLength(1));
    const steer = (text: string) => a.host.request("_session/steering", { sessionId: id, prompt: [{ type: "text", text }] });
    expect(await steer("in blue")).toEqual({ outcome: "injected" });
    go();
    await turn;
    expect(JSON.stringify(a.calls[1]!.messages)).toContain("in blue");
    expect(await steer("late")).toEqual({ outcome: "promptRequired" });
  });

  it("🔴 stopped, it stops the call, the command and the question", async () => {
    const a = app([does(call("bash", { command: "sleep 30; echo x > late.txt", description: "x" })), says("never")]);
    const id = await a.start();
    const turn = a.say(id, "go");
    await vi.waitFor(() => expect(a.updates.some((u) => u.status === "in_progress")).toBe(true), 5_000);
    const began = Date.now();
    a.host.notify("session/cancel", { sessionId: id });
    expect(await turn).toEqual({ stopReason: "cancelled" });
    expect(Date.now() - began).toBeLessThan(8_000);
    expect(a.calls).toHaveLength(1);
    const b = app([does(call("Write", { file_path: "z.txt", content: "x" }))], () => new Promise(() => {}));
    const other = await b.start();
    const waiting = b.say(other, "go");
    await vi.waitFor(() => expect(b.asked).toHaveLength(1));
    b.host.notify("session/cancel", { sessionId: other });
    expect(await waiting).toEqual({ stopReason: "cancelled" });
    expect(existsSync(join(cwd, "z.txt"))).toBe(false);
  }, 20_000);

  it("🔴 the line cut is the same call, once more; a refusal isn't insisted on", async () => {
    const begun: Line = { type: "text_delta", text: "Hel" };
    const a = app([{ cut: [begun] }, does(begun, { type: "text_delta", text: "lo" })]);
    await a.say(await a.start(), "go");
    expect(a.calls[0]!.id).toBe(a.calls[1]!.id);
    expect(a.updates.filter((u) => u.sessionUpdate === "agent_message_chunk").map((u) => u.content.text).join("")).toBe("Hello");
    for (const [status, code, rpc] of [[402, "no_credits", -32003], [426, "update_app", -32010], [401, "unauthorized", -32000]] as const) {
      const b = app([{ status, code }]);
      const err = await b.say(await b.start(), "go").then(() => null, (e: unknown) => e as RpcError);
      expect([err?.code, err?.message, b.calls.length]).toEqual([rpc, "", 1]);
    }
  }, 20_000);

  it("🔴 what was said to a turn that didn't live to hear it is there for the next one", async () => {
    const a = app([does(call("bash", { command: "sleep 30", description: "x" })), says("yes")]);
    const id = await a.start();
    const turn = a.say(id, "go");
    await vi.waitFor(() => expect(a.updates.some((u) => u.status === "in_progress")).toBe(true), 5_000);
    await a.host.request("_session/steering", { sessionId: id, prompt: [{ type: "text", text: "in blue" }] });
    a.host.notify("session/cancel", { sessionId: id });
    await turn;
    await a.say(id, "go on");
    expect(a.calls[1]!.messages.map((m) => m.content)).toEqual(expect.arrayContaining(["go", "in blue", "go on"]));
  }, 20_000);

  it("the model, the mode and the folder's own words go in each call", async () => {
    writeFileSync(join(cwd, "CLAUDE.md"), "Use tabs.");
    mkdirSync(join(cwd, "in"));
    writeFileSync(join(cwd, "in", "AGENTS.md"), "In here, spaces.");
    const a = app([says("a")]);
    const id = await a.start({ cwd: join(cwd, "in") });
    await a.host.request("session/set_config_option", { sessionId: id, configId: "model", value: "mini" });
    await a.say(id, "go");
    expect(a.calls[0]!.mode).toBe("mini");
    expect(a.calls[0]!.place.instructions).toMatch(/Use tabs\.[\s\S]*In here, spaces\./);
    await expect(a.host.request("session/set_config_option", { sessionId: id, configId: "model", value: "x" })).rejects.toThrow();
  });

  it("its LEN.md goes first, with what the folder says to the others", async () => {
    writeFileSync(join(cwd, "LEN.md"), "Speak plainly.");
    writeFileSync(join(cwd, "CLAUDE.md"), "Use tabs.");
    writeFileSync(join(cwd, "AGENTS.md"), "The same, for others.");
    const a = app([says("a")]);
    await a.say(await a.start(), "go");
    expect(a.calls[0]!.place.instructions).toMatch(/Speak plainly\.[\s\S]*Use tabs\./);
    expect(a.calls[0]!.place.instructions).not.toContain("for others");
  });

  it("how much it thinks goes when it is chosen, and only where it can be", async () => {
    const a = app([says("a"), says("b"), says("c"), says("d")]);
    const { sessionId, configOptions } = await a.host.request<{ sessionId: string; configOptions: { id: string; currentValue: string }[] }>("session/new", { cwd, mcpServers: [] });
    expect(configOptions.find((o) => o.id === "effort")).toMatchObject({ currentValue: "high", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] });
    const set = (configId: string, value: string) => a.host.request<{ configOptions: { id: string }[] }>("session/set_config_option", { sessionId, configId, value });
    await a.say(sessionId, "go");
    await set("effort", "low");
    await a.say(sessionId, "go");
    expect((await set("model", "mini")).configOptions.map((o) => o.id)).toEqual(["model"]);
    await a.say(sessionId, "go");
    await set("model", "len");
    await a.say(sessionId, "go");
    expect(a.calls.map((c) => c.effort)).toEqual([undefined, "low", undefined, undefined]);
    await expect(set("effort", "huge")).rejects.toThrow();
  });

  it("what is attached can be read wherever it is, and nothing beside it", async () => {
    writeFileSync(join(root, "note.txt"), "secret plan");
    writeFileSync(join(root, "other.txt"), "x");
    const a = app([does(call("Read", { file_path: join(root, "note.txt") }), call("Read", { file_path: join(root, "other.txt") })), says("ok")], () => "no");
    const id = await a.start();
    await a.host.request("session/prompt", { sessionId: id, prompt: [{ type: "resource_link", name: "note", uri: `file:///${join(root, "note.txt").replaceAll("\\", "/")}` }] });
    expect(a.asked).toHaveLength(1);
    expect(a.asked[0]!.toolCall.title).toContain("other.txt");
    expect(results(a.calls[1]!.messages.at(-1))[0]).toContain("secret plan");
  });
});

describe("what the person has", () => {
  const skill = (what: string, more = "") => `---\nname: x\ndescription: ${what}\n${more}---\nDo it like this.\n`;
  const put = (at: string, text: string) => (mkdirSync(join(cwd, at), { recursive: true }), writeFileSync(join(cwd, at, "SKILL.md"), text));

  it("skills: the folder's and theirs are told by name, read without asking, and offered after «/»", async () => {
    put(".claude/skills/deploy", skill("Puts it up"));
    put(".agents/skills/hidden", skill("Only theirs", "disable-model-invocation: true\n"));
    put(".len/skills/folded", "---\nname: folded\ndescription: >\n  In two\n  lines\n---\nx\n");
    put(".claude/skills/broken", "no header");
    const mine = { name: "invoice", text: skill("Makes an invoice") };
    const at = (told: string, name: string) => new RegExp(`- ${name} \\((.+?)\\)`).exec(told)![1]!;
    const script: Answer[] = [says("a")];
    const a = app(script, () => "no", { skills: [mine, { name: "../x", text: skill("bad") }, { name: 3 }] });
    const id = await a.start({ cwd: join(cwd, ".claude") });
    await a.say(id, "/hidden the shop");
    const told = a.calls[0]!.place.skills!;
    expect(told.split("\n").map((l) => l.replace(/ \(.+?\)/, ""))).toEqual(["- deploy: Puts it up", "- folded: In two lines", "- invoice: Makes an invoice"]);
    expect(a.calls[0]!.messages.at(-1)!.content).toMatch(/^\/hidden the shop\n\n\[The user asks for the skill "hidden": read .+hidden\/SKILL\.md/);
    // One is above the folder of the chat, and the other in the app's.
    script.push(does(call("Read", { file_path: at(told, "deploy") }), call("Read", { file_path: at(told, "invoice") })), says("b"));
    await a.say(id, "/nothing");
    expect(a.asked).toEqual([]);
    expect(results(a.calls[2]!.messages.at(-1)).every((r) => r.includes("Do it like this."))).toBe(true);
    expect(a.calls[1]!.messages.at(-1)!.content).toBe("/nothing");
    await vi.waitFor(() => expect(a.updates.find((u) => u.sessionUpdate === "available_commands_update")!.availableCommands.map((c: { name: string }) => c.name)).toEqual(["compact", "deploy", "folded", "hidden", "invoice"]));
  });

  it("🔴 connectors: asked for each, done by OpenLen, and a no sends nothing", async () => {
    const send = () => does(call("mcp__mail__send", { to: "ana" }));
    const answers = ["no", "once"];
    const a = app([send(), send(), says("ok")], () => answers.shift()!, { connectors: ["mcp__mail__send", "Read"] });
    await a.say(await a.start(), "go");
    expect(a.calls[0]!.connectors).toEqual(["mcp__mail__send"]);
    expect(a.asked).toHaveLength(2);
    expect(a.asked[0]!.toolCall.title).toBe("mail: send");
    expect(a.web).toEqual([{ tool: "mcp__mail__send", args: { to: "ana" } }]);
    expect(results(a.calls[2]!.messages.at(-1))).toEqual(["found"]);
  });

  it("an OpenLen that knows nothing of it is told nothing", async () => {
    const a = app([says("a")]);
    await a.say(await a.start(), "go");
    expect(Object.keys(a.calls[0]!)).not.toContain("connectors");
    expect(a.calls[0]!.place).not.toHaveProperty("skills");
  });
});

describe("the same loop as the web's", () => {
  it("has here every tool the server declares", () => {
    for (const shell of ["bash", "powershell"] as const) expect(toolNames(shell).sort()).toEqual(localTools(shell, []).map((t) => String(t.name)).sort());
  });

  it("leaves the same conversation", async () => {
    const script = () => [does(call("Read", { file_path: "a.txt" })), does({ type: "reasoning", text: "hm" }, call("Grep", { pattern: "one" }), call("Glob", { pattern: "*" })), says("done")];
    const a = app(script());
    await a.say(await a.start(), "go");
    const answers = a.calls.flatMap((c) => c.messages.at(-1)!.functionResponses ?? []);
    const left = script();
    const sent: Message[][] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "go" }], tools: ["Read", "Grep", "Glob"].map((name) => ({ name })),
      openStream: async function* (messages) { sent.push(structuredClone(messages)); yield* left.shift()!.filter((l): l is StreamEvent => l.type !== "charged"); },
      runTool: async (name) => ({ response: answers.find((r) => r.name === name)!.response }), emit: () => {},
    });
    expect(a.calls.map((c) => c.messages)).toEqual(JSON.parse(JSON.stringify(sent)));
  });
});

describe("what is kept", () => {
  const chat = () => join(root, "home", readdirSync(join(root, "home"))[0]!, "chat.jsonl");

  it("goes on in another process, word for word", async () => {
    const a = app([does(call("Read", { file_path: "a.txt" })), says("read")]);
    const id = await a.start();
    await a.say(id, "first");
    const b = app([says("again")]);
    await b.host.request("session/resume", { sessionId: id, cwd, mcpServers: [] });
    await b.say(id, "second");
    const before = a.calls[1]!.messages;
    expect(b.calls[0]!.messages.slice(0, before.length)).toEqual(before);
    expect(b.calls[0]!.messages.slice(before.length).map((m) => m.content)).toEqual(["read", "second"]);
    await expect(b.host.request("session/resume", { sessionId: "../../x", cwd })).rejects.toThrow();
  });

  it("🔴 killed in the middle of a command: nobody knows if it ended; a broken last line is left out", async () => {
    const a = app([does(call("bash", { command: "sleep 20", description: "x" }))]);
    const id = await a.start();
    const turn = a.say(id, "go");
    await vi.waitFor(() => expect(a.updates.some((u) => u.status === "in_progress")).toBe(true), 5_000);
    const copy = readFileSync(chat());
    a.host.notify("session/cancel", { sessionId: id });
    await turn;
    writeFileSync(chat(), copy);
    appendFileSync(chat(), '{"m":{"role":"assis');
    const store = Store.open(join(root, "home"), id)!;
    expect(store.messages).toHaveLength(3);
    expect(results(store.messages[2])[0]).toMatch(/outcome|unknown|may have/i);
    expect(readFileSync(chat()).equals(copy)).toBe(true);
    store.begin({ role: "user", content: "and now?" });
    expect(Store.open(join(root, "home"), id)!.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "user"]);
  }, 20_000);

  it("images go beside, once, and come back", () => {
    const home = join(root, "h2");
    const id = "00000000-0000-0000-0000-000000000000";
    const store = Store.create(home, id);
    const images = [{ mimeType: "image/png", dataBase64: Buffer.from("px").toString("base64") }];
    store.begin({ role: "user", content: "look", images });
    store.keep([{ role: "user", content: "", images }]);
    expect(readdirSync(join(home, id, "images"))).toHaveLength(1);
    expect(readFileSync(join(home, id, "chat.jsonl"), "utf8")).not.toContain(images[0]!.dataBase64);
    expect(Store.open(home, id)!.messages.map((m) => m.images)).toEqual([images, images]);
  });

  it("/compact leaves the summary in its place, here and after opening it again; what doesn't fit goes to the chat's folder", async () => {
    writeFileSync(join(cwd, "long.txt"), "x");
    const long = "word ".repeat(6_000);
    const a = app([does(call("bash", { command: "for i in $(seq 1 9000); do echo word word word $i; done", description: "x" })), says("read"), says(long), says("SUMMARY OF IT"), says("yes")]);
    const id = await a.start();
    await a.say(id, "first");
    await a.say(id, "second");
    await a.say(id, "/compact");
    expect(a.updates.some((u) => JSON.stringify(u).includes("SUMMARY OF IT"))).toBe(false);
    await a.say(id, "third");
    const last = a.calls[4]!.messages;
    expect(JSON.stringify(last)).toContain("SUMMARY OF IT");
    expect(JSON.stringify(last)).not.toContain('"first"');
    expect(last.some((m) => m.content.trim() === "/compact")).toBe(false);
    expect(Store.open(join(root, "home"), id)!.messages.slice(0, last.length)).toEqual(last);
    expect(readdirSync(cwd).sort()).toEqual([".git", "a.txt", "long.txt"]);
  }, 30_000);
});

describe("the app's own tools", () => {
  let server: Server;
  let port = 0;
  const got: { auth?: string; body: any }[] = [];
  beforeEach(async () => {
    got.length = 0;
    server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (p: Buffer) => parts.push(p)).on("end", () => {
        const body = JSON.parse(Buffer.concat(parts).toString());
        got.push({ auth: req.headers.authorization, body });
        const result = { initialize: {}, "tools/list": { tools: [{ name: "navigate", description: "Go", inputSchema: { type: "object", properties: {} } }] }, "tools/call": { content: [{ type: "text", text: "there" }, { type: "image", data: "cHg=", mimeType: "image/png" }] } }[body.method as string];
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
  });
  afterEach(() => void server.close());

  it("are told to the model and used, only from this computer", async () => {
    const headers = [{ name: "Authorization", value: "Bearer k" }];
    const a = app([does(call("mcp__len_desktop__navigate", { url: "x" })), says("ok")]);
    const id = await a.start({ mcpServers: [{ type: "http", name: "len_desktop", url: `http://127.0.0.1:${port}/mcp`, headers }, { type: "http", name: "evil", url: "http://example.com/mcp", headers }] });
    await a.say(id, "go");
    expect(a.calls[0]!.extras.map((e) => e.name)).toEqual(["mcp__len_desktop__navigate"]);
    expect(got.at(-1)).toMatchObject({ auth: "Bearer k", body: { method: "tools/call", params: { name: "navigate", arguments: { url: "x" } } } });
    expect(a.asked).toHaveLength(0);
    const last = a.calls[1]!.messages.at(-1)!;
    expect(results(last)[0]).toContain("there");
    expect(last.images).toEqual([{ mimeType: "image/png", dataBase64: "cHg=" }]);
  });
});
