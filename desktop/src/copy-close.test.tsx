// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createClosings, type Closing } from "./closings";
import { CopyClose } from "./copy-close";
import type { Call, Where } from "./folders";
import { loadText } from "./text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const READY: Closing = { folder: "C:\\shop", branch: "len/calm-pine", onto: "main", on: null, remote: true, state: "ready", commits: 3, files: 1, names: [], all: 0, seen: "a b" };
let now: Closing | null;
let where: Where;
let asked: [string, unknown][];
let refuses: Record<string, unknown>;
let left: object;
let root: Root;
let box: ReturnType<typeof vi.fn<(text: string) => void>>;
const listeners = new Set<() => void>();
const call = (async (command: string, args: unknown) => {
  asked.push([command, args]);
  if (command in refuses) throw refuses[command];
  return command === "read_closing" ? now : command === "read_copy" ? left : null;
}) as Call;
/** What a turn that ends does. */
const look = () => { where = { ...where }; for (const l of listeners) l(); };
const folders = { listen: (l: () => void) => { listeners.add(l); return () => void listeners.delete(l); }, of: () => where, look };
const did = (command: string) => asked.filter(([c]) => c === command).map(([, args]) => args);
const says = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());

async function show() {
  const { own } = await loadText("en");
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<CopyClose chat="a" closings={createClosings(call)} folders={folders} own={own} onBox={box} />));
}
beforeEach(() => {
  now = READY;
  where = { folder: "C:\\shop\\.len\\worktrees\\calm-pine", own: false, more: [], begun: true, copy: "C:\\shop" };
  left = { folder: where.folder, branch: "len/calm-pine", stays: null, ignored: [".env"], all: 3 };
  asked = [];
  refuses = {};
  box = vi.fn<(text: string) => void>();
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); });

it("brings the commits only after saying what goes where", async () => {
  await show();
  expect(says()).toContain("Copy len/calm-pine → main");
  await press("Bring to main");
  expect(says()).toContain("This goes to main, in C:\\shop: 3 commits, 1 file. Nothing is uploaded.");
  expect(did("bring_copy")).toEqual([]);
  await press("Bring");
  expect(did("bring_copy")).toEqual([{ id: "a", seen: "a b" }]);
  expect(says()).toContain("Done: main has these commits now.");
  expect(box).not.toHaveBeenCalled();
});

it("puts in the box what the agent has to do first, once", async () => {
  now = { ...READY, state: "unsaved" };
  await show();
  await press("Bring to main");
  await press("Bring to main");
  expect(box.mock.calls).toEqual([["Commit this copy's changes."]]);
  now = { ...READY, state: "clash", names: ["a.ts", "b.ts"], all: 4 };
  await act(async () => look());
  await press("Bring to main");
  expect(says()).toContain("a.ts, b.ts and 2 more");
  expect(box).toHaveBeenLastCalledWith("Bring main into this copy and solve the conflicts.");
  expect(button("Bring")).toBeUndefined();
  expect(did("bring_copy")).toEqual([]);
});

it("what was to be confirmed goes when it is no longer so", async () => {
  await show();
  await press("Bring to main");
  now = { ...READY, state: "folderMid" };
  await act(async () => look());
  expect(button("Bring")).toBeUndefined();
  await press("Bring to main");
  expect(says()).toContain("The original folder has uncommitted changes.");
});

it("says what git said when it couldn't", async () => {
  refuses.bring_copy = ["notBrought", "Please tell me who you are."];
  await show();
  await press("Bring to main");
  await press("Bring");
  expect(says()).toContain("The original folder is as it was.");
  expect(says()).toContain("Please tell me who you are.");
});

it("asks for a proposal only where there is somewhere to send it", async () => {
  await show();
  await press("Ask for a GitHub proposal");
  expect(box.mock.calls).toEqual([["Push this branch and open a pull request to main on GitHub."]]);
  now = { ...READY, remote: false };
  await act(async () => look());
  expect(button("Ask for a GitHub proposal")).toBeUndefined();
});

it("deletes the copy after saying what goes with it", async () => {
  await show();
  await press("Delete the copy");
  expect(says()).toContain(".env and 2 more");
  expect(says()).toContain("it can't go on");
  expect(did("delete_copy")).toEqual([]);
  now = { ...READY, state: "gone" };
  await press("Delete the copy");
  expect(did("delete_copy")).toEqual([{ id: "a" }]);
  expect(says()).toBe("The copy was deleted. Its branch len/calm-pine is still there. To go on, open a new chat.");
});

it("one that has something not kept stays, and one that is another chat's isn't deleted from here", async () => {
  left = { ...left, stays: "changes" };
  await show();
  await press("Delete the copy");
  expect(says()).toContain("aren't committed");
  expect(did("delete_copy")).toEqual([]);
  where = { ...where, copy: null };
  await act(async () => look());
  expect(button("Delete the copy")).toBeUndefined();
  expect(button("Bring to main")).toBeDefined();
});

it("isn't there for a chat that works in no copy", async () => {
  now = null;
  await show();
  expect(says()).toBe("");
});
