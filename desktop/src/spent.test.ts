import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClaude } from "./claude";
import { stopping, type Aside } from "./spent";
import { loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR).toISOString();
const limit = (used: number, resets: string | number | null = null, of: string | null = null, minutes = 300) => ({ minutes, of, used, resets });
const plan = (...limits: ReturnType<typeof limit>[]) => ({ plan: "pro", limits });
const model = (id: string, name: string) => ({ id, name, efforts: [], more: false, auto: false, credits: false });
const USUAL = { id: null, name: null, chosen: true };
const WORK = { id: "w", name: "Work", chosen: false };

let all: { id: string | null; name: string | null; chosen: boolean }[];
let end: { reason: string; code: string | null; detail: string | null };
let says: Record<string, (args: never) => unknown>;
beforeEach(() => {
  all = [USUAL, WORK];
  end = { reason: "failed", code: "spent", detail: "You've hit your limit" };
  says = {
    list_accounts: () => all,
    list_threads: () => [{ id: "a", title: "A", active: 1, home: null }, { id: "b", title: "B", active: 2, home: "w" }, { id: "c", title: "C", active: 3, home: "w" }],
    read_models: () => ({ models: [model("opus", "Opus 5.6"), model("sonnet", "Sonnet 5.6")], model: "opus", effort: null }),
    start_run: ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) => updates.onmessage({ key, seq: 0, event: { kind: "end", ...end } }),
    read_account_limits: () => plan(limit(100, inHours(2))),
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: never) => says[command]?.(args));
});
afterEach(() => { localStorage.clear(); vi.useRealTimers(); });
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const settled = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

async function begin() {
  const claude = createClaude(await loadText("en"));
  const now: { aside: Aside | null } = { aside: null };
  claude.onAside!((aside) => { now.aside = aside; });
  await claude.history!.list();
  await settled();
  let n = 0;
  const send = async (chat: string) => {
    const run = claude.runtime.start({ threadId: chat, runId: String(++n), projectId: "local" }, "hi");
    for await (const _ of run.events);
    await settled();
  };
  const open = (chat: string) => claude.history!.onOpen!(chat);
  return { claude, now, send, open };
}

it("picks the limit that comes back last", () => {
  const now = Date.now();
  const week = limit(100, inHours(50), null, 10_080);
  expect(stopping(plan(limit(100, inHours(2)), week), [], now)).toEqual(week);
  // One that doesn't say when may be the last of all.
  expect(stopping(plan(limit(100), week), [], now)!.resets).toBeNull();
  expect(stopping(plan(limit(99.9, inHours(2))), [], now)).toBeNull();
  expect(stopping(plan(limit(100, now / 1000 - 5)), [], now)).toBeNull();
  expect(stopping(null, [], now)).toBeNull();
});

it("a limit of one model only counts for that model", async () => {
  says.read_account_limits = () => plan(limit(3), limit(100, null, "Opus"));
  const { claude, now, send, open } = await begin();
  claude.models!.pick("c", { model: "sonnet" });
  claude.models!.pick("b", { model: "opus" });
  open("b");
  await send("b");
  expect(now.aside).toMatchObject({ kind: "spent", account: "w", of: "Opus" });
  open("c");
  expect(now.aside).toBeNull();
  open("b");
  expect(now.aside).not.toBeNull();
  // Another model in the same chat has plan left.
  claude.models!.pick("b", { model: "sonnet" });
  expect(now.aside).toBeNull();
});

it("says it only in the chats of that account, and not in one that hasn't begun", async () => {
  const { now, send, open } = await begin();
  open("b");
  await send("b");
  expect(now.aside).toMatchObject({ kind: "spent", account: "w" });
  expect(asked("read_account_limits")).toEqual([{ account: "w" }]);
  open("c");
  expect(now.aside).not.toBeNull();
  open("a");
  expect(now.aside).toBeNull();
  open("new");
  expect(now.aside).toBeNull();
});

it("without its figures it is said where it happened, with no hour", async () => {
  says.read_account_limits = () => { throw "exited"; };
  const { now, send, open } = await begin();
  open("b");
  await send("b");
  expect(now.aside).toEqual({ kind: "spent", account: "w", of: null, resets: null });
  open("c");
  expect(now.aside).toBeNull();
});

it("asks nothing when the turn failed for another reason, and believes only the figures when it isn't known", async () => {
  const { now, send, open } = await begin();
  open("b");
  end = { reason: "failed", code: "exited", detail: null };
  await send("b");
  expect(asked("read_account_limits")).toEqual([]);
  expect(now.aside).toBeNull();
  end = { reason: "failed", code: "agent", detail: "Usage limit reached" };
  says.read_account_limits = () => plan(limit(60));
  await send("b");
  expect(now.aside).toBeNull();
  says.read_account_limits = () => plan(limit(100, inHours(1)));
  await send("b");
  expect(now.aside).toMatchObject({ kind: "spent" });
});

it("it goes when it is back, by the hour or because a turn ended well", async () => {
  vi.useFakeTimers();
  const { now, send, open } = await begin();
  open("b");
  await send("b");
  expect(now.aside).not.toBeNull();
  await vi.advanceTimersByTimeAsync(2 * HOUR + 1000);
  expect(now.aside).toBeNull();
  says.read_account_limits = () => plan(limit(100, inHours(1)));
  await send("b");
  expect(now.aside).not.toBeNull();
  end = { reason: "ok", code: null, detail: null };
  await send("b");
  expect(now.aside).toBeNull();
});

it("a turn that ends well while the figures are on their way leaves no notice", async () => {
  let late = (_: unknown) => {};
  says.read_account_limits = () => new Promise((r) => { late = r; });
  const { now, send, open } = await begin();
  open("b");
  await send("b");
  end = { reason: "ok", code: null, detail: null };
  await send("b");
  late(plan(limit(100, inHours(1))));
  await settled();
  expect(now.aside).toBeNull();
});

it("with one account it is said too: another agent may go on", async () => {
  all = [USUAL];
  const { now, send, open } = await begin();
  open("a");
  await send("a");
  expect(now.aside).toMatchObject({ kind: "spent", account: null });
  expect(asked("read_account_limits")).toHaveLength(1);
});

it("going on in another prepares a chat, and never chooses nor sends", async () => {
  says.continue_with = () => [{ id: "9", name: "conversation.md", size: 12, image: null }];
  const turn = (id: string, text: string) => ({ id, text, answer: "", tools: [], started: 1, ended: 2, end: null });
  says.read_earlier = () => [{ of: "claude", turns: [turn("1", "first"), turn("2", "second")], gone: false }];
  const { claude, now, send, open } = await begin();
  open("a");
  await send("a");
  const start = await claude.continueWith!("a", "w");
  expect(asked("continue_with")).toEqual([{ from: "a", id: start.id, account: "w" }]);
  expect(start.draft).toBe("Go on from where we left off.\n\nsecond");
  expect(start.files).toEqual([{ url: "len-file:#9", name: "conversation.md", size: 12 }]);
  open(start.id);
  expect(now.aside).toEqual({ kind: "given", account: "w" });
  expect(claude.accounts!.of(start.id)).toBe("w");
  // Also after the chats are listed again, where it isn't yet.
  await claude.history!.list();
  expect(claude.accounts!.of(start.id)).toBe("w");
  expect(claude.accounts!.of("another")).toBeNull();
  expect(asked("choose_account")).toEqual([]);
  expect(asked("start_run")).toHaveLength(1);
});

it("a chat's notice goes when its own limit is back, though another model's isn't", async () => {
  vi.useFakeTimers();
  says.read_account_limits = () => plan(limit(100, inHours(2)), limit(100, inHours(70), "Opus"));
  const { claude, now, send, open } = await begin();
  claude.models!.pick("b", { model: "sonnet" });
  open("b");
  await send("b");
  expect(now.aside).toMatchObject({ kind: "spent", of: null });
  await vi.advanceTimersByTimeAsync(2 * HOUR + 1000);
  expect(now.aside).toBeNull();
});

it("one without an hour doesn't stay for ever, and newer figures are believed", async () => {
  vi.useFakeTimers();
  says.read_account_limits = () => { throw "exited"; };
  const { claude, now, send, open } = await begin();
  open("b");
  await send("b");
  expect(now.aside).not.toBeNull();
  await vi.advanceTimersByTimeAsync(HOUR + 1000);
  expect(now.aside).toBeNull();
  await send("b");
  expect(now.aside).not.toBeNull();
  await vi.advanceTimersByTimeAsync(61_000);
  says.read_account_limits = () => plan(limit(3));
  claude.accounts!.look();
  await settled();
  expect(now.aside).toBeNull();
});

it("what happens in another chat doesn't lose the figures that are on their way", async () => {
  let late = (_: unknown) => {};
  says.read_account_limits = () => new Promise((r) => { late = r; });
  const { claude, now, send, open } = await begin();
  claude.models!.pick("c", { model: "sonnet" });
  claude.models!.pick("b", { model: "opus" });
  open("b");
  await send("b");
  end = { reason: "failed", code: "exited", detail: null };
  await send("c");
  end = { reason: "ok", code: null, detail: null };
  await send("c");
  late(plan(limit(100, inHours(1), "Opus")));
  await settled();
  expect(now.aside).toMatchObject({ kind: "spent", of: "Opus" });
  expect((now.aside as { resets: unknown }).resets).not.toBeNull();
});

it("a turn the person stops says nothing of the plan", async () => {
  const { now, send, open } = await begin();
  open("b");
  await send("b");
  end = { reason: "cancelled", code: null, detail: null };
  await send("b");
  expect(now.aside).toMatchObject({ kind: "spent" });
});

it("a turn that ends well in a chat not listed yet counts too", async () => {
  const { claude, now, send, open } = await begin();
  open("b");
  await send("b");
  claude.accounts!.give("new", "w");
  end = { reason: "ok", code: null, detail: null };
  await send("new");
  expect(now.aside).toBeNull();
});

it("counts Codex's limits by the names Codex gives", () => {
  const now = Date.now();
  // Its own hours come in seconds.
  const main = limit(100, now / 1000 + 600);
  expect(stopping(plan(main), ["gpt-6.3-astra", "GPT-6.3-Astra"], now)).toEqual(main);
  const sol = plan(limit(5), limit(100, now / 1000 + 600, "GPT-6.2-Sol"));
  expect(stopping(sol, ["gpt-6.2-sol", "GPT-6.2-Sol"], now)).toMatchObject({ of: "GPT-6.2-Sol" });
  expect(stopping(sol, ["gpt-6.3-astra", "GPT-6.3-Astra"], now)).toBeNull();
});
