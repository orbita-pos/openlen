// THE SIDE MENU (spec local 2026-11-28-movil-como-gemini): what the bottom sheet and «Tus páginas» used to hold, in
// groups — who is on, your agents, Entregado, Tareas, Herramientas, Temas, and LAST your pages (a long list; seen on
// Jesús's phone, 28/11, it buried the rest — Gemini keeps its long list of chats last too) — so a new feature is a new
// row here, never another button in the same sheet. A drawer from the left over the chat; tapping outside or back
// closes it.
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

import { AssistantFigure } from "@/components/workspace-v2/assistant/figure";
import { lookOfRow } from "@/lib/assistants/look";
import type { AssistantListItem } from "@/lib/assistants/view";

import type { ProyectoEnLista } from "../api/proyectos";
import { useAtras } from "../atras";
import "./inicio.css";

export interface EntradaDelMenu {
  readonly clave: string;
  readonly texto: string;
  readonly onClick: () => void;
}

export function MenuLateral(p: {
  abierto: boolean;
  onCerrar: () => void;
  /** Who is on (figure + name); tapping it opens her place. */
  cabecera: ReactNode;
  proyectos: readonly ProyectoEnLista[];
  actual: string | null;
  descripcion?: (p: ProyectoEnLista) => string | undefined;
  onPagina: (id: string) => void;
  agentes: readonly AssistantListItem[];
  onAgente: (a: AssistantListItem) => void;
  onCrearAgente?: () => void;
  entradas: readonly EntradaDelMenu[];
}) {
  const t = useTranslations("movil.inicio");
  const tp = useTranslations("movil.principal");
  useAtras(p.abierto, p.onCerrar);
  const y = (f: () => void) => () => { p.onCerrar(); f(); };
  return (
    <div className={`ini-cajon-capa${p.abierto ? " is-on" : ""}`} aria-hidden={!p.abierto}>
      <div className="ini-cajon-fondo" onClick={p.onCerrar} />
      <nav className="ini-cajon" aria-label={t("abrirMenu")} inert={!p.abierto}>
        {/* What scrolls keeps clear of the status bar and Android's navigation bar (Jesús, 28/11). */}
        <div className="ini-cajon-lista">
        <div className="ini-cajon-arriba">
          <div className="ini-cajon-quien">{p.cabecera}</div>
          <button type="button" className="ini-icono" aria-label={t("cerrarMenu")} onClick={p.onCerrar}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        {(p.agentes.length > 0 || p.onCrearAgente) && (
          <section className="ini-grupo">
            <h2>{t("agentes")}</h2>
            {p.agentes.map((a) => (
              <button key={a.id} type="button" className="ini-fila" data-menu-agente={a.id} onClick={y(() => p.onAgente(a))}>
                <AssistantFigure look={lookOfRow(a)} size={28} />
                <span className="ini-fila-t"><b>{a.name}</b></span>
              </button>
            ))}
            {p.onCrearAgente && (
              <button type="button" className="ini-fila" data-menu-crear-agente="" onClick={y(p.onCrearAgente)}>
                <span className="ini-mas" aria-hidden="true">+</span>
                <span className="ini-fila-t"><b>{t("sugCrearAgente")}</b></span>
              </button>
            )}
          </section>
        )}
        <section className="ini-grupo">
          {p.entradas.map((e) => (
            <button key={e.clave} type="button" className="ini-fila ini-entrada" data-menu-entrada={e.clave} onClick={y(e.onClick)}>{e.texto}</button>
          ))}
        </section>
        {p.proyectos.length > 0 && (
          <section className="ini-grupo">
            <h2>{t("tusPaginas")}</h2>
            {p.proyectos.map((x) => {
              const d = p.descripcion?.(x);
              return (
                <button key={x.id} type="button" className="ini-fila" data-menu-pagina={x.id} aria-current={x.id === p.actual ? "true" : undefined} onClick={y(() => p.onPagina(x.id))}>
                  <span className="ini-fila-t">
                    <b>{x.title}</b>
                    {d && <small>{d}</small>}
                  </span>
                  <span className={`ini-punto${x.publishedAt ? " is-live" : ""}`} aria-label={x.publishedAt ? tp("publicada") : tp("vistaPrevia")} />
                </button>
              );
            })}
          </section>
        )}
        {/* Paso 2 (varios chats por agente): la lista de conversaciones va aquí, como en Gemini. */}
        </div>
      </nav>
    </div>
  );
}
