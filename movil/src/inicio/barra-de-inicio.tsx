// THE HOME'S TOP BAR (spec local 2026-11-28-movil-como-gemini): as Gemini's — ☰ on the left, «Nombre ▾» in the middle
// (who you talk to: your agents, Len of your page, and «Crear un agente»), your account on the right. It is the chat's
// header (`PantallaChat`'s `cabecera`); her tools and Len's call button follow it there.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";

import { AssistantFigure } from "@/components/workspace-v2/assistant/figure";
import { lookOfRow } from "@/lib/assistants/look";
import type { AssistantListItem } from "@/lib/assistants/view";

import { LEN_CHOSEN } from "../asistente/app-mode";
import { useAtras } from "../atras";
import "./inicio.css";

export type Quien = { kind: "assistant"; assistant: AssistantListItem } | { kind: "len"; pageTitle: string };

export function BarraDeInicio(p: {
  quien: Quien;
  agentes: readonly AssistantListItem[];
  /** Len's page, for his row in the switcher; null: no page for Len (no row). */
  lenPagina: string | null;
  onMenu: () => void;
  onElegir: (id: string) => void;
  /** Absent: no «Crear un agente» row (agents off). */
  onCrearAgente?: () => void;
  cuenta: ReactNode;
  inicial: string;
  /** What the old sheet said under the name: Len working on the page on screen, or asking you something. */
  estado?: string | null;
  /** Who you talk to, hanging from the bar over the chat (Jesús, 28/11: a thin bar, «el agente encima del chat»). */
  figura?: ReactNode;
  /** Tapping the figure: her place. */
  onFigura?: () => void;
}) {
  const t = useTranslations("movil.inicio");
  const [quienAbierto, setQuienAbierto] = useState(false);
  const [cuentaAbierta, setCuentaAbierta] = useState(false);
  useAtras(quienAbierto, () => setQuienAbierto(false));
  useAtras(cuentaAbierta, () => setCuentaAbierta(false));
  // A tap anywhere outside closes what is open. The scrim alone can't: the header's backdrop-filter makes it the
  // containing block of its fixed children, so the scrim covered only the header (final review I3, 28/11).
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!quienAbierto && !cuentaAbierta) return;
    const fuera = (e: PointerEvent) => {
      const dentro = e.target instanceof Node && raiz.current?.querySelector(".ini-lista, .ini-menu-cuenta")?.contains(e.target);
      const boton = e.target instanceof Element && e.target.closest("[data-quien], [data-cuenta]");
      if (!dentro && !boton) { setQuienAbierto(false); setCuentaAbierta(false); }
    };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [quienAbierto, cuentaAbierta]);
  const actual = p.quien.kind === "assistant" ? p.quien.assistant.id : LEN_CHOSEN;
  const elegir = (id: string) => { setQuienAbierto(false); if (id !== actual) p.onElegir(id); };
  return (
    <div className="ini-barra" ref={raiz}>
      <button type="button" className="ini-icono" data-menu="" aria-label={t("abrirMenu")} onClick={p.onMenu}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
      </button>
      <button type="button" className="ini-quien" data-quien="" aria-haspopup="listbox" aria-expanded={quienAbierto} aria-label={t("conQuien")} onClick={() => setQuienAbierto((x) => !x)}>
        <b>{p.quien.kind === "assistant" ? p.quien.assistant.name : "Len"} <span aria-hidden="true">▾</span></b>
        {(() => {
          const linea = [p.quien.kind === "len" ? p.quien.pageTitle : "", p.estado ?? ""].filter(Boolean).join(" · ");
          return linea ? <small className={p.estado ? "ini-estado" : undefined}>{linea}</small> : null;
        })()}
      </button>
      {p.figura && (
        <button type="button" className="ini-figura" aria-label={p.quien.kind === "assistant" ? p.quien.assistant.name : "Len"} onClick={p.onFigura} disabled={!p.onFigura}>
          {p.figura}
        </button>
      )}
      <button type="button" className="ini-cuenta" data-cuenta="" aria-haspopup="menu" aria-expanded={cuentaAbierta} aria-label={t("cuenta")} onClick={() => setCuentaAbierta((x) => !x)}>
        {p.inicial}
      </button>
      {quienAbierto && (
        <>
          <div className="ini-fondo" aria-hidden="true" onPointerDown={() => setQuienAbierto(false)} />
          <div className="ini-lista" role="listbox" aria-label={t("conQuien")}>
            {p.agentes.map((a) => (
              <div key={a.id} role="option" tabIndex={0} aria-selected={a.id === actual} data-quien-opcion={a.id} onClick={() => elegir(a.id)} onKeyDown={(e) => e.key === "Enter" && elegir(a.id)}>
                <AssistantFigure look={lookOfRow(a)} size={28} />
                <span>{a.name}</span>
              </div>
            ))}
            {p.lenPagina !== null && (
              <div role="option" tabIndex={0} aria-selected={actual === LEN_CHOSEN} data-quien-opcion={LEN_CHOSEN} onClick={() => elegir(LEN_CHOSEN)} onKeyDown={(e) => e.key === "Enter" && elegir(LEN_CHOSEN)}>
                <span className="ini-len" aria-hidden="true" />
                <span>{t("lenEn", { page: p.lenPagina })}</span>
              </div>
            )}
            {p.onCrearAgente && (
              <div role="option" tabIndex={0} aria-selected={false} className="ini-crear" data-crear-agente="" onClick={() => { setQuienAbierto(false); p.onCrearAgente?.(); }} onKeyDown={(e) => { if (e.key === "Enter") { setQuienAbierto(false); p.onCrearAgente?.(); } }}>
                <span className="ini-mas" aria-hidden="true">+</span>
                <span>{t("sugCrearAgente")}</span>
              </div>
            )}
          </div>
        </>
      )}
      {cuentaAbierta && (
        <>
          <div className="ini-fondo" aria-hidden="true" onPointerDown={() => setCuentaAbierta(false)} />
          <div className="ini-menu-cuenta" role="menu" aria-label={t("cuenta")}>{p.cuenta}</div>
        </>
      )}
    </div>
  );
}
