import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChanges, filesOf, within, type Change, type Changed } from "./changes";
import { createNotes, textOf, type Note } from "./notes";
import { ChangesPanel } from "./changes-panel";
import { loadText } from "./text";

const edit = (path: string, old: string | null, now: string, line: number | null = null) => ({ path, line, old, new: now, long: false });
const change = (id: string, ...edits: Change["edits"]): Change => ({ id, edits });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});
const click = (el: Element) => act(async () => (el as HTMLElement).click());

it("puts together what was done to a file, the latest one first", () => {
  const files = filesOf([change("1", edit("C:\\w\\a.txt", "x", "y")), change("2", edit("C:/w/b.txt", null, "1\n2\n")), change("3", edit("c:/w/A.txt", "p\nq", "p"))]);
  expect(files.map((f) => [f.name, f.folder, f.isNew, f.added, f.removed, f.places.length])).toEqual([["a.txt", "C:/w", false, 1, 2, 2], ["b.txt", "C:/w", true, 2, 0, 1]]);
});

it("shows the conversation on screen, and each step only as it ended up", () => {
  const changes = createChanges();
  changes.add("a", [change("1", edit("C:/a", "x", "y"))]);
  expect(changes.files()).toEqual([]);
  changes.open("a");
  expect(changes.files()[0]).toMatchObject({ name: "a", added: 1, removed: 1 });
  changes.add("a", [change("1", edit("C:/a", "x", "y\nz"))]);
  expect(changes.files()[0]).toMatchObject({ added: 2, removed: 1 });
  changes.add("b", [change("1", edit("C:/b", "x", "y"))]);
  expect(changes.files()).toHaveLength(1);
  changes.forget("a");
  expect(changes.files()).toEqual([]);
});

it("opens each file to see its lines, with their numbers", async () => {
  const { own } = await loadText("en");
  const files = filesOf([change("1", edit("C:/w/a.txt", "x\ny", "x\nz", 7)), change("2", edit("C:/w/b.txt", "x", "y"))]);
  await act(async () => root.render(<ChangesPanel files={files} words={own.changes} onClose={() => {}} />));
  expect(host.querySelectorAll(".diff-line")).toHaveLength(0);
  await click([...host.querySelectorAll(".diff-file")].find((b) => b.textContent!.includes("a.txt"))!);
  expect([...host.querySelectorAll(".diff-line")].map((l) => l.textContent)).toEqual(["7 x", "−y", "8+z"]);
  expect(host.textContent).toContain(own.changes.only);
});

const seen = (more: Partial<Changed> = {}): Changed => ({ whole: [], last: [], partial: false, working: null, ...more });
const later = () => new Promise((yes) => setTimeout(yes));
const names = (changes: ReturnType<typeof createChanges>) => changes.files().map((f) => f.name);

it("once a turn is over shows what its folder says, not what its steps did", async () => {
  let says = seen({ partial: true });
  const changes = createChanges(async () => says);
  // Read from the history, before the folder's.
  changes.add("a", [change("old", edit("C:/w/old", "x", "y"))]);
  changes.open("a");
  expect([names(changes), changes.known()]).toEqual([["old"], "said"]);
  await later();
  expect([names(changes), changes.known()]).toEqual([[], "partial"]);
  changes.add("a", [change("1", edit("C:/w/a", "x", "y"))], "r1");
  expect(names(changes)).toEqual(["a"]);
  says = seen({ whole: [edit("C:/w/first", "x", "y"), edit("C:/w/a", "x", "z"), edit("C:/w/by-command", null, "1")], last: [edit("C:/w/a", "x", "z")] });
  changes.ended("a");
  // The next one began before it is read.
  changes.add("a", [change("2", edit("C:/w/b", "x", "y"))], "r2");
  await later();
  expect([names(changes), changes.known()]).toEqual([["b", "by-command", "a", "first"], "whole"]);
  changes.see("last");
  expect(names(changes)).toEqual(["b"]);
  says = seen({ whole: says.whole, last: says.last });
  changes.ended("a");
  await later();
  expect(names(changes)).toEqual(["a"]);
  // Too late: they are in what was read.
  changes.add("a", [change("old", edit("C:/w/old", "x", "y"))]);
  expect(names(changes)).toEqual(["a"]);
});

it("keeps the steps of the turn at work, and an answer that comes late doesn't take the place of a newer one", async () => {
  const waiting: ((c: Changed | null) => void)[] = [];
  const changes = createChanges(() => new Promise((yes) => waiting.push(yes)));
  changes.open("a");
  changes.add("a", [change("1", edit("C:/w/a", "x", "new"))], "r1");
  changes.ended("a");
  waiting[1]!(seen({ working: { id: "r1", changes: [change("1", edit("C:/w/a", "x", "old")), change("0", edit("C:/w/z", "x", "y"))] } }));
  await later();
  waiting[0]!(seen({ whole: [edit("C:/w/stale", "x", "y")] }));
  await later();
  expect(names(changes).sort()).toEqual(["a", "z"]);
  // If it can't be read, what there was stays.
  changes.ended("a");
  waiting[2]!(null);
  await later();
  expect(names(changes)).toHaveLength(2);
});

it("puts the comments together with their file, line and code, each chat's apart", () => {
  const notes = createNotes();
  const note = (more: Partial<Note>): Note => ({ path: "C:/w/src/a.ts", line: 15, sign: "+", code: "  const a = $&;", says: "add the tax", ...more });
  notes.write("a", note({}));
  notes.write("a", note({ line: null, sign: "−", code: "old", says: " why? " }));
  notes.write("b", note({ says: "another" }));
  notes.write("a", note({ says: "add $& tax" }));
  const words = { intro: "On the changes:", at: "{file}, line {line}", went: "{file}, removed" };
  expect(textOf(notes.of("a"), words, (p) => within(p, "c:\\w"))).toBe("On the changes:\n\nsrc/a.ts, line 15\n> const a = $&;\nadd $& tax\n\nsrc/a.ts, removed\n> old\nwhy?");
  notes.write("a", note({ says: " " }));
  expect(notes.of("a")).toHaveLength(1);
  notes.forget("a");
  expect([notes.of("a").length, notes.of("b").length]).toEqual([0, 1]);
  expect(within("C:/w2/a.ts", "C:/w")).toBe("C:/w2/a.ts");
});

it("comments on a line, and what is said of one that changes isn't lost", async () => {
  const { own } = await loadText("en");
  const notes = createNotes();
  const take = vi.fn();
  const draw = (now: string) => act(async () => root.render(<ChangesPanel files={filesOf([change("1", edit("C:/w/a.txt", "x\ny", `x\n${now}`, 1))])} words={own.changes} onClose={() => {}} folder="C:\\w" notes={{ all: notes.of("a"), write: (n) => { notes.write("a", n); void draw(now); }, take }} />));
  await draw("z");
  const type = async (text: string, key: string) => {
    const box = host.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => box.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    await act(later);
  };
  const plus = () => [...host.querySelectorAll(".diff-say")].at(-1)!;
  await click(plus());
  await type("never mind", "Escape");
  expect([notes.of("a"), host.querySelector("textarea")]).toEqual([[], null]);
  await click(plus());
  await type("why z?", "Enter");
  expect(notes.of("a")).toEqual([{ path: "C:/w/a.txt", line: 2, sign: "+", code: "z", says: "why z?" }]);
  await draw("w");
  expect(host.querySelector(".diff-lost")!.textContent).toContain("a.txt");
  expect(host.querySelector("textarea")!.value).toBe("why z?");
  await click([...host.querySelectorAll("button")].find((b) => b.textContent === own.changes.take)!);
  expect(take).toHaveBeenCalledOnce();
});

it("says what can't be shown and why", async () => {
  const { own } = await loadText("es");
  const hidden = { ...edit("C:/w/.env", "", ""), long: true, why: "secret" as const };
  const gone = { ...edit("C:/w/b.txt", "x", ""), gone: true };
  await act(async () => root.render(<ChangesPanel files={filesOf([change("1", hidden)])} words={own.changes} onClose={() => {}} known="whole" scope={{ now: "chat", see: () => {} }} />));
  expect(host.textContent).toContain(own.changes.why.secret);
  expect(host.textContent).toContain(own.changes.whole);
  await act(async () => root.render(<ChangesPanel files={filesOf([change("1", gone)])} words={own.changes} onClose={() => {}} />));
  expect(host.textContent).toContain(own.changes.gone);
});
