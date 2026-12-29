// @vitest-environment jsdom
//
// THE «CHATS» LIST (spec local 2026-11-28-varios-chats-como-claude-code): ✎ first, then each chat with its title and
// when it was last active, the open one marked, a dot when one is working; «…» renames (Enter saves, Esc cancels)
// and deletes (asking first; busy when a turn works in it).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => {
  const t = Object.assign((clave: string) => clave, { rich: (clave: string) => clave });
  return { useTranslations: () => t, useLocale: () => "es" };
});

import { ChatRows, ChatSessionsList } from "./chat-sessions-list";
import type { ChatSessionView } from "./use-chat-sessions";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});
function montar(nodo: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(nodo));
  return host;
}

const SESSIONS: ChatSessionView[] = [
  { id: "a", title: "Horario de la panadería", lastActiveAt: new Date().toISOString(), working: false },
  { id: "b", title: "", lastActiveAt: new Date().toISOString(), working: true },
];
function lista(o: Partial<Parameters<typeof ChatSessionsList>[0]> = {}) {
  const props = {
    sessions: SESSIONS,
    current: "a",
    onOpen: vi.fn(),
    onCreate: vi.fn(),
    onRename: vi.fn(async () => {}),
    onDelete: vi.fn(async (): Promise<"ok" | "busy" | "error"> => "ok"),
    onHide: vi.fn(),
    relativeTime: () => "ahora",
    ...o,
  };
  return { host: montar(<ChatSessionsList {...props} />), props };
}
const filas = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>("[data-chat-session-row]")];
const teclear = (input: HTMLInputElement, valor: string, tecla: string) =>
  act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    set.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: tecla, bubbles: true }));
  });

describe("ChatSessionsList", () => {
  it("renders ✎ first and marks the current chat", () => {
    const { host } = lista();
    const primero = host.querySelector("button");
    expect(primero?.getAttribute("data-chat-new")).toBe("");
    expect(filas(host).map((f) => f.getAttribute("data-chat-session-row"))).toEqual(["a", "b"]);
    expect(filas(host)[0]!.querySelector("[aria-current='true']")).not.toBeNull();
    expect(filas(host)[1]!.textContent).toContain("chats.untitled");
  });

  it("clicking a row opens it; ✎ creates one", () => {
    const { host, props } = lista();
    act(() => (filas(host)[1]!.querySelector("[data-chat-open]") as HTMLButtonElement).click());
    expect(props.onOpen).toHaveBeenCalledWith("b");
    act(() => (host.querySelector("[data-chat-new]") as HTMLButtonElement).click());
    expect(props.onCreate).toHaveBeenCalled();
  });

  // Jesús, 29/11: the chats live in a column beside the chat, like Claude Code's sidebar — it hides with its own button.
  it("the column's button hides it, and every chat is listed (no folding)", () => {
    const { host, props } = lista();
    expect(host.querySelector("[data-chat-sessions]")?.tagName).toBe("NAV");
    act(() => (host.querySelector("[data-chat-sidebar-hide]") as HTMLButtonElement).click());
    expect(props.onHide).toHaveBeenCalled();
    expect(filas(host)).toHaveLength(2);
  });

  it("a working chat shows the dot", () => {
    const { host } = lista();
    expect(filas(host)[1]!.querySelector("[data-chat-working]")).not.toBeNull();
    expect(filas(host)[0]!.querySelector("[data-chat-working]")).toBeNull();
  });

  it("rename saves on Enter and cancels on Esc", async () => {
    const { host, props } = lista();
    act(() => (filas(host)[0]!.querySelector("[data-chat-more]") as HTMLButtonElement).click());
    act(() => (host.querySelector("[data-chat-rename]") as HTMLButtonElement).click());
    teclear(host.querySelector("input")!, "Precios", "Escape");
    expect(props.onRename).not.toHaveBeenCalled();
    expect(host.querySelector("input")).toBeNull();
    act(() => (filas(host)[0]!.querySelector("[data-chat-more]") as HTMLButtonElement).click());
    act(() => (host.querySelector("[data-chat-rename]") as HTMLButtonElement).click());
    await act(async () => teclear(host.querySelector("input")!, "Precios", "Enter"));
    expect(props.onRename).toHaveBeenCalledWith("a", "Precios");
  });

  it("delete asks first and shows busy on 409", async () => {
    const onDelete = vi.fn(async (): Promise<"ok" | "busy" | "error"> => "busy");
    const { host } = lista({ onDelete });
    act(() => (filas(host)[1]!.querySelector("[data-chat-more]") as HTMLButtonElement).click());
    act(() => (host.querySelector("[data-chat-delete]") as HTMLButtonElement).click());
    expect(onDelete).not.toHaveBeenCalled();
    expect(host.textContent).toContain("chats.deleteConfirm");
    await act(async () => (host.querySelector("[data-chat-delete-confirm]") as HTMLButtonElement).click());
    expect(onDelete).toHaveBeenCalledWith("b");
    expect(host.textContent).toContain("chats.busy");
  });

  it("shows a chat's note beside its title, and nothing where there is none", () => {
    const { host } = lista({ sessions: [{ ...SESSIONS[0]!, note: "Trabajo" }, SESSIONS[1]!] });
    expect(filas(host).map((f) => f.querySelector("[data-chat-note]")?.textContent)).toEqual(["Trabajo", undefined]);
  });

  it("a list of several agents says whose each chat is, in that agent's words; without it the row is as it was", async () => {
    const { host: before, props } = lista();
    expect(before.querySelector('[role="img"]:not([data-chat-working])')).toBeNull();
    const ownerOf = (s: { id: string }) => (s.id === "a" ? { name: "Uno", face: <i />, deleteConfirm: "borra lo de Uno", busy: "Uno trabaja" } : undefined);
    const host = montar(<ChatRows {...props} onDelete={async () => "busy"} sessions={[{ ...SESSIONS[0]!, note: "Trabajo" }, SESSIONS[1]!]} ownerOf={ownerOf} />);
    expect(filas(host).map((f) => f.querySelector('[role="img"]:not([data-chat-working])')?.getAttribute("aria-label"))).toEqual(["Uno", undefined]);
    expect(filas(host)[0]!.querySelector("[data-chat-open]")!.getAttribute("title")).toContain(" · Uno · Trabajo · ");
    act(() => (filas(host)[0]!.querySelector("[data-chat-more]") as HTMLButtonElement).click());
    act(() => (host.querySelector("[data-chat-delete]") as HTMLButtonElement).click());
    expect(host.textContent).toContain("borra lo de Uno");
    await act(async () => (host.querySelector("[data-chat-delete-confirm]") as HTMLButtonElement).click());
    expect(host.textContent).toContain("Uno trabaja");
  });

  it("a child goes under the chat that opened it and says how it went", () => {
    const at = new Date().toISOString();
    const { host, props } = lista({
      sessions: [
        { id: "c", title: "Fotos", lastActiveAt: at, working: false, parentId: "a", state: "waiting" },
        { id: "d", title: "Envíos", lastActiveAt: at, working: false, parentId: "a", state: "working" },
        { id: "b", title: "Otro", lastActiveAt: at, working: false },
        { id: "a", title: "Tienda", lastActiveAt: at, working: false },
      ],
    });
    expect(filas(host).map((f) => [f.dataset.chatSessionRow, f.dataset.chatChild !== undefined])).toEqual([["a", false], ["c", true], ["d", true], ["b", false]]);
    expect(filas(host)[1]!.querySelector("[data-chat-state]")!.textContent).toBe("chats.waiting");
    expect(filas(host)[2]!.querySelector("[data-chat-working]")!.getAttribute("aria-label")).toBe("chats.working");
    act(() => filas(host)[1]!.querySelector<HTMLButtonElement>("[data-chat-open]")!.click());
    expect(props.onOpen).toHaveBeenCalledWith("c");
  });

  it("under its days, a family goes whole on the day of its last one", () => {
    const old = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const { props } = lista();
    const host = montar(<ChatRows {...props} byDay sessions={[
      { id: "c", title: "Fotos", lastActiveAt: new Date().toISOString(), working: false, parentId: "a" },
      { id: "a", title: "Tienda", lastActiveAt: old, working: false },
      { id: "b", title: "Otro", lastActiveAt: old, working: false },
    ]} />);
    const items = [...host.querySelectorAll<HTMLElement>("li")].map((l) => l.dataset.chatSessionRow ?? "day");
    expect(items).toEqual(["day", "a", "c", "day", "b"]);
  });
});

describe("looking for a chat", () => {
  it("by its title, without accents or capitals, and says when there is none", () => {
    const { host } = lista();
    act(() => host.querySelector<HTMLElement>("[data-chat-search]")!.click());
    const input = host.querySelector<HTMLInputElement>("input")!;
    teclear(input, "PANADERIA", "a");
    expect(filas(host).map((f) => f.dataset.chatSessionRow)).toEqual(["a"]);
    teclear(input, "zapatos", "a");
    expect([filas(host).length, host.querySelector("[role=status]")?.textContent]).toEqual([0, "chats.searchNone"]);
    teclear(input, "", "Escape");
    expect([filas(host).length, host.querySelector("input")]).toEqual([2, null]);
  });
});
