// THE THEME'S LAYER ON THE PHONE (28/11): what the web's `ThemeBackdrop` does, for the phone's chat. The person's pick
// (GET /api/themes) is read, the twin for the app's own window chosen (the app's light/dark, `tema.ts`), the scene
// fetched with the key (an installed one is the person's alone) and handed to CSS on <html>:
//   data-tema-escena + --tema-escena (url), --tema-tinte, --tema-opacidad, --tema-blur.
// `tema.css` paints it behind Len's chat under the glass — never over the person's page. A theme with no twin for the
// app's window switches the app to the theme's window while it is on, never saving it (as the web does with `.dark`).
// Motion: reduced motion starts still; otherwise two seconds of frames, and a slow phone gets the still scene (the
// web's own guard, `motion-guard.ts`).
import { useEffect, useState } from "react";

import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import { measureFps, prefersReducedMotion, shouldStayStill } from "@/components/workspace-v2/theme/motion-guard";
import type { ResolvedTheme } from "@/lib/themes/resolve";

import { temaGuardado, type Tema } from "../tema";
import { alCambiarElTema, escenaLocal, leerTemas } from "./api";

const TEMA_ATTR = "data-tema-escena";

/** The theme for the app's window: its twin when the twin is made for it, else itself. */
export function temaParaLaVentana(resolved: ResolvedTheme | null, twin: ResolvedTheme | null, ventana: Tema): ResolvedTheme | null {
  if (!resolved) return null;
  return resolved.window !== ventana && twin?.window === ventana ? twin : resolved;
}

/** Whether themes are on for this person here (the «Temas» button shows only then). */
export function useTemaDeOpenLen(cliente: ClienteDeOpenLen, idioma: string, projectId: string | null): boolean {
  const [tema, setTema] = useState<ResolvedTheme | null>(null);
  const [encendidos, setEncendidos] = useState(false);
  const [ventana, setVentana] = useState<Tema>(temaGuardado);
  const [lectura, setLectura] = useState(0);

  // The pick: read now, when it changes here (the «Temas» panel), and when the app's own window changes (`tema.ts` says so).
  useEffect(() => alCambiarElTema(() => setLectura((n) => n + 1)), []);
  useEffect(() => {
    const f = () => setVentana(temaGuardado());
    window.addEventListener("len-ventana", f);
    return () => window.removeEventListener("len-ventana", f);
  }, []);
  useEffect(() => {
    let vivo = true;
    void leerTemas(cliente, idioma, projectId).then(
      (e) => { if (vivo) { setEncendidos(e !== null); setTema(e ? temaParaLaVentana(e.resolved, e.twin, ventana) : null); } },
      () => {},
    );
    return () => { vivo = false; };
  }, [cliente, idioma, projectId, ventana, lectura]);

  // The window: the theme's when it has none for the app's (never saved: `aplicarTema` would save it).
  const forzar = tema && tema.window !== ventana ? tema.window : null;
  useEffect(() => {
    if (!forzar) return;
    document.documentElement.dataset.theme = forzar;
    return () => { document.documentElement.dataset.theme = temaGuardado(); };
  }, [forzar]);

  // The scene: moving, unless reduced motion or a slow phone; then the still one.
  const [quieta, setQuieta] = useState(false);
  const ref = tema?.ref ?? null;
  const url = tema ? (quieta || prefersReducedMotion() ? tema.stillUrl ?? tema.sceneUrl : tema.sceneUrl) : undefined;
  useEffect(() => setQuieta(false), [ref]);
  useEffect(() => {
    const html = document.documentElement;
    const glass = tema && tema.glass !== false ? tema.glass : null;
    if (!tema || !url || !glass) return;
    let vivo = true;
    let local: string | null = null;
    void escenaLocal(cliente, url).then(
      (u) => {
        if (!vivo) { URL.revokeObjectURL(u); return; }
        local = u;
        html.setAttribute(TEMA_ATTR, "");
        html.style.setProperty("--tema-escena", `url("${u}")`);
        if (glass.tint) html.style.setProperty("--tema-tinte", glass.tint);
        else html.style.removeProperty("--tema-tinte");
        html.style.setProperty("--tema-opacidad", String(glass.opacity));
        html.style.setProperty("--tema-blur", `${glass.blur}px`);
        if (url !== tema.sceneUrl || !tema.stillUrl) return;
        void measureFps().then((fps) => {
          if (vivo && shouldStayStill({ reducedMotion: prefersReducedMotion(), fps, renderer: null, heavy: tema.heavy })) setQuieta(true);
        });
      },
      () => {},
    );
    return () => {
      vivo = false;
      html.removeAttribute(TEMA_ATTR);
      for (const p of ["--tema-escena", "--tema-tinte", "--tema-opacidad", "--tema-blur"]) html.style.removeProperty(p);
      if (local) URL.revokeObjectURL(local);
    };
  }, [cliente, tema, url]);
  return encendidos;
}

