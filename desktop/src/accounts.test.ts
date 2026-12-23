import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAccounts } from "./accounts";
import { createClaude } from "./claude";
import { loadText } from "./text";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

const figure = (used: number) => ({ plan: "pro", limits: [{ minutes: 300, of: null, used, resets: null }] });
const two = [{ id: null, name: null, chosen: true }, { id: "w", name: "Work", chosen: false }];
let all: { id: string | null; name: string | null; chosen: boolean }[];
let threads: { id: string; title: string; active: number; home: string | null }[];
let says: Record<string, (args: never) => unknown>;
beforeEach(() => {
  all = two;
  threads = [{ id: "a", title: "A", active: 1, home: null }, { id: "b", title: "B", active: 2, home: "w" }];
  says = {
    list_accounts: () => all,
    list_threads: () => threads,
    read_models: () => ({ models: [], model: null, effort: null }),
    choose_account: ({ account }: { account: string | null }) => { all = all.map((a) => ({ ...a, chosen: a.id === account })); },
    read_limits: ({ chat }: { chat: string }) => figure(chat === "b" ? 90 : 10),
    read_account_limits: () => figure(5),
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: never) => says[command]?.(args));
});
afterEach(() => { localStorage.clear(); vi.useRealTimers(); });
const asked = (command: string) => native.invoke.mock.calls.filter(([c]) => c === command).map(([, args]) => args);
const settled = () => new Promise((r) => setTimeout(r, 0));

it("asks the limits one at a time, and not again within a minute", async () => {
  const answers: ((l: unknown) => void)[] = [];
  says.read_account_limits = () => new Promise((r) => answers.push(r));
  const accounts = createAccounts(native.invoke as never, () => {});
  await settled();
  accounts.look();
  accounts.look();
  expect(accounts.limits("w")).toBe("asking");
  expect(asked("read_account_limits")).toEqual([{ account: null }]);
  answers[0]!(figure(1));
  await settled();
  expect(accounts.limits(null)).toEqual(figure(1));
  expect(asked("read_account_limits")).toEqual([{ account: null }, { account: "w" }]);
  answers[1]!(figure(2));
  await settled();
  accounts.look();
  await settled();
  expect(asked("read_account_limits")).toHaveLength(2);
});

it("one that fails has no figure and the next is asked", async () => {
  says.read_account_limits = ({ account }: { account: string | null }) => { if (account === null) throw "exited"; throw "signedOut"; };
  const accounts = createAccounts(native.invoke as never, () => {});
  await settled();
  accounts.look();
  await settled();
  expect([accounts.limits(null), accounts.limits("w")]).toEqual([null, "out"]);
});

it("choosing asks for the chats, models and limits again", async () => {
  const claude = createClaude(await loadText("en"));
  await claude.history!.list();
  claude.history!.onOpen!("new");
  const chats = vi.fn();
  claude.onChats!(chats);
  await settled();
  claude.usage!.look();
  await settled();
  expect(claude.usage!.limits()).toEqual(figure(10));
  const models = asked("read_models").length;
  await claude.accounts!.choose("w");
  await settled();
  expect(chats).toHaveBeenCalledTimes(1);
  expect(asked("read_models")).toHaveLength(models + 1);
  expect(claude.usage!.limits()).toBeNull();
  claude.usage!.look();
  await settled();
  expect(asked("read_limits")).toHaveLength(2);
});

it("with one account no chat has a note; with more, each says whose it is", async () => {
  const claude = createClaude(await loadText("en"));
  expect((await claude.history!.list()).map((c) => c.note)).toEqual(["My usual one", "Work"]);
  all = [two[0]!];
  threads = [threads[0]!];
  const alone = createClaude(await loadText("en"));
  expect("note" in (await alone.history!.list())[0]!).toBe(false);
});

it("opening another chat asks its own limits", async () => {
  const claude = createClaude(await loadText("en"));
  await claude.history!.list();
  claude.history!.onOpen!("a");
  let late = (_: unknown) => {};
  says.read_limits = ({ chat }: { chat: string }) => (chat === "a" ? new Promise((r) => { late = r; }) : figure(90));
  claude.usage!.look();
  claude.history!.onOpen!("b");
  late(figure(10));
  await settled();
  expect(claude.usage!.limits()).toBeNull();
  claude.usage!.look();
  await settled();
  expect(claude.usage!.limits()).toEqual(figure(90));
  expect(asked("read_limits")).toEqual([{ chat: "a" }, { chat: "b" }]);
});

it("only a person's call chooses: a spent plan changes nothing by itself", async () => {
  says.start_run = ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) =>
    updates.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "agent", detail: "Usage limit reached" } });
  says.read_limits = () => figure(100);
  says.read_account_limits = says.read_limits;
  const claude = createClaude(await loadText("en"));
  await claude.history!.list();
  claude.history!.onOpen!("a");
  const run = claude.runtime.start({ threadId: "a", runId: "1", projectId: "local" }, "hi");
  for await (const _ of run.events);
  claude.usage!.look();
  claude.accounts!.look();
  await settled();
  expect(asked("choose_account")).toEqual([]);
});

it("signs in the account that needs it, and says so only in its chats", async () => {
  says.start_run = ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) =>
    updates.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "signedOut", detail: null } });
  const claude = createClaude(await loadText("en"));
  let trouble: string | null = null;
  claude.onTrouble!((code) => { trouble = code; });
  await claude.history!.list();
  claude.history!.onOpen!("b");
  const run = claude.runtime.start({ threadId: "b", runId: "1", projectId: "local" }, "hi");
  for await (const _ of run.events);
  says.check_account = () => { throw "signedOut"; };
  // The usual one works: that doesn't make this one work.
  await claude.history!.list();
  expect(trouble).toBe("signedOut");
  claude.history!.onOpen!("a");
  expect(trouble).toBeNull();
  claude.history!.onOpen!("b");
  await claude.signIn!(false);
  expect(asked("sign_in")).toEqual([{ api: false, account: "w" }]);
  expect(trouble).toBeNull();
});

it("removing one forgets its chats", async () => {
  says.remove_account = () => { all = [two[0]!]; };
  const claude = createClaude(await loadText("en"));
  await claude.history!.list();
  claude.usage!.set("b", { used: 1, size: 2 });
  await claude.accounts!.remove("w");
  expect([claude.accounts!.of("b"), claude.usage!.of("b"), claude.accounts!.list().length]).toEqual([null, undefined, 1]);
});

const troubled = (claude: ReturnType<typeof createClaude>) => {
  const now: { code: string | null } = { code: null };
  claude.onTrouble!((code) => { now.code = code; });
  return now;
};

it("the chosen one signed out doesn't hide the chats of the others", async () => {
  says.list_threads = () => { throw "signedOut"; };
  says.list_kept_threads = () => threads;
  const claude = createClaude(await loadText("en"));
  const trouble = troubled(claude);
  expect((await claude.history!.list()).map((c) => c.id)).toEqual(["a", "b"]);
  expect(trouble.code).toBe("signedOut");
  // With only one, there are no others.
  all = [two[0]!];
  await expect(createClaude(await loadText("en")).history!.list()).rejects.toBe("signedOut");
});

it("the yes and the notice of being charged apart are of the account on screen", async () => {
  says.pays_apart = ({ account }: { account: string | null }) => account === "w";
  const claude = createClaude(await loadText("en"));
  let apart = false;
  claude.onApart!((now) => { apart = now; });
  await claude.history!.list();
  claude.history!.onOpen!("b");
  await settled();
  expect(apart).toBe(true);
  await claude.acceptBilling!();
  expect(asked("accept_billing")).toEqual([{ account: "w" }]);
  claude.history!.onOpen!("a");
  await settled();
  expect(apart).toBe(false);
});

it("trying again looks at the account of the chat on screen", async () => {
  says.start_run = ({ key, updates }: { key: object; updates: { onmessage(u: unknown): void } }) =>
    updates.onmessage({ key, seq: 0, event: { kind: "end", reason: "failed", code: "notInstalled", detail: null } });
  const claude = createClaude(await loadText("en"));
  const trouble = troubled(claude);
  await claude.history!.list();
  claude.history!.onOpen!("b");
  const run = claude.runtime.start({ threadId: "b", runId: "1", projectId: "local" }, "hi");
  for await (const _ of run.events);
  expect(trouble.code).toBe("notInstalled");
  await claude.history!.list();
  await settled();
  expect(asked("check_account")).toEqual([{ account: "w" }]);
  expect(trouble.code).toBeNull();
});

it("a late answer about the models of the account before changes nothing", async () => {
  const answers: ((o: unknown) => void)[] = [];
  says.read_models = () => new Promise((r) => answers.push(r));
  const offer = (id: string) => ({ models: [{ id, name: id, efforts: [], more: false, auto: false, credits: false }], model: null, effort: null });
  const claude = createClaude(await loadText("en"));
  await claude.history!.list();
  await claude.accounts!.choose("w");
  await settled();
  answers.at(-1)!(offer("theirs"));
  await settled();
  answers[0]!(offer("before"));
  await settled();
  expect(claude.models!.offer()!.models[0]!.id).toBe("theirs");
});
