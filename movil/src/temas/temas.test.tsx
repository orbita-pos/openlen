import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AvailableTheme, ResolvedTheme } from "@/lib/themes/resolve";

import { elegirTema, leerTemas } from "./api";
import { ElegirTema, temasParaLaVentana } from "./elegir-tema";
import { temaParaLaVentana } from "./use-tema";

vi.mock("use-intl", () => ({ useTranslations: () => (s: string) => s }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tema = (ref: string, window: "light" | "dark", twinRef?: string): ResolvedTheme => ({ ref, window, ...(twinRef ? { twinRef } : {}), glass: { blur: 16, opacity: 0.6, tint: "#fff" }, heavy: false, title: ref });
const card = (ref: string, window: "light" | "dark", twinRef?: string): AvailableTheme => ({ ref, title: ref, blurb: "", window, ...(twinRef ? { twinRef } : {}), stillUrl: `/api/themes/scene?ref=${ref}&still=1`, source: "bundled" });

describe("the theme for the app's window", () => {
  it("takes the twin made for the app's window, else the theme itself", () => {
    const pond = tema("bundled:pond", "light", "bundled:pond-night");
    const night = tema("bundled:pond-night", "dark", "bundled:pond");
    expect(temaParaLaVentana(pond, night, "dark")).toBe(night);
    expect(temaParaLaVentana(pond, night, "light")).toBe(pond);
    expect(temaParaLaVentana(tema("bundled:dunes", "light"), null, "dark")?.ref).toBe("bundled:dunes");
    expect(temaParaLaVentana(null, null, "light")).toBeNull();
  });

  it("offers a theme with a twin only in its window, and every theme without one", () => {
    const xs = [card("bundled:pond", "light", "bundled:pond-night"), card("bundled:pond-night", "dark", "bundled:pond"), card("bundled:dunes", "dark")];
    expect(temasParaLaVentana(xs, "light").map((x) => x.ref)).toEqual(["bundled:pond", "bundled:dunes"]);
  });
});

describe("the themes API with the phone's key", () => {
  it("reads the state; 404 (themes off, or a server from before) is no themes", async () => {
    const pedir = vi.fn(async () => Response.json({ applied: { project: null, everywhere: "bundled:pond" }, resolved: null, twin: null, available: [] }));
    expect(await leerTemas({ pedir, avisarAlCerrar: vi.fn() }, "es", "p1")).toEqual({ enTodas: "bundled:pond", resolved: null, twin: null, available: [] });
    expect(pedir).toHaveBeenCalledWith("/api/themes?locale=es&project=p1");
    const off = vi.fn(async () => new Response(null, { status: 404 }));
    expect(await leerTemas({ pedir: off, avisarAlCerrar: vi.fn() }, "es", null)).toBeNull();
  });

  it("a pick is for all the person's OpenLen", async () => {
    const pedir = vi.fn(async () => Response.json({ ok: true }));
    expect(await elegirTema({ pedir, avisarAlCerrar: vi.fn() }, "bundled:pond")).toBe(true);
    expect(pedir).toHaveBeenCalledWith("/api/themes", expect.objectContaining({ method: "PUT", body: JSON.stringify({ scope: "everywhere", themeRef: "bundled:pond" }) }));
  });
});

describe("the picker", () => {
  let root: Root;
  let host: HTMLDivElement;
  afterEach(() => { act(() => root.unmount()); host.remove(); });

  it("marks the theme on, and a tap saves the pick and reads it again", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
    let enTodas: string | null = null;
    const pedir = vi.fn(async (ruta: string, init?: RequestInit) => {
      if (init?.method === "PUT") { enTodas = (JSON.parse(String(init.body)) as { themeRef: string | null }).themeRef; return Response.json({ ok: true }); }
      return Response.json({ applied: { project: null, everywhere: enTodas }, resolved: null, twin: null, available: [card("bundled:pond", "light"), card("bundled:dunes", "light")] });
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<ElegirTema cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" />));
    const pulsado = () => [...host.querySelectorAll<HTMLButtonElement>(".tema-card")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.tema ?? "off");
    expect(pulsado()).toEqual(["off"]);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-tema="bundled:dunes"]')!.click());
    expect(pulsado()).toEqual(["bundled:dunes"]);
    vi.unstubAllGlobals();
  });
});
