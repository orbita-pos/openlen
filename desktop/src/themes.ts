import { useSyncExternalStore, type CSSProperties } from "react";
import { BUNDLED_THEMES } from "@/lib/themes/bundled";
import { stillScene } from "@/lib/themes/scene-check";

/** OpenLen's own gallery of themes, kept inside the app. */
const SCENES = import.meta.glob<string>("../../lib/themes/bundled/*.svg", { query: "?url", import: "default", eager: true });
const SOURCES = import.meta.glob<string>("../../lib/themes/bundled/*.svg", { query: "?raw", import: "default" });
const fileOf = (id: string) => `../../lib/themes/bundled/${id}.svg`;

export interface Theme {
  readonly id: string;
  readonly window: "light" | "dark";
  readonly titles: Readonly<Record<string, string | undefined>>;
  readonly scene: string;
  readonly style: CSSProperties;
}

/** Scenes with drawing under the text: more veil than OpenLen's glass has, until the quiet text reads (4.5:1). */
const VEIL: Readonly<Record<string, number>> = { "deep-water": 0.64, "garden-beetles": 0.66, "koi-mosaic": 0.6 };

export const THEMES: readonly Theme[] = BUNDLED_THEMES.flatMap((t) => {
  const scene = SCENES[fileOf(t.id)];
  const glass = t.glass || undefined;
  if (!scene || !glass) return [];
  const veil = VEIL[t.id] ?? t.glassAdjusted ?? glass.opacity;
  const tint = glass.tint ?? t.measured ?? (t.window === "dark" ? "#0d0a0b" : "#f7f4f4");
  return [{ id: t.id, window: t.window, titles: t.titles, scene, style: { "--tint": tint, "--veil": `${Math.round(veil * 100)}%` } as CSSProperties }];
});

const KEY = "len:theme";
const NONE = "none";
const FIRST = "honu-lagoon";
const listeners = new Set<() => void>();

/** The theme's id, or null for none. */
export function chosenTheme(): string | null {
  let kept: string | null = null;
  try {
    kept = localStorage.getItem(KEY);
  } catch {
    // Without storage, the first one.
  }
  if (kept === NONE) return null;
  return THEMES.some((t) => t.id === kept) ? kept : FIRST;
}

export function chooseTheme(id: string | null): void {
  try {
    localStorage.setItem(KEY, id ?? NONE);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useTheme(): Theme | null {
  const id = useSyncExternalStore(listen, chosenTheme);
  return THEMES.find((t) => t.id === id) ?? null;
}

/** Light or dark is the theme's; without one, the system's. */
export function followTheme(): void {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const theme = THEMES.find((t) => t.id === chosenTheme());
    document.documentElement.classList.toggle("dark", theme ? theme.window === "dark" : system.matches);
  };
  apply();
  listeners.add(apply);
  system.addEventListener("change", apply);
}

const stills = new Map<string, Promise<string>>();

/** The scene without movement, as an address for an image. */
export function stillOf(id: string): Promise<string> {
  let still = stills.get(id);
  if (!still) {
    still = SOURCES[fileOf(id)]!().then((svg) => URL.createObjectURL(new Blob([stillScene(svg)], { type: "image/svg+xml" })));
    stills.set(id, still);
  }
  return still;
}
