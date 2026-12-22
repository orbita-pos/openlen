import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createFakeRuntime } from "./fake";
import { createFolders } from "./folders";
import { createModels, type Models, type Offer } from "./models";
import { loadText } from "./text";

const OFFER: Offer = {
  models: [
    { id: "opus", name: "Opus 9", efforts: ["low", "high"], more: false, auto: true, credits: false },
    { id: "haiku", name: "Haiku 9", efforts: ["low"], more: false, auto: false, credits: true },
    { id: "claude-opus-8", name: "Opus 8", efforts: [], more: true, auto: false, credits: false },
  ],
  model: "opus",
  effort: "high",
};
let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.setItem("len:theme", "none");
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(models: Models) {
  const text = await loadText("en");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={{ runtime: createFakeRuntime(0), models, folders: createFolders("") }} text={text} />));
}
const opener = () => host.querySelector<HTMLElement>(".model-btn");
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
const press = (label: string) => click([...host.querySelectorAll(".model-pop button")].find((b) => b.firstElementChild!.textContent === label)!);
const rows = (menu: string) => [...host.querySelectorAll(`[role="menu"][aria-label="${menu}"] > [role="menuitemradio"]`)].map((b) => b.textContent);

it("shows what Claude Code offers, and what it would answer with", async () => {
  const models = createModels(async () => OFFER);
  await mount(models);
  // Nothing is made up while it isn't known.
  expect(opener()).toBeNull();
  await act(async () => models.refresh());
  expect(opener()!.textContent).toBe("Opus 9High");
  // Untouched, the message goes with the person's own settings.
  expect(models.use("a")).toEqual({});
  await click(opener()!);
  // The chosen one is ticked; the others say their key, and what they need.
  expect(rows("Model")).toEqual(["Opus 9", "Haiku 9Requires usage credits2"]);
  await press("More models");
  expect(rows("More models")).toEqual(["Opus 8"]);
  await press("Opus 8");
  expect(host.querySelector(".model-pop")).toBeNull();
  expect(opener()!.textContent).toBe("Opus 8");
  await click(opener()!);
  // One that doesn't think has no effort to choose.
  expect(host.querySelector('[data-side="effort"]')).toBeNull();
});

it("chooses the effort, and leaves it behind with a model that lacks it", async () => {
  const models = createModels(async () => OFFER);
  await mount(models);
  await act(async () => models.refresh());
  await click(opener()!);
  await press("Effort");
  await press("High");
  expect(models.pickOf(null)).toEqual({ model: "opus", effort: "high" });
  // By its number, with the menu open.
  const two = () => act(async () => { opener()!.dispatchEvent(new KeyboardEvent("keydown", { key: "2", bubbles: true })); });
  await two();
  expect(models.pickOf(null)).toEqual({ model: "opus", effort: "high" });
  await click(opener()!);
  await two();
  expect(models.pickOf(null)).toEqual({ model: "haiku" });
});

it("each conversation keeps its own, and new ones take the last", async () => {
  const models = createModels(async () => OFFER);
  models.pick("a", { model: "haiku" });
  expect(models.use("b")).toEqual({ model: "haiku" });
  models.pick("a", { model: "opus" });
  expect([models.pickOf("a"), models.pickOf("b"), models.pickOf("new")]).toEqual([{ model: "opus" }, { model: "haiku" }, { model: "opus" }]);
  models.forget("b");
  // After a restart too.
  const again = createModels(async () => OFFER);
  expect([again.pickOf("a"), again.pickOf("b")]).toEqual([{ model: "opus" }, { model: "opus" }]);
});

it("goes on with the last list when it can't ask, and asks again later", async () => {
  await act(async () => createModels(async () => OFFER).refresh());
  const ask = vi.fn(async (): Promise<Offer> => { throw "signedOut"; });
  const models = createModels(ask);
  expect(models.offer()).toEqual(OFFER);
  models.refresh();
  await act(async () => {});
  expect(models.offer()).toEqual(OFFER);
  models.refresh();
  expect(ask).toHaveBeenCalledTimes(2);
});
