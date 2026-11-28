// @vitest-environment jsdom
// The theme before the first frame (28/11): the inline script of `lib/themes/prepaint.ts`, RUN as the browser runs it
// (its regexes live inside a template literal — one wrong escape and the whole script is a syntax error that no `try`
// catches), and its release by the layer.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { releaseThemePrepaint } from "@/components/workspace-v2/theme/prepaint-release";

import { PREPAINT_ATTR, PREPAINT_GLASS_ATTR, PREPAINT_WINDOW_ATTR, THEME_PREPAINT_SCRIPT } from "./prepaint";

const KEY = "openlen:workspace-theme:";
const REEF = { ref: "bundled:night-reef", window: "dark", sceneUrl: "/api/themes/scene?ref=reef", stillUrl: "/api/themes/scene?ref=reef&still=1", glass: { blur: 16, opacity: 0.6, tint: "#0b1a2a" } };
const DAWN = { ref: "bundled:dawn", window: "light", sceneUrl: "/api/themes/scene?ref=dawn", stillUrl: "/api/themes/scene?ref=dawn&still=1", glass: { blur: 12, opacity: 0.5 } };

const html = () => document.documentElement;
const run = (path: string) => {
  window.history.replaceState(null, "", path);
  new Function(THEME_PREPAINT_SCRIPT)();
};
let reduced = false;

beforeEach(() => {
  window.localStorage.clear();
  html().className = "";
  for (const a of [...html().attributes]) if (a.name !== "lang") html().removeAttribute(a.name);
  reduced = false;
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduced-motion") ? reduced : false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
afterEach(() => window.history.replaceState(null, "", "/"));

describe("the prepaint script", () => {
  it("is valid JavaScript and does nothing without a cached answer", () => {
    expect(() => new Function(THEME_PREPAINT_SCRIPT)).not.toThrow();
    run("/es/new");
    expect(html().hasAttribute(PREPAINT_ATTR)).toBe(false);
  });

  it("🔴 on /new paints the «everywhere» scene with its glass before anything else", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: REEF, twin: null }));
    html().classList.add("dark");
    run("/es/new?view=projects");
    expect(html().hasAttribute(PREPAINT_ATTR)).toBe(true);
    expect(html().hasAttribute(PREPAINT_GLASS_ATTR)).toBe(true);
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toBe(`url("${REEF.sceneUrl}")`);
    expect(html().style.getPropertyValue("--glass-tint")).toBe("#0b1a2a");
    expect(html().style.getPropertyValue("--glass-opacity")).toBe("0.6");
    expect(html().style.getPropertyValue("--glass-blur")).toBe("16px");
    expect(html().hasAttribute(PREPAINT_WINDOW_ATTR)).toBe(false);
  });

  it("a project's own answer wins over «everywhere»; an unknown project falls back to it", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: REEF, twin: null }));
    window.localStorage.setItem(KEY + "p1", JSON.stringify({ resolved: DAWN, twin: null }));
    run("/es/new?project=p1");
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toContain("dawn");
    html().removeAttribute(PREPAINT_ATTR);
    run("/es/new?project=p2");
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toContain("reef");
  });

  it("on /new picks the twin for the person's mode, and forces the theme's window only when there is none", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: REEF }));
    html().classList.add("dark");
    run("/es/new");
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toContain("reef");
    expect(html().classList.contains("dark")).toBe(true);
    expect(html().hasAttribute(PREPAINT_WINDOW_ATTR)).toBe(false);

    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: null }));
    run("/es/new");
    expect(html().classList.contains("dark")).toBe(false);
    expect(html().hasAttribute(PREPAINT_WINDOW_ATTR)).toBe(true);
  });

  it("the home is always dark: its dark twin, and <html>'s class is never touched there", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: REEF }));
    run("/es");
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toContain("reef");
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: null }));
    run("/en/");
    expect(html().classList.contains("dark")).toBe(false);
    expect(html().hasAttribute(PREPAINT_WINDOW_ATTR)).toBe(false);
  });

  it("only on the home and /new: no other page that wears the workspace is left with a scene nobody releases", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: REEF, twin: null }));
    for (const path of ["/es/pricing", "/es/assistant/lucia", "/es/new/x", "/desktop/abc", "/"]) {
      run(path);
      expect(html().hasAttribute(PREPAINT_ATTR), path).toBe(false);
    }
  });

  it("reduced motion paints the still copy; a scene URL that is not ours, or an odd tint, is not used", () => {
    reduced = true;
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: REEF, twin: null }));
    run("/es/new");
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toContain("still=1");

    html().removeAttribute(PREPAINT_ATTR);
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: { ...REEF, sceneUrl: "https://evil.example/x.svg" }, twin: null }));
    run("/es/new");
    expect(html().hasAttribute(PREPAINT_ATTR)).toBe(false);

    window.localStorage.setItem(KEY, JSON.stringify({ resolved: { ...REEF, glass: { ...REEF.glass, tint: "red;background:url(x)" } }, twin: null }));
    html().style.removeProperty("--glass-tint");
    run("/es/new");
    expect(html().style.getPropertyValue("--glass-tint")).toBe("");
  });

  it("broken storage is «no prepaint», never an error", () => {
    window.localStorage.setItem(KEY, "{not json");
    expect(() => run("/es/new")).not.toThrow();
    expect(html().hasAttribute(PREPAINT_ATTR)).toBe(false);
  });

  it("pins the cache key the layer writes", () => {
    const hook = readFileSync(join(process.cwd(), "components/workspace-v2/theme/use-workspace-theme.ts"), "utf8");
    expect(hook).toContain(`const CACHE_PREFIX = "${KEY}";`);
  });
});

describe("its release by the layer", () => {
  it("removes every mark, and gives <html> the person's mode back when the prepaint had switched it", () => {
    window.localStorage.setItem("inari:dark", "1");
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: null }));
    html().classList.add("dark");
    run("/es/new");
    expect(html().classList.contains("dark")).toBe(false);
    releaseThemePrepaint();
    expect(html().hasAttribute(PREPAINT_ATTR)).toBe(false);
    expect(html().hasAttribute(PREPAINT_GLASS_ATTR)).toBe(false);
    expect(html().hasAttribute(PREPAINT_WINDOW_ATTR)).toBe(false);
    expect(html().style.getPropertyValue("--theme-prepaint-scene")).toBe("");
    expect(html().style.getPropertyValue("--glass-opacity")).toBe("");
    expect(html().classList.contains("dark")).toBe(true);
  });

  it("leaves the class alone when the layer already forces the same window", () => {
    window.localStorage.setItem("inari:dark", "1");
    window.localStorage.setItem(KEY, JSON.stringify({ resolved: DAWN, twin: null }));
    html().classList.add("dark");
    run("/es/new");
    html().setAttribute("data-theme-forced-window", "light");
    releaseThemePrepaint();
    expect(html().classList.contains("dark")).toBe(false);
  });
});
