import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AssistantListItem } from "@/lib/assistants/view";

import type { ProyectoEnLista } from "../api/proyectos";
import { MenuLateral } from "./menu-lateral";
import { PantallaPagina } from "./pantalla-pagina";

vi.mock("use-intl", () => ({ useTranslations: () => (s: string) => s }));
vi.mock("../atras", () => ({ useAtras: () => {} }));
vi.mock("../deslizar", () => ({ useDeslizar: () => null }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const look = { v: 1, shape: "drop", color: "#3b82f6", eyes: "oval", eyewear: "none", accessory: "none" } as const;
const ANA: AssistantListItem = { id: "a2", name: "Ana", slug: "ana", look, color: "#3b82f6", tone: "friendly", projectId: "space", projectIds: ["space"] };
const PAN: ProyectoEnLista = { id: "p1", title: "Panadería", subdomain: "pan", publishedAt: "2026-11-01", updatedAt: "2026-11-28" };
const PORTA: ProyectoEnLista = { id: "p2", title: "Portafolio", subdomain: null, publishedAt: null, updatedAt: "2026-11-20" };

let root: Root, host: HTMLDivElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

function menu(extra: Partial<Parameters<typeof MenuLateral>[0]> = {}) {
  const p = {
    abierto: true, onCerrar: vi.fn(), cabecera: <b data-cabecera="">Lucía</b>,
    proyectos: [PAN, PORTA], actual: "p1", descripcion: (x: ProyectoEnLista) => (x.id === "p1" ? "Lucía lo atiende" : undefined),
    onPagina: vi.fn(), agentes: [ANA], onAgente: vi.fn(), onCrearAgente: vi.fn(),
    entradas: [{ clave: "entregado", texto: "Entregado", onClick: vi.fn() }, { clave: "tareas", texto: "Tareas", onClick: vi.fn() }],
    ...extra,
  };
  act(() => root.render(<MenuLateral {...p} />));
  return p;
}

it("lists your pages with who attends them, and tapping one opens it", () => {
  const p = menu();
  const filas = [...host.querySelectorAll<HTMLButtonElement>("[data-menu-pagina]")];
  expect(filas.map((x) => x.dataset.menuPagina)).toEqual(["p1", "p2"]);
  expect(filas[0]!.textContent).toContain("Lucía lo atiende");
  expect(filas[0]!.getAttribute("aria-current")).toBe("true");
  act(() => filas[1]!.click());
  expect(p.onPagina).toHaveBeenCalledWith("p2");
});

it("lists the agents and «Crear un agente»; the entries keep their order", () => {
  const p = menu();
  act(() => host.querySelector<HTMLButtonElement>('[data-menu-agente="a2"]')!.click());
  expect(p.onAgente).toHaveBeenCalledWith(ANA);
  act(() => host.querySelector<HTMLButtonElement>("[data-menu-crear-agente]")!.click());
  expect(p.onCrearAgente).toHaveBeenCalled();
  expect([...host.querySelectorAll<HTMLButtonElement>("[data-menu-entrada]")].map((x) => x.textContent)).toEqual(["Entregado", "Tareas"]);
});

it("tapping outside closes it; closed, it is inert", () => {
  const p = menu();
  act(() => host.querySelector<HTMLElement>(".ini-cajon-fondo")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  expect(p.onCerrar).toHaveBeenCalled();
  menu({ abierto: false });
  expect(host.querySelector(".ini-cajon")!.hasAttribute("inert")).toBe(true);
});

it("the page screen shows its bar, the page, the line and the actions; ← goes back", () => {
  const onVolver = vi.fn();
  act(() => root.render(<PantallaPagina abierta onVolver={onVolver} barra={<b data-barra="" />} vista={<iframe data-vista="" />} junto={<p data-junto="" />} acciones={<button data-accion="" />} />));
  for (const x of ["[data-barra]", "[data-vista]", "[data-junto]", "[data-accion]"]) expect(host.querySelector(x)).not.toBeNull();
  act(() => host.querySelector<HTMLButtonElement>("[data-pagina-volver]")!.click());
  expect(onVolver).toHaveBeenCalled();
  act(() => root.render(<PantallaPagina abierta={false} onVolver={onVolver} barra={null} vista={null} acciones={null} />));
  expect(host.querySelector(".ini-pagina")!.hasAttribute("inert")).toBe(true);
});

// Seen on Jesús's phone (28/11): with many pages the list buried the agents and the entries; the long list goes last.
it("the long list of pages comes after the agents and the entries", () => {
  menu();
  const orden = [...host.querySelectorAll<HTMLElement>("[data-menu-agente], [data-menu-entrada], [data-menu-pagina]")].map((x) => (x.dataset.menuPagina ? "pagina" : x.dataset.menuAgente ? "agente" : "entrada"));
  expect(orden.indexOf("pagina")).toBeGreaterThan(orden.lastIndexOf("entrada"));
  expect(orden.indexOf("agente")).toBeLessThan(orden.indexOf("entrada"));
});

// Jesús, 28/11: the menu clear of the safe areas — what scrolls lives between the status bar and the navigation bar.
it("its content scrolls inside a box that keeps clear of the safe areas", () => {
  menu();
  const lista = host.querySelector(".ini-cajon > .ini-cajon-lista")!;
  expect(lista.querySelector("[data-menu-pagina]")).not.toBeNull();
  expect(lista.querySelector(".ini-cajon-arriba")).not.toBeNull();
});
