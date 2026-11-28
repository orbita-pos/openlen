import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AssistantListItem } from "@/lib/assistants/view";

import { LEN_CHOSEN } from "../asistente/app-mode";
import { BarraDeInicio } from "./barra-de-inicio";

vi.mock("use-intl", () => ({ useTranslations: () => (s: string, v?: Record<string, string>) => (v ? `${s}:${Object.values(v).join(",")}` : s) }));
vi.mock("../atras", () => ({ useAtras: () => {} }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const look = { v: 1, shape: "drop", color: "#3b82f6", eyes: "oval", eyewear: "none", accessory: "none" } as const;
const agente = (id: string, name: string): AssistantListItem => ({ id, name, slug: id, look, color: "#3b82f6", tone: "friendly", projectId: "p1", projectIds: ["p1"] });
const LUCIA = agente("a1", "Lucía");
const ANA = agente("a2", "Ana");

let root: Root, host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function pintar(extra: Partial<Parameters<typeof BarraDeInicio>[0]> = {}) {
  const p = { quien: { kind: "assistant" as const, assistant: LUCIA }, agentes: [LUCIA, ANA], lenPagina: "Panadería", onMenu: vi.fn(), onElegir: vi.fn(), onCrearAgente: vi.fn(), cuenta: <button data-salir="">salir</button>, inicial: "J", ...extra };
  act(() => root.render(<BarraDeInicio {...p} />));
  return p;
}
const abrirQuien = () => act(() => host.querySelector<HTMLButtonElement>("[data-quien]")!.click());

it("the switcher lists the agents, Len with his page, and «Crear un agente»", () => {
  pintar();
  abrirQuien();
  const filas = [...host.querySelectorAll<HTMLElement>('[role="option"]')].map((x) => x.querySelector("span:last-child")?.textContent);
  expect(filas).toEqual(["Lucía", "Ana", "lenEn:Panadería", "sugCrearAgente"]);
  expect(host.querySelector('[role="option"][aria-selected="true"]')!.textContent).toContain("Lucía");
});

it("choosing Len calls onElegir with LEN_CHOSEN", () => {
  const p = pintar();
  abrirQuien();
  act(() => host.querySelector<HTMLElement>(`[data-quien-opcion="${LEN_CHOSEN}"]`)!.click());
  expect(p.onElegir).toHaveBeenCalledWith(LEN_CHOSEN);
});

it("with Len on, the title is Len and his page goes under it", () => {
  pintar({ quien: { kind: "len", pageTitle: "Panadería" } });
  expect(host.querySelector("[data-quien]")!.textContent).toContain("Len");
  expect(host.querySelector("[data-quien]")!.textContent).toContain("Panadería");
});

it("the status line goes under the name, after Len's page", () => {
  pintar({ quien: { kind: "len", pageTitle: "Panadería" }, estado: "trabajando" });
  expect(host.querySelector("[data-quien] small")!.textContent).toBe("Panadería · trabajando");
});

it("(J) opens the account menu with what it is given", () => {
  pintar();
  expect(host.querySelector("[data-salir]")).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>("[data-cuenta]")!.click());
  expect(host.querySelector("[data-salir]")).not.toBeNull();
  expect(host.querySelector("[data-cuenta]")!.textContent).toBe("J");
});

it("without onCrearAgente there is no «Crear un agente» row; ☰ calls onMenu", () => {
  const p = pintar({ onCrearAgente: undefined });
  abrirQuien();
  expect(host.querySelector("[data-crear-agente]")).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>("[data-menu]")!.click());
  expect(p.onMenu).toHaveBeenCalled();
});

// Final review I3: the header's backdrop-filter traps a fixed scrim inside it, so a tap on the chat must close the list.
it("🔴 a tap anywhere outside closes «Nombre ▾» and the account menu", () => {
  pintar();
  abrirQuien();
  expect(host.querySelector('[role="listbox"]')).not.toBeNull();
  act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(host.querySelector('[role="listbox"]')).toBeNull();
  act(() => host.querySelector<HTMLButtonElement>("[data-cuenta]")!.click());
  act(() => document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(host.querySelector("[data-salir]")).toBeNull();
});

// Jesús, 28/11: the agent over the chat, and a thin bar — her figure hangs from the bar, above the conversation.
it("her figure hangs from the bar over the chat, and tapping it opens her place", () => {
  const onFigura = vi.fn();
  pintar({ figura: <i data-figura="" />, onFigura });
  const colgada = host.querySelector<HTMLButtonElement>(".ini-figura")!;
  expect(colgada.querySelector("[data-figura]")).not.toBeNull();
  act(() => colgada.click());
  expect(onFigura).toHaveBeenCalled();
});
