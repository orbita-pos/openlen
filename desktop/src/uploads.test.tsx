import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DesktopApp } from "./App";
import { createClaude } from "./claude";
import { loadText } from "./text";
import { createUploads, type Upload } from "./uploads";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class { onmessage: (update: unknown) => void = () => {}; },
}));
vi.mock("@tauri-apps/api/core", () => native);

type Args = { id?: string; act?: string; said?: string | null; path?: string; news?: { onmessage(u: unknown): void } };
const CARD: Upload = {
  id: "u1", from: { of: "claude", id: "c1" }, run: "t-The shop", title: "Shop", folder: "web",
  files: ["index.html", "menu.pdf"], count: 2, bytes: 2_202_010,
  left: [{ path: "clientes.xlsx", why: "unused" }, { path: ".env", why: "secret" }, { path: "draft.html", why: "ignored" }], left_count: 3, open: ["menu.pdf"],
  project: null, change: { added: [], changed: [], gone: [], kept: [] }, clash: {}, joined: false, passed: false, errors: [], suggested: "", address: null,
  state: "waiting", trouble: null, made: 1,
};
const PROJECT = { id: "p1", title: "Shop", subdomain: null };
let says: Record<string, (args: Args) => unknown>;
let news: (one: unknown) => void;
let last: Upload;
let root: Root | null = null;
let host: HTMLElement;
let web: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  web = vi.fn(async (url: string) => Response.json(url === "/api/subdomains/check" ? { available: true } : url.endsWith("/publish") ? { url: "https://shop.openlen.app" } : { installed: false }));
  vi.stubGlobal("fetch", web);
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  says = {
    list_accounts: () => [{ id: null, name: null, chosen: true }],
    list_threads: () => [{ id: "c1", title: "The shop", active: Date.now(), home: null }],
    read_thread: () => [{ id: "t-The shop", text: "The shop", answer: "Done", tools: [], started: 1, ended: 2, end: { reason: "ok", code: null, detail: null } }],
    read_folders: () => ({ folder: "C:\\len", own: false, more: [], begun: true }),
    read_models: () => ({ models: [{ id: "one", name: "One", about: null, efforts: [], more: false, auto: true }], model: "one", effort: null }),
    press_upload: () => last,
    watch_uploads: (a) => { news = (one) => a.news!.onmessage(one); },
  };
  native.invoke.mockReset();
  native.invoke.mockImplementation(async (command: string, args: Args) => says[command]?.(args));
});
afterEach(() => { if (root) act(() => root!.unmount()); root = null; document.body.innerHTML = ""; localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
async function mount(locale: "en" | "es" = "en") {
  const text = await loadText(locale);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<DesktopApp agent={createClaude(text)} text={text} uploads={createUploads()} />));
  await settle();
}
const show = async (card: Partial<Upload> = {}) => { last = { ...CARD, ...card }; await act(async () => news(last)); await settle(); };
const card = () => host.querySelector<HTMLElement>("[data-upload]")!;
const button = (label: string) => [...card().querySelectorAll("button")].find((b) => b.textContent === label);
const click = async (e: Element | null | undefined) => { await act(async () => (e as HTMLElement).click()); await settle(); };
const pressed = () => native.invoke.mock.calls.filter(([c]) => c === "press_upload").map(([, a]) => a as Args);
const type = (input: HTMLInputElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("says what goes and what stays, and nothing goes until it is pressed, once", async () => {
  await mount("es");
  await show();
  const text = card().textContent!;
  expect(text).toContain("Archivos: 2 · 2,1 MB · de la carpeta web");
  expect(card().querySelector("[data-upload-stays]")!.textContent).toBe("Se quedan en tu ordenador: clientes.xlsx, .env");
  expect(card().querySelector("[data-upload-open]")!.textContent).toContain("menu.pdf");
  await click(button("Ver la lista"));
  expect(card().textContent).toContain("draft.html · lo aparta .gitignore");
  expect(pressed()).toEqual([]);
  let done = (_: Upload) => {};
  says.press_upload = () => new Promise<Upload>((yes) => { done = yes; });
  await type(card().querySelector("input")!, "Panadería Sol");
  const up = button("Subir")!;
  up.focus();
  await act(async () => { up.click(); up.click(); });
  expect(pressed()).toEqual([{ id: "u1", act: "up", said: "Panadería Sol" }]);
  expect(button("Subiendo…")!.disabled).toBe(true);
  await act(async () => done({ ...CARD, state: "up", project: PROJECT, suggested: "shop" }));
  await settle();
  expect(card().dataset.upload).toBe("up");
  expect(document.activeElement).toBe(card());
  expect(web.mock.calls.filter(([url]) => String(url).endsWith("/publish"))).toEqual([]);
});

it("is published by the web's own card, at the address the person writes", async () => {
  await mount();
  await show({ state: "up", project: PROJECT, suggested: "shop" });
  await type(card().querySelector("input")!, "My Shop!");
  expect(card().querySelector("input")!.value).toBe("myshop");
  says.press_upload = () => ({ ...CARD, state: "published", project: PROJECT, address: "https://shop.openlen.app/" });
  await click(card().querySelector(".nc-btn-primary"));
  const post = web.mock.calls.find(([url]) => url === "/api/projects/p1/publish")!;
  expect(JSON.parse(post[1].body)).toMatchObject({ subdomain: "myshop" });
  expect(pressed()).toEqual([{ id: "u1", act: "published", said: "https://shop.openlen.app" }]);
  expect(card().querySelector("a")!.getAttribute("href")).toBe("https://shop.openlen.app/");
});

it("one that is published already keeps its address, and with errors there is nothing to publish", async () => {
  await mount();
  await show({ state: "up", project: { ...PROJECT, subdomain: "sol" } });
  expect(card().querySelector("input")).toBeNull();
  expect(card().textContent).toContain("sol.");
  await click(button("See the draft"));
  expect(native.invoke.mock.calls.find(([c]) => c === "open_len")![1]).toEqual({ path: "/en/new?project=p1" });
  await show({ state: "up", project: PROJECT, errors: ["/src/a.tsx:3 Unexpected token"] });
  expect(card().textContent).toContain("/src/a.tsx:3 Unexpected token");
  expect(card().querySelectorAll(".nc-btn")).toHaveLength(1);
  await click(button("Have it fixed"));
  expect(pressed()).toEqual([{ id: "u1", act: "fix", said: null }]);
});

it("what changed in OpenLen too is the person's to decide", async () => {
  await mount();
  await show({ state: "clash", project: PROJECT, change: { added: ["/a"], changed: ["/b", "/c"], gone: [], kept: ["/d.html"] }, clash: { "/index.html": "aa" } });
  expect(card().querySelector("[data-upload-change]")!.textContent).toBe("Changed: 2 · New: 1");
  expect(card().querySelector("[data-upload-clash]")!.textContent).toContain("index.html");
  expect(button("Update")).toBeUndefined();
  await click(button("Use the folder’s"));
  await click(button("Have them put together"));
  expect(pressed().map((p) => p.act)).toEqual(["replace", "join"]);
});

it("each thing that can go wrong has its words and its way out", async () => {
  await mount();
  await show({ trouble: "signedOut" });
  await click(button("Sign in to OpenLen"));
  expect(native.invoke.mock.calls.find(([c]) => c === "sign_in_len")![1]).toEqual({ locale: "en" });
  await show({ state: "failed", trouble: "gone", project: PROJECT });
  expect(button("Update")).toBeUndefined();
  await click(button("Upload as a new project"));
  says.press_upload = () => { throw "stale"; };
  await click(button("Upload as a new project"));
  expect(card().querySelector("[role=status]")!.textContent).toContain("no longer valid");
  says.press_upload = () => last;
  await show({ state: "failed", trouble: "secrets", errors: ["/js/a.js:3 Stripe secret key"] });
  expect(card().textContent).toContain("/js/a.js:3");
  await click(button("Have it fixed"));
  expect(pressed().map((p) => p.act)).toEqual(["new", "new", "fix"]);
  says.press_upload = () => { throw "stale"; };
  await show({ trouble: null });
  await click(button("Upload"));
  expect(card().querySelector("[role=status]")!.textContent).toContain("no longer valid");
  for (const state of ["dismissed", "expired"] as const) {
    await show({ state });
    expect(card().querySelectorAll("button")).toHaveLength(0);
  }
  await show({ state: "dismissed", passed: true });
  expect(card().textContent).toContain("Passed to your agent");
});

it("names its tool however each agent says it, and every code Rust gives has its words", async () => {
  const { readFileSync } = await import("node:fs");
  const { sayStep } = await import("./openlen");
  const rust = ["uploads", "packing"].map((f) => readFileSync(`src-tauri/src/${f}.rs`, "utf8")).join("\n");
  const codes = [...rust.matchAll(/(?:cant\(|Err\(|ok_or\(|=> |return Err\()"([a-z][A-Za-z]+)"/g)].map((m) => m[1]!);
  expect(codes.length).toBeGreaterThan(10);
  for (const locale of ["en", "es"] as const) {
    const { own } = await loadText(locale);
    expect(sayStep(own.openlen, "mcp__len_desktop__upload_to_openlen")).toBe(own.openlen.own.upload_to_openlen);
    for (const code of [...codes, "offline", "signedOut", "busy", "quota", "gone", "invalid", "secrets", "full", "taken"]) expect(own.upload.why, code).toHaveProperty(code);
  }
});
