// @vitest-environment jsdom
// THE HOME'S MODE PICKER (Jesús, 21/12): Len or Len Spark for the first message, with the chat's own words.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({ useTranslations: () => (clave: string) => clave }));

import { HeroModePicker, type HomeMode } from "./hero-mode-picker";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
});

function render(value: HomeMode, onChange: (m: HomeMode) => void, options: readonly HomeMode[] = ["len", "mini"]) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<HeroModePicker value={value} options={options} onChange={onChange} />));
  return host;
}

describe("the home's mode picker", () => {
  it("lists the free Len only when it is offered, with its tag", () => {
    const host = render("free", () => {}, ["len", "free"]);
    const pill = host.querySelector("button")!;
    expect(pill.textContent).toContain("composer.modeFree");
    act(() => pill.click());
    expect([...host.querySelectorAll('[role="menuitemradio"]')].map((r) => r.textContent)).toEqual([
      "composer.modeLencomposer.modeLenRecommendedcomposer.modeLenDesc",
      "composer.modeFreecomposer.modeFreeBadgecomposer.modeFreeDesc",
    ]);
  });

  it("says Len, and opens to Len (recommended) and Len Spark with the chat's lines", () => {
    const host = render("len", () => {});
    const pill = host.querySelector("button")!;
    expect(pill.textContent).toContain("composer.modeLen");
    act(() => pill.click());
    const rows = [...host.querySelectorAll('[role="menuitemradio"]')];
    expect(rows.map((r) => r.textContent)).toEqual([
      "composer.modeLencomposer.modeLenRecommendedcomposer.modeLenDesc",
      "composer.modeMinicomposer.modeMiniDesc",
    ]);
    expect(rows[0]!.getAttribute("aria-checked")).toBe("true");
  });

  it("🔴 picking Len Spark tells the box, and closes", () => {
    const onChange = vi.fn();
    const host = render("len", onChange);
    act(() => host.querySelector("button")!.click());
    act(() => (host.querySelectorAll('[role="menuitemradio"]')[1] as HTMLButtonElement).click());
    expect(onChange).toHaveBeenCalledWith("mini");
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("says Len Spark once it is picked", () => {
    const host = render("mini", () => {});
    expect(host.querySelector("button")!.textContent).toContain("composer.modeMini");
  });
});
