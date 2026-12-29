import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClaudeHistory, createClaudeRuntime, createDelivered } from "./claude-runtime";
import type { LocalEvent, Run } from "@/components/workspace-v2/chat/runtime/types";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const key = { threadId: "a", runId: "1", projectId: "local" };
const words = { exited: "It closed. Send again to go on.", limit: "Limit reached.", unknown: "Something failed." };
let send: (update: unknown) => void;
beforeEach(() => {
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: { updates: { onmessage: typeof send } }) => {
    if (command === "start_run") send = (update) => args.updates.onmessage(update);
  });
});
afterEach(() => vi.restoreAllMocks());

const start = () => createClaudeRuntime(words).start(key, "hi");
async function all(run: Run) {
  const events: LocalEvent[] = [];
  for await (const event of run.events) events.push(event);
  return events;
}
const update = (seq: number, event: object, of = key) => send({ key: of, seq, event });
const ok = { kind: "end", reason: "ok", code: null, detail: null };

it("asks for the turn with its key and its words, and nothing else", async () => {
  const run = start();
  update(0, ok);
  expect(await all(run)).toEqual([{ kind: "end", reason: "ok" }]);
  expect(native.invoke).toHaveBeenCalledWith("start_run", { key, text: "hi", updates: expect.anything() });
});

it("keeps what arrives before anybody reads, in order", async () => {
  const run = start();
  update(0, { kind: "delta", text: "Hel" });
  update(1, { kind: "tool", id: "t", label: "Read a.txt", state: "running" });
  update(2, { kind: "delta", text: "lo" });
  update(3, ok);
  expect((await all(run)).map((e) => e.kind)).toEqual(["delta", "tool", "delta", "end"]);
});

it("partialThenFullNoDuplicate: a repeated update or another turn's is not shown", async () => {
  const run = start();
  update(0, { kind: "delta", text: "one" });
  update(0, { kind: "delta", text: "one" });
  update(1, { kind: "delta", text: "not mine" }, { ...key, runId: "2" });
  update(1, { kind: "delta", text: "two" });
  update(2, ok);
  update(3, { kind: "delta", text: "late" });
  expect(await all(run)).toEqual([{ kind: "delta", text: "one" }, { kind: "delta", text: "two" }, { kind: "end", reason: "ok" }]);
});

it("says why it ended: the agent's own words first, then ours", async () => {
  for (const [end, message] of [
    [{ reason: "failed", code: "exited", detail: null }, words.exited],
    [{ reason: "failed", code: "agent", detail: "Usage limit reached" }, "Usage limit reached"],
    [{ reason: "limit", code: "limit", detail: null }, words.limit],
    [{ reason: "failed", code: "new-code", detail: null }, words.unknown],
  ] as const) {
    const run = start();
    update(0, { kind: "end", ...end });
    expect(await all(run)).toEqual([{ kind: "end", reason: end.reason, message }]);
  }
});

it("a start that is refused ends the turn", async () => {
  native.invoke.mockRejectedValue("busy");
  expect(await all(start())).toEqual([{ kind: "end", reason: "failed", message: words.unknown }]);
});

it("stops after the start has arrived, and decides with the exact option", async () => {
  let started!: () => void;
  native.invoke.mockImplementationOnce(() => new Promise<void>((r) => { started = r; }));
  const run = start();
  const stopping = run.cancel();
  await Promise.resolve();
  expect(native.invoke).toHaveBeenCalledTimes(1);
  started();
  await stopping;
  expect(native.invoke).toHaveBeenLastCalledWith("cancel_run", { key });
  await run.decide("p1", "allow_once");
  expect(native.invoke).toHaveBeenLastCalledWith("decide_permission", { key, id: "p1", option: "allow_once" });
});

it("a question goes to the panel as it came, and its answer with what was said", async () => {
  const asked = vi.fn();
  const run = createClaudeRuntime(words, { notices: { began() {}, asked, settled() {}, ended() {} }, reply: () => "other" }).start(key, "hi");
  const questions = [{ id: "question_0", question: "Which colour?", options: [{ label: "Red" }], multiSelect: false }];
  update(0, { kind: "permission", id: "p1", title: "Which colour?", detail: null, options: [], openlen: null, site: null, questions });
  update(1, ok);
  expect((await all(run))[0]).toMatchObject({ kind: "permission", id: "p1", questions });
  expect(asked).toHaveBeenCalledWith("a", "p1", "Which colour?", true);
  const answers = [{ id: "question_0", selected: ["Red"] }];
  await run.decide("p1", "answer", answers);
  expect(native.invoke).toHaveBeenLastCalledWith("decide_permission", { key, id: "p1", option: "answer", answers });
});

it("paints what was kept: whole, stopped, failed or cut by a sudden close", async () => {
  const kept = (id: string, end: unknown) => ({ id, text: `q${id}`, answer: `a${id}`, tools: [{ id: "t", label: "Read a", state: "running" }, { id: "u", label: "npm test", state: "failed", output: "Exit code 1" }], started: 1000, ended: end ? 3000 : null, end });
  native.invoke.mockImplementation(async (command: string) =>
    command === "read_thread"
      ? [kept("1", { reason: "ok", code: null, detail: null }), kept("2", { reason: "cancelled", code: null, detail: null }), kept("3", { reason: "failed", code: "exited", detail: null }), kept("4", null)]
      : undefined);
  const turns = await createClaudeHistory({ unknown: "?", exited: "Closed", interrupted: "Cut" }, "Stopped").read("a");
  expect(turns.map((t) => [t.status, t.errorText])).toEqual([["applied", undefined], ["error", "Stopped"], ["error", "Closed"], ["error", "Cut"]]);
  expect(turns[0]).toMatchObject({ userText: "q1", assistantReasoning: "a1", durationMs: 2000, actions: [{ tool: "local", label: "Read a", status: "error" }, { label: "npm test", output: "Exit code 1" }] });
});

it("says why the chats can't be listed, and that one at work isn't deleted", async () => {
  native.invoke.mockImplementation(async (command: string) => { throw command === "delete_thread" ? "busy" : "signedOut"; });
  const onList = vi.fn();
  const history = createClaudeHistory({ unknown: "?" }, "Stopped", onList);
  await expect(history.list()).rejects.toBe("signedOut");
  expect(onList).toHaveBeenCalledWith("signedOut");
  await expect(history.remove("a")).resolves.toBe("busy");
});

it("what changed and the way of asking go to the window, not to the conversation", async () => {
  const onChange = vi.fn();
  const onMode = vi.fn();
  const run = createClaudeRuntime(words, { onChange, onMode }).start(key, "hi");
  const edits = [{ path: "C:/a", line: 1, old: "x", new: "y", long: false }];
  update(0, { kind: "change", id: "t", edits });
  update(1, { kind: "mode", mode: "acceptEdits" });
  update(2, ok);
  expect(await all(run)).toEqual([{ kind: "end", reason: "ok" }]);
  expect(onChange).toHaveBeenCalledWith("a", [{ id: "t", edits }], key.runId);
  expect(onMode).toHaveBeenCalledWith("a", "acceptEdits");
});

it("adds to the turn with its key, once it has begun and while it goes on", async () => {
  let begun = () => {};
  native.invoke.mockImplementation((command: string, args: { updates: { onmessage: typeof send } }) => {
    if (command !== "start_run") return Promise.resolve(true);
    send = (update) => args.updates.onmessage(update);
    return new Promise<void>((r) => { begun = r; });
  });
  const run = start();
  const added = run.add!("blue", ["data:image/png;base64,AA#7"]);
  await Promise.resolve();
  expect(native.invoke).not.toHaveBeenCalledWith("add_to_run", expect.anything());
  begun();
  expect(await added).toBe(true);
  expect(native.invoke).toHaveBeenLastCalledWith("add_to_run", { key, text: "blue", files: ["7"] });
  native.invoke.mockClear();
  update(0, ok);
  await all(run);
  expect(await run.add!("late", [])).toBe(false);
  expect(native.invoke).not.toHaveBeenCalled();
});

it("reads again what was added and the list as it was", async () => {
  native.invoke.mockResolvedValue([{ id: "1", text: "paint", added: ["blue", "matte"], answer: "", tools: [], tasks: [{ content: "Door", status: "completed" }], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }]);
  const [turn] = await createClaudeHistory(words, "Stopped").read("a");
  expect(turn!.userText).toBe("paint\n↳ blue\n↳ matte");
  expect(turn!.actions).toEqual([{ tool: "todo_write", status: "done", summary: "", todos: [{ content: "Door", status: "completed" }] }]);
});

it("a helper and the files it gives are told live and kept, and Rust is asked for a file by its name", async () => {
  const file = { id: "1-0", path: "C:\\w\\menu.pdf", name: "menu.pdf", size: 9, description: "The menu" };
  const url = "len-given:codex/a/1-0";
  const run = createClaudeRuntime(words, {}, native.invoke, "codex").start(key, "hi");
  update(0, { kind: "tool", id: "h", label: "Look", state: "running", does: "think", helper: true });
  update(1, { kind: "tool", id: "s", label: "Read", state: "done", does: "read", of: "h" });
  update(2, { kind: "delivered", files: [file] });
  update(3, ok);
  expect(await all(run)).toMatchObject([{ id: "h", helper: true }, { id: "s", of: "h" }, { kind: "delivered", files: [{ url, name: "menu.pdf", size: 9, description: "The menu" }] }, { kind: "end" }]);

  const tools = [{ id: "h", label: "Look", state: "done", helper: true, output: "Fine" }, { id: "s", label: "Read", state: "done", of: "h" }];
  native.invoke.mockImplementation(async (command: string) => (command === "read_thread" ? [{ id: "1", text: "q", answer: "a", tools, delivered: [file], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }] : new ArrayBuffer(9)));
  const none = async () => () => undefined;
  const [turn] = await createClaudeHistory(words, "Stopped", undefined, undefined, undefined, native.invoke, undefined, none, undefined, undefined, "codex").read("a");
  expect(turn!.actions).toMatchObject([{ label: "Look", output: "Fine", helper: { steps: [{ label: "Read" }] } }, { delivered: [{ url }] }]);

  const given = createDelivered({ show: "Show", why: { unknown: "?", fileGone: "Gone" } }, native.invoke);
  expect((await given.load(url)).size).toBe(9);
  expect(native.invoke).toHaveBeenLastCalledWith("read_delivered", { agent: "codex", id: "a", file: "1-0" });
  native.invoke.mockRejectedValue("fileGone");
  await expect(given.show(url)).rejects.toBe("Gone");
});
