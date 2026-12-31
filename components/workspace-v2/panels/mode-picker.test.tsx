import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({ useLocale: () => "es" }));

import { ModePicker } from "./mode-picker";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
// Como en mando-esfuerzo.test.tsx: el traductor devuelve la CLAVE.
const t = (clave: string) => clave;

function montar(props: Partial<Parameters<typeof ModePicker>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      <ModePicker mode="len" modes={["len", "dynamis"]} onChange={() => undefined} abierto onAbrir={() => undefined} t={t} {...props} />,
    );
  });
  return host;
}

const opciones = (host: HTMLElement) => [...host.querySelectorAll('[role="menuitemradio"]')] as HTMLButtonElement[];
const disparador = (host: HTMLElement) => host.querySelector("button[aria-haspopup]") as HTMLButtonElement;

afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  document.body.innerHTML = "";
});

describe("the free Len in the picker", () => {
  const free = { left: 62, resetsAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(), needsEmail: false };
  it("comes after Len Spark, says it is free and draws what is left of it", () => {
    const host = montar({ modes: ["dynamis", "free", "mini", "len"], free });
    expect(opciones(host).map((b) => b.querySelector("span span")?.textContent)).toEqual(["composer.modeLen", "composer.modeMini", "composer.modeFree", "composer.modeDynamis"]);
    expect(host.textContent).toContain("composer.modeFreeBadge");
    expect(host.querySelector('[role="meter"]')?.getAttribute("aria-valuenow")).toBe("62");
    expect(host.textContent).toContain("composer.modeFreeBack");
  });
  it("whole, it gives no hour; without a confirmed email it asks for that instead of the bar", () => {
    expect(montar({ modes: ["len", "free"], free: { ...free, left: 100 } }).textContent).not.toContain("composer.modeFreeBack");
    const host = montar({ modes: ["len", "free"], free: { ...free, needsEmail: true } });
    expect(host.textContent).toContain("composer.modeFreeEmail");
    expect(host.querySelector('[role="meter"]')).toBeNull();
  });
});

describe("el selector «Len» / «Len Dynamis»", () => {
  it("ofrece los dos, Len primero, cada uno con lo que hace", () => {
    const textos = opciones(montar()).map((b) => b.textContent ?? "");
    expect(textos).toHaveLength(2);
    expect(textos[0]).toContain("composer.modeLen");
    expect(textos[0]).toContain("composer.modeLenDesc");
    expect(textos[1]).toContain("composer.modeDynamis");
    expect(textos[1]).toContain("composer.modeDynamisDesc");
  });

  it("el botón dice qué Len trabajará, y marca el elegido", () => {
    const host = montar({ mode: "dynamis" });
    expect(disparador(host).textContent).toContain("composer.modeDynamis");
    const marcados = opciones(host).filter((b) => b.getAttribute("aria-checked") === "true");
    expect(marcados).toHaveLength(1);
    expect(marcados[0]?.textContent).toContain("composer.modeDynamis");
  });

  it("elegir avisa del modo y cierra el menú", () => {
    const onChange = vi.fn();
    const onAbrir = vi.fn();
    const host = montar({ onChange, onAbrir });
    act(() => {
      opciones(host)[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith("dynamis");
    expect(onAbrir).toHaveBeenCalledWith(false);
  });

  it("cerrado no pinta el menú, sólo el botón", () => {
    const host = montar({ abierto: false });
    expect(opciones(host)).toHaveLength(0);
    expect(disparador(host).textContent).toContain("composer.modeLen");
  });

  it("Esc cierra sin elegir (el gancho compartido de los mandos)", () => {
    const onChange = vi.fn();
    const onAbrir = vi.fn();
    const host = montar({ onChange, onAbrir });
    act(() => {
      opciones(host)[0]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onAbrir).toHaveBeenCalledWith(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("en Gratis o Pro (`dynamisUpgradeHref`), Len Odyssey muestra insignia Max y enlaza al cambio de plan sin activar el modo", () => {
    const onChange = vi.fn();
    const onAbrir = vi.fn();
    const host = montar({
      dynamisUpgradeHref: "/api/billing/checkout?plan=max&locale=es",
      onChange,
      onAbrir,
    });
    expect(opciones(host)).toHaveLength(1);
    const enlace = host.querySelector('a[role="menuitem"]') as HTMLAnchorElement | null;
    expect(enlace).not.toBeNull();
    expect(enlace?.getAttribute("href")).toBe("/api/billing/checkout?plan=max&locale=es");
    expect(enlace?.textContent).toContain("composer.modeDynamis");
    expect(enlace?.textContent).toContain("composer.modeDynamisPlanBadge");
    expect(enlace?.textContent).toContain("composer.modeDynamisUpgradeDesc");
  });
});

// LEN MINI (spec local 2026-12-18-len-mini): the picker lists only the modes the server offers this
// person, in the order Len, Len mini, Len Odyssey, and recommends Len whenever there is a choice.
describe("el selector con Len mini", () => {
  it("con Len y Len mini ofrece dos opciones: Len, «Recomendado», y Len mini, cada una con lo que hace", () => {
    const texts = opciones(montar({ modes: ["len", "mini"] })).map((b) => b.textContent ?? "");
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("composer.modeLen");
    expect(texts[0]).toContain("composer.modeLenRecommended");
    expect(texts[0]).toContain("composer.modeLenDesc");
    expect(texts[1]).toContain("composer.modeMini");
    expect(texts[1]).toContain("composer.modeMiniDesc");
    expect(texts[1]).not.toContain("composer.modeLenRecommended");
  });

  it("con los tres, el orden es Len, Len mini, Len Odyssey", () => {
    const texts = opciones(montar({ modes: ["len", "mini", "dynamis"] })).map((b) => b.textContent ?? "");
    expect(texts).toHaveLength(3);
    expect(texts[0]).toContain("composer.modeLenDesc");
    expect(texts[1]).toContain("composer.modeMiniDesc");
    expect(texts[2]).toContain("composer.modeDynamisDesc");
  });

  it("«Recomendado» sólo va junto a Len, y sólo cuando hay algo entre lo que elegir", () => {
    const withChoice = montar({ modes: ["len", "dynamis"] });
    expect(withChoice.textContent).toContain("composer.modeLenRecommended");
    const onlyLen = montar({ modes: ["len"] });
    expect(opciones(onlyLen)).toHaveLength(1);
    expect(onlyLen.textContent).not.toContain("composer.modeLenRecommended");
  });

  it("el botón dice Len mini cuando es el elegido, y el menú lo marca", () => {
    const host = montar({ mode: "mini", modes: ["len", "mini"] });
    expect(disparador(host).textContent).toContain("composer.modeMini");
    expect(disparador(host).textContent).not.toContain("composer.modeLen");
    const checked = opciones(host).filter((b) => b.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0]?.textContent).toContain("composer.modeMiniDesc");
  });

  it("el botón se resalta con cualquier modo que no sea Len, y no con Len", () => {
    const isHighlighted = (host: HTMLElement) => disparador(host).className.includes("fg font-medium");
    expect(isHighlighted(montar({ mode: "len", modes: ["len", "mini"], variant: "pill", abierto: false }))).toBe(false);
    expect(isHighlighted(montar({ mode: "mini", modes: ["len", "mini"], variant: "pill", abierto: false }))).toBe(true);
    expect(isHighlighted(montar({ mode: "dynamis", modes: ["len", "mini", "dynamis"], variant: "pill", abierto: false }))).toBe(true);
  });

  it("elegir Len mini avisa de «mini» y cierra el menú", () => {
    const onChange = vi.fn();
    const onAbrir = vi.fn();
    const host = montar({ modes: ["len", "mini"], onChange, onAbrir });
    act(() => {
      opciones(host)[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith("mini");
    expect(onAbrir).toHaveBeenCalledWith(false);
  });

  it("con Odyssey bloqueado (`dynamisUpgradeHref`) sigue siendo un enlace, al final, y Len mini se elige normal", () => {
    const host = montar({ modes: ["len", "mini", "dynamis"], dynamisUpgradeHref: "/api/billing/checkout?plan=max&locale=es" });
    expect(opciones(host)).toHaveLength(2);
    expect(opciones(host)[1]?.textContent).toContain("composer.modeMiniDesc");
    const menu = host.querySelector('[role="menu"]')!;
    expect(menu.lastElementChild?.tagName).toBe("A");
    expect(menu.lastElementChild?.textContent).toContain("composer.modeDynamisPlanBadge");
  });
});
