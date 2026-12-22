import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChanges, filesOf, type Change } from "./changes";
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
