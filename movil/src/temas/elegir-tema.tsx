// PICKING THE THEME ON THE PHONE (28/11), in the «Temas» panel (panel-temas.tsx): the themes the person can use (the gallery that comes with
// OpenLen and the ones they installed), one card each with its still, and «Desactivar». A tap is the web's «Usar en todas
// partes»: saved for all their OpenLen at once, and the layer (use-tema.ts) reads it again. Only the themes for the app's
// window are offered, and those with no twin; the texts are the web picker's own (`wsChrome.themes`).
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";

import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import type { AvailableTheme } from "@/lib/themes/resolve";

import { temaGuardado } from "../tema";
import { avisarCambioDeTema, elegirTema, escenaLocal, leerTemas, type EstadoDeTemas } from "./api";
import "./elegir-tema.css";

/** The cards for the app's window: a theme with a twin is offered in the window it is made for. */
export function temasParaLaVentana(available: readonly AvailableTheme[], ventana: "light" | "dark"): AvailableTheme[] {
  return available.filter((x) => !x.twinRef || x.window === ventana);
}

function Miniatura({ cliente, url }: { cliente: ClienteDeOpenLen; url: string | undefined }) {
  const caja = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const el = caja.current;
    if (!url || !el) return;
    let vivo = true;
    let local: string | null = null;
    // Only once it scrolls into view: the gallery has dozens, and each still is an SVG.
    const ver = new IntersectionObserver((xs) => {
      if (!xs.some((x) => x.isIntersecting)) return;
      ver.disconnect();
      void escenaLocal(cliente, url).then((u) => { if (vivo) { local = u; setSrc(u); } else URL.revokeObjectURL(u); }, () => {});
    });
    ver.observe(el);
    return () => { vivo = false; ver.disconnect(); if (local) URL.revokeObjectURL(local); };
  }, [cliente, url]);
  return <span ref={caja} className="tema-mini" aria-hidden style={src ? { backgroundImage: `url("${src}")` } : undefined} />;
}

export function ElegirTema({ cliente, idioma }: { cliente: ClienteDeOpenLen; idioma: string }) {
  const t = useTranslations("movil.temas");
  const [estado, setEstado] = useState<EstadoDeTemas | null | "fallo">(null);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [lectura, setLectura] = useState(0);
  useEffect(() => {
    let vivo = true;
    void leerTemas(cliente, idioma, null).then((e) => vivo && setEstado(e ?? "fallo"), () => vivo && setEstado("fallo"));
    return () => { vivo = false; };
  }, [cliente, idioma, lectura]);
  // Themes off on this server (or one from before): nothing to offer, so nothing shows.
  if (estado === null) return null;
  if (estado === "fallo") return null;
  const elegir = async (ref: string | null) => {
    setGuardando(ref ?? "off");
    const ok = await elegirTema(cliente, ref);
    setGuardando(null);
    if (ok) { avisarCambioDeTema(); setLectura((n) => n + 1); }
  };
  const actual = estado.enTodas;
  const temas = temasParaLaVentana(estado.available, temaGuardado());
  return (
    <div className="tema-fila" role="group" aria-label={t("title")} data-temas="">
        <button type="button" className="tema-card" aria-pressed={actual === null} disabled={guardando !== null} onClick={() => void elegir(null)}>
          <span className="tema-mini tema-ninguno" aria-hidden />
          <span>{t("off")}</span>
        </button>
        {temas.map((x) => (
          <button type="button" key={x.ref} className="tema-card" data-tema={x.ref} aria-pressed={actual === x.ref || (x.twinRef !== undefined && actual === x.twinRef)} disabled={guardando !== null} onClick={() => void elegir(x.ref)}>
            <Miniatura cliente={cliente} url={x.stillUrl} />
            <span>{x.title}</span>
          </button>
        ))}
    </div>
  );
}
