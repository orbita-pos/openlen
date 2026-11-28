// THE WORKSPACE'S THEMES ON THE PHONE (28/11, Jesús: «que tenga también lo del theme»): the same GET/PUT /api/themes the
// web's picker uses (spec local 2026-11-27-temas-del-workspace, §4.4), with the phone's key. A pick from here is the
// person's pick for all their OpenLen, the web's «Usar en todas partes».
import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import type { AvailableTheme, ResolvedTheme } from "@/lib/themes/resolve";

export interface EstadoDeTemas {
  /** The ref saved for all their OpenLen, if any. */
  enTodas: string | null;
  resolved: ResolvedTheme | null;
  twin: ResolvedTheme | null;
  available: AvailableTheme[];
}

/** `null`: themes are off on this server (404), or a server from before that only takes the web's session. */
export async function leerTemas(c: ClienteDeOpenLen, locale: string, projectId: string | null): Promise<EstadoDeTemas | null> {
  const q = new URLSearchParams({ locale, ...(projectId ? { project: projectId } : {}) });
  const r = await c.pedir(`/api/themes?${q.toString()}`);
  if (r.status === 404 || r.status === 401) return null;
  if (!r.ok) throw new Error(String(r.status));
  const j = (await r.json()) as { applied?: { everywhere?: string | null }; resolved?: ResolvedTheme | null; twin?: ResolvedTheme | null; available?: AvailableTheme[] };
  return { enTodas: j.applied?.everywhere ?? null, resolved: j.resolved ?? null, twin: j.twin ?? null, available: Array.isArray(j.available) ? j.available : [] };
}

/** Picks a theme for all the person's OpenLen (`null` turns it off). */
export async function elegirTema(c: ClienteDeOpenLen, themeRef: string | null): Promise<boolean> {
  const r = await c
    .pedir("/api/themes", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ scope: "everywhere", themeRef }) })
    .catch(() => null);
  return r?.ok ?? false;
}

/** A scene (or a still) as a local URL for CSS: the installed ones are the person's alone, so the key must go with it. */
export async function escenaLocal(c: ClienteDeOpenLen, url: string): Promise<string> {
  const r = await c.pedir(url);
  if (!r.ok) throw new Error(String(r.status));
  return URL.createObjectURL(await r.blob());
}

// Someone picked a theme (the «Temas» panel): the layer reads the state again.
const CAMBIO = "len-tema-de-openlen";
export const avisarCambioDeTema = (): void => void window.dispatchEvent(new Event(CAMBIO));
export function alCambiarElTema(f: () => void): () => void {
  window.addEventListener(CAMBIO, f);
  return () => window.removeEventListener(CAMBIO, f);
}
