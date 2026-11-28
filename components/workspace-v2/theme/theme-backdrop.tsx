"use client";

// THE LAYER BEHIND THE WORKSPACE (spec local 2026-11-27-temas-del-workspace, §4.3; Claude Code's desktop theme mods):
// the theme's scene as an `<img>` (it runs nothing: served with a CSP that allows none, and an image never runs script),
// fixed under everything; the workspace's surfaces turn to frosted glass over it; the theme's palette and font as custom
// properties of the workspace's root. A theme without a scene may still paint a still ground, never with glass.
//
// Mounted as the FIRST CHILD of `div.workspace-v2` (`app/[locale]/new/page.tsx`): it marks that root —
// `data-theme-layer`, `data-theme-glass`, `data-theme-font` and the custom properties on its `style` — and nothing else.
// The rules that read those marks live in `app/[locale]/new/tokens.css`: the glass is painted ONLY on the surfaces that
// carry `data-glass-surface` (the rail with Len's panel, the top bar, the start rail, the centre of /new with no project, Herramientas and Mis páginas), its blur on a
// `::before` so no surface becomes the containing block of a `position: fixed` child. 🔴 The client's canvas never shows
// the scene: nothing touches `--bg-preview`, and under a theme the canvas paints an opaque base below its own colour
// (Review Focus 5).
//
// The window (Review Focus 1): if the theme has a twin for the person's own mode, the twin is painted and nothing is
// forced; otherwise `<html>.dark` is switched to the theme's window while it is on — the class ONLY, never
// `localStorage["inari:dark"]` — and given back when it goes.
//
// Motion (Review Focus 3): reduced motion or WebGL drawn by software start on the still scene; otherwise the frames are
// counted for two seconds after the scene decodes and a slow machine gets the still one (`motion-guard.ts`).
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import type { ResolvedTheme } from "@/lib/themes/resolve";
import { personPrefersDark } from "@/lib/use-dark-mode";
import { THEME_TOKENS, type ThemeFont, type ThemeGround, type ThemeWindow } from "@/lib/themes/types";

import { detectRenderer, measureFps, prefersReducedMotion, shouldStayStill } from "./motion-guard";
// The mark on <html> while a theme forces the window, so the dark/light toggle can say why (it keeps the person's setting).
import { FORCED_WINDOW_ATTR } from "./use-forced-theme-window";
import { releaseThemePrepaint } from "./prepaint-release";
import { forgetThemeAnswersInTab, useWorkspaceTheme } from "./use-workspace-theme";

/** One generic stack per font a theme may ask for (`ThemeFont`); `code` is the monospace one. */
export const FONT_STACKS: Readonly<Record<ThemeFont, string>> = {
  sans: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  serif: "ui-serif, Georgia, Cambria, 'Times New Roman', Times, serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  code: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  cursive: "'Comic Sans MS', 'Segoe Print', 'Bradley Hand', cursive",
};

/** The three backgrounds the glass owns: under glass, a palette's value for them is left to the glass. */
const GLASS_TOKENS = new Set<string>(["--bg", "--bg-sidebar", "--bg-elev"]);
const PALETTE_TOKENS = new Set<string>(THEME_TOKENS);

// ─── a still ground, as CSS ─────────────────────────────────────────────────

/** Attribute text for the ground's SVG. The values are already validated raw colours and path data; escaped anyway. */
const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function vectorSvg(ground: Extract<ThemeGround, { vector: unknown }>["vector"], window: ThemeWindow): string {
  const fallback = ground.color ?? (window === "dark" ? "#ffffff" : "#000000");
  const paths = ground.paths
    .map((p) => {
      const color = attr(p.color ?? fallback);
      return p.strokeWidth !== undefined && p.strokeWidth > 0
        ? `<path d="${attr(p.d)}" fill="none" stroke="${color}" stroke-width="${p.strokeWidth}"/>`
        : `<path d="${attr(p.d)}" fill="${color}" fill-rule="evenodd"/>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${attr(ground.viewBox)}" preserveAspectRatio="xMidYMid slice">${paths}</svg>`;
}

export function groundStyle(ground: ThemeGround, window: ThemeWindow): CSSProperties {
  if ("color" in ground) return { backgroundColor: ground.color };
  if ("gradient" in ground) {
    const g = ground.gradient;
    const stops = g.stops.map((s) => (s.at === undefined ? s.color : `${s.color} ${Math.round(s.at * 10000) / 100}%`)).join(", ");
    const image = g.shape === "radial" ? `radial-gradient(${stops})` : `linear-gradient(${g.angle ?? 180}deg, ${stops})`;
    return {
      backgroundImage: image,
      backgroundSize: g.size ?? "100% 100%",
      backgroundRepeat: g.repeat ? "repeat" : "no-repeat",
    };
  }
  const v = ground.vector;
  return {
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(vectorSvg(v, window))}")`,
    backgroundSize: v.size ?? "cover",
    backgroundRepeat: v.repeat ? "repeat" : "no-repeat",
    backgroundPosition: "center",
  };
}

/** Scenes the motion guard swapped for their still copy in this tab: a page change remembers it. */
const sceneQuieted = new Set<string>();

/** Forgets what this tab learned (head starts and quieted scenes) — for tests, which share one module across cases. */
export function forgetThemeTabMemory(): void {
  sceneQuieted.clear();
  forgetThemeAnswersInTab();
}

const LAYER: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  width: "100%",
  height: "100%",
  zIndex: -1,
  pointerEvents: "none",
  userSelect: "none",
};

// ─── the component ──────────────────────────────────────────────────────────

export function ThemeBackdrop({ projectId }: { projectId: string | null }) {
  const anchor = useRef<HTMLDivElement>(null);
  const { resolved, twin, settled } = useWorkspaceTheme(projectId);

  // The person's own mode, decided exactly as the toggle decides it (`personPrefersDark`: their saved setting, else
  // their system's preference) — one rule, so the layer and the toggle never disagree. Unknown until mounted, so the
  // server and the first paint draw no layer.
  const [personDark, setPersonDark] = useState<boolean | null>(null);
  // 🔴 Every effect that decides what the first frame shows is a LAYOUT effect: the layer remounts on each page change,
  // and with plain effects the workspace's own colours were painted for a frame or two before the theme (28/11).
  useLayoutEffect(() => {
    const html = document.documentElement;
    // A surface with a window of its own (the home, always dark: `data-fixed-window` on its wrapper) is the "person's
    // mode" here — the person's setting does not change it, so a twin is picked for it and only it is switched.
    const fixed = anchor.current?.closest<HTMLElement>("[data-fixed-window]")?.getAttribute("data-fixed-window");
    if (fixed === "dark" || fixed === "light") {
      setPersonDark(fixed === "dark");
      return;
    }
    const read = () => setPersonDark(personPrefersDark());
    read();
    // The person may switch modes while a theme is on (the workspace's own toggle writes the class and the setting), or
    // their system may (with nothing saved, that is their mode).
    const observer = new MutationObserver(read);
    observer.observe(html, { attributes: true, attributeFilter: ["class"] });
    let media: MediaQueryList | null = null;
    try {
      media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener?.("change", read);
    } catch {
      media = null;
    }
    return () => {
      observer.disconnect();
      media?.removeEventListener?.("change", read);
    };
  }, []);

  const personWindow: ThemeWindow | null = personDark === null ? null : personDark ? "dark" : "light";
  const chosen =
    personWindow === null || !resolved
      ? null
      : resolved.window !== personWindow && twin && twin.window === personWindow
        ? twin
        : resolved;
  const force = chosen && personWindow !== null && chosen.window !== personWindow ? chosen.window : null;

  // Forcing the theme's window: the class only, and a mark that says so (the toggle reads it for its hint). Given back
  // to the person's own mode on the way out.
  useLayoutEffect(() => {
    if (!force) return;
    // A surface with its own window (the home) has its own `.dark` too: switched with <html>'s, since a `dark:` rule
    // matches under either (seen in the browser, 28/11: a light theme left the home's text white under <html>.dark).
    const host = anchor.current?.closest<HTMLElement>("[data-fixed-window]");
    const own = host?.getAttribute("data-fixed-window") === "dark";
    host?.classList.toggle("dark", force === "dark");
    const html = document.documentElement;
    html.classList.toggle("dark", force === "dark");
    html.setAttribute(FORCED_WINDOW_ATTR, force);
    return () => {
      host?.classList.toggle("dark", own);
      html.removeAttribute(FORCED_WINDOW_ATTR);
      html.classList.toggle("dark", personPrefersDark());
    };
  }, [force, personDark]);

  // The scene's source: the still one from the start with reduced motion or a software renderer.
  const [scene, setScene] = useState<{ ref: string; src: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const sceneUrl = chosen?.sceneUrl;
  const stillUrl = chosen?.stillUrl ?? chosen?.sceneUrl;
  const chosenRef = chosen?.ref ?? null;
  const heavy = chosen?.heavy ?? false;
  useLayoutEffect(() => {
    if (!chosenRef || !sceneUrl || !stillUrl) {
      setScene(null);
      return;
    }
    // A scene this tab already had to quiet stays quiet on the next page, instead of moving for two seconds again.
    const startStill =
      sceneQuieted.has(chosenRef) ||
      shouldStayStill({ reducedMotion: prefersReducedMotion(), fps: null, renderer: detectRenderer(), heavy: false });
    setScene({ ref: chosenRef, src: startStill ? stillUrl : sceneUrl });
  }, [chosenRef, sceneUrl, stillUrl]);

  const img = useRef<HTMLImageElement>(null);
  const shown = scene && chosen && scene.ref === chosen.ref && failed !== scene.src ? scene : null;
  const moving = shown !== null && shown.src === sceneUrl && sceneUrl !== stillUrl;

  // The guard: two seconds of frames once the moving scene has decoded; a slow machine gets the still one.
  useEffect(() => {
    if (!moving || !stillUrl || !chosenRef) return;
    let cancelled = false;
    void (async () => {
      try {
        await img.current?.decode?.();
      } catch {
        // A scene that cannot decode is the error handler's; nothing to measure.
        return;
      }
      if (cancelled) return;
      const fps = await measureFps();
      if (cancelled) return;
      if (shouldStayStill({ reducedMotion: prefersReducedMotion(), fps, renderer: null, heavy })) {
        sceneQuieted.add(chosenRef);
        setScene((current) => (current && current.ref === chosenRef ? { ref: chosenRef, src: stillUrl } : current));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [moving, stillUrl, chosenRef, heavy]);

  // The scene painted before the first frame (`lib/themes/prepaint.ts`) stays until this layer's image has loaded (its
  // `onLoad` below), so no frame shows neither; once the server has answered with no scene to show, it goes.
  useLayoutEffect(() => {
    if (settled && !shown) releaseThemePrepaint();
  }, [settled, shown]);
  useEffect(() => releaseThemePrepaint, []);

  const ground = chosen && !chosen.sceneUrl ? chosen.ground : undefined;
  const glass = shown && chosen && chosen.glass !== false ? chosen.glass : null;
  const layer = shown !== null || ground !== undefined;

  // The marks on the workspace's root, and only there.
  const colors = chosen?.colors;
  const font = chosen?.font;
  useLayoutEffect(() => {
    const root = anchor.current?.closest<HTMLElement>(".workspace-v2");
    if (!root) return;
    const props: [string, string][] = [];
    const attrs: string[] = [];
    if (layer) attrs.push("data-theme-layer");
    if (glass) {
      attrs.push("data-theme-glass");
      // No tint: none is set, and the CSS falls back to the root's own --bg (never transparent).
      if (glass.tint) props.push(["--glass-tint", glass.tint]);
      props.push(["--glass-opacity", String(glass.opacity)], ["--glass-blur", `${glass.blur}px`]);
    }
    for (const [token, value] of Object.entries(colors ?? {})) {
      if (!PALETTE_TOKENS.has(token) || (glass && GLASS_TOKENS.has(token))) continue;
      props.push([token, value]);
    }
    if (font) {
      attrs.push("data-theme-font");
      props.push(["--theme-font", FONT_STACKS[font]]);
    }
    for (const a of attrs) root.setAttribute(a, "");
    for (const [name, value] of props) root.style.setProperty(name, value);
    return () => {
      for (const a of attrs) root.removeAttribute(a);
      for (const [name] of props) root.style.removeProperty(name);
    };
  }, [layer, glass, colors, font]);

  return (
    <div ref={anchor} data-theme-backdrop="" aria-hidden="true" style={{ display: "contents" }}>
      {shown && (
        <img
          ref={img}
          src={shown.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          onLoad={releaseThemePrepaint}
          onError={() => {
            releaseThemePrepaint();
            setFailed(shown.src);
          }}
          style={{ ...LAYER, objectFit: "cover" }}
        />
      )}
      {ground && chosen && <div data-theme-ground="" style={{ ...LAYER, ...groundStyle(ground, chosen.window) }} />}
    </div>
  );
}
