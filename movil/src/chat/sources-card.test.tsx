import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("use-intl", () => ({ useTranslations: () => (k: string, v: { count: number }) => `${k} ${v.count}` }));
const abrirNavegador = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("../sesion/plataforma", () => ({ plataforma: { abrirNavegador } }));

import { SourcesCard } from "./sources-card";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("asks each site's logo once with the phone's client, and a page opens in the system browser", async () => {
  URL.createObjectURL = vi.fn(() => "blob:x/1");
  const pedir = vi.fn(async (ruta: string) => new Response("png", { status: ruta.includes("a.com") ? 200 : 404 }));
  const host = document.createElement("div");
  const root = createRoot(host);
  const sources = [
    { url: "https://www.a.com/1", title: "Uno" },
    { url: "https://a.com/2", title: "Dos" },
    { url: "https://b.com/", title: "Tres" },
  ];
  await act(async () => root.render(<SourcesCard cliente={{ pedir } as never} sources={sources} />));
  expect(host.textContent).toContain("count 3");
  expect(host.querySelectorAll("a")).toHaveLength(0);
  expect(host.querySelectorAll("img")).toHaveLength(1);
  await act(async () => host.querySelector<HTMLButtonElement>("[data-sources-toggle]")!.click());
  expect(pedir.mock.calls.map((c) => c[0])).toEqual(["/api/site-logo?host=a.com", "/api/site-logo?host=b.com"]);
  const links = host.querySelectorAll("a");
  expect(links).toHaveLength(3);
  act(() => links[1]!.click());
  expect(abrirNavegador).toHaveBeenCalledWith("https://a.com/2");
  act(() => root.unmount());
});
