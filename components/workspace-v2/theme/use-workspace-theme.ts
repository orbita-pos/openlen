"use client";

// WHICH THEME THE WORKSPACE PAINTS (spec local 2026-11-27-temas-del-workspace, §4.4): what `GET /api/themes` says
// applies to this person in this project (`lib/themes/resolve.ts` decides; this only reads it), and the picker's
// «Vista previa» — a theme shown in THIS TAB only, kept in memory until it ends or the page goes, like the `preview` of
// Claude Code's `theme-examples`. The preview and the reload are one store for the whole tab, so the picker (another
// component, Task 9) and the layer behind the workspace see the same thing without passing anything down.
//
// Every failure is «no theme»: themes off (404), signed out, a network error. Nothing goes to the console — a theme is
// decoration, and the workspace works the same without one (Review Focus 2).
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useLocale } from "next-intl";

import type { ResolvedTheme } from "@/lib/themes/resolve";

// ─── the tab's own store: the preview and a reload counter ──────────────────

let previewRef: string | null = null;
let reloads = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Shows a theme in this tab without saving it; `null` ends the preview. */
export function previewWorkspaceTheme(ref: string | null): void {
  if (previewRef === ref) return;
  previewRef = ref;
  emit();
}

/** Reads the picks again (after the picker saves one, or Len's `set_theme`). */
export function reloadWorkspaceThemes(): void {
  reloads += 1;
  emit();
}

const snapshot = () => `${reloads}\u0000${previewRef ?? ""}`;
const previewSnapshot = () => previewRef;

/** The ref being previewed in this tab, or null — and nothing else: no read of the themes (the picker has its own). */
export function useThemePreview(): string | null {
  return useSyncExternalStore(subscribe, previewSnapshot, () => null);
}

// ─── the hook ───────────────────────────────────────────────────────────────

interface ThemeAnswer {
  resolved: ResolvedTheme | null;
  twin: ResolvedTheme | null;
}

export interface WorkspaceTheme extends ThemeAnswer {
  /** The ref being previewed in this tab, or null. */
  previewing: string | null;
  /** The server has answered (or failed) at least once for this mount: what is shown is no longer only a head start. */
  settled: boolean;
  preview(ref: string | null): void;
  reload(): void;
}

function themesUrl(projectId: string | null, locale: string, preview: string | null): string {
  const query = new URLSearchParams();
  if (projectId) query.set("project", projectId);
  query.set("locale", locale);
  if (preview !== null) query.set("preview", preview);
  return `/api/themes?${query.toString()}`;
}

async function readThemes(url: string, preview: boolean, signal: AbortSignal): Promise<ThemeAnswer> {
  const none: ThemeAnswer = { resolved: null, twin: null };
  try {
    const res = await fetch(url, { cache: "no-store", signal });
    if (!res.ok) return none;
    const body = (await res.json()) as { resolved?: ResolvedTheme | null; twin?: ResolvedTheme | null; previewed?: { resolved: ResolvedTheme; twin: ResolvedTheme | null } | null };
    // A preview the server could not resolve shows the pick, as if there were no preview.
    const source = preview && body.previewed ? body.previewed : body;
    return { resolved: source.resolved ?? null, twin: source.twin ?? null };
  } catch {
    return none;
  }
}

// The last answer, kept in this browser per project, so a reload paints the theme at once instead of the default
// workspace for the second or two `GET /api/themes` takes (seen in the browser on 27/11). It is only a head start: the
// server's answer always replaces it. Storage can be missing or throw (private window, blocked site data): then there
// is simply no head start.
const CACHE_PREFIX = "openlen:workspace-theme:";

// The same head start in memory for this tab: a page change remounts the layer (the home and /new are different pages),
// and this one is there with no storage at all. Empty when the page first loads, so hydration still matches the server.
const lastAnswers = new Map<string, ThemeAnswer>();

/** Forgets this tab's head starts — for tests, which share one module across cases. */
export function forgetThemeAnswersInTab(): void {
  lastAnswers.clear();
}

/** Forgets every head start, in this tab and in this browser: nobody is signed in, so no one's theme may be painted
 *  before the next first frame (`lib/themes/prepaint.ts` reads the browser's copy). */
export function forgetThemeAnswers(): void {
  lastAnswers.clear();
  try {
    const stale: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(CACHE_PREFIX)) stale.push(key);
    }
    for (const key of stale) window.localStorage.removeItem(key);
  } catch {
    // nothing stored, or storage blocked: nothing to forget
  }
}

/** The head start for `projectId`: this tab's last answer for it, else this browser's, else — for a project never
 *  opened here — the answer with no project (the «everywhere» pick, which is what most projects show). */
function headStart(projectId: string | null): ThemeAnswer | null {
  const own = lastAnswers.get(projectId ?? "") ?? cachedAnswer(projectId);
  if (own || projectId === null) return own;
  return lastAnswers.get("") ?? cachedAnswer(null);
}

function cachedAnswer(projectId: string | null): ThemeAnswer | null {
  try {
    const raw = window.localStorage.getItem(CACHE_PREFIX + (projectId ?? ""));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ThemeAnswer;
    return parsed && typeof parsed === "object" && "resolved" in parsed ? { resolved: parsed.resolved ?? null, twin: parsed.twin ?? null } : null;
  } catch {
    return null;
  }
}

function rememberAnswer(projectId: string | null, answer: ThemeAnswer): void {
  lastAnswers.set(projectId ?? "", answer);
  try {
    const key = CACHE_PREFIX + (projectId ?? "");
    if (answer.resolved === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(answer));
  } catch {
    // no head start next time
  }
}

/** The theme that applies to this person in `projectId` (`null` = none open: only «everywhere»), and its twin. */
export function useWorkspaceTheme(projectId: string | null): WorkspaceTheme {
  const locale = useLocale();
  const key = useSyncExternalStore(subscribe, snapshot, () => "");
  const preview = key === "" ? null : previewRef;
  const [answer, setAnswer] = useState<ThemeAnswer>({ resolved: null, twin: null });
  const [settled, setSettled] = useState(false);

  // The head start BEFORE the first paint (a layout effect): with a plain effect a page change painted one frame of the
  // workspace's own colours before the theme came back (Jesús, 28/11: «se pone su color original por unos milisegundos»).
  useLayoutEffect(() => {
    if (preview !== null) return; // a preview is not saved
    const start = headStart(projectId);
    if (start) setAnswer(start);
  }, [projectId, preview]);

  useEffect(() => {
    const controller = new AbortController();
    void readThemes(themesUrl(projectId, locale, preview), preview !== null, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      setAnswer(next);
      setSettled(true);
      if (preview === null) rememberAnswer(projectId, next);
    });
    return () => controller.abort();
    // `key` carries the reload counter: a reload with the same preview reads again.
  }, [projectId, locale, preview, key]);

  return { ...answer, settled, previewing: preview, preview: previewWorkspaceTheme, reload: reloadWorkspaceThemes };
}
