// THE PAGE'S OWN SCREEN (spec local 2026-11-28-movil-como-gemini): your page, whole, over the chat — its bar on top
// (← back to the chat, title and address, Publicada, the size menu) and a low fixed row at the bottom with what the
// sheet used to hold for it (ask for a change, Publicar, Antes/Ahora, Equipo, Contestar, the project's tools). No grab
// handle, no dragging: it is a screen, not a sheet.
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

import { useAtras } from "../atras";
import "./inicio.css";

export function PantallaPagina(p: {
  abierta: boolean;
  onVolver: () => void;
  /** Today's `.lm-bar` content: title/address, Publicada, the size menu. */
  barra: ReactNode;
  /** Today's `.lm-pagehost` content: the preview iframe or its states. */
  vista: ReactNode;
  /** The page isn't attended by who is on: «Que lo atienda X» / «Cambiar a Y». */
  junto?: ReactNode;
  acciones: ReactNode;
}) {
  const t = useTranslations("movil.inicio");
  useAtras(p.abierta, p.onVolver);
  return (
    <section className={`ini-pagina lm-layer lm-app${p.abierta ? " is-on" : ""}`} data-mode="page" aria-hidden={!p.abierta} inert={!p.abierta}>
      {p.vista}
      <header className="lm-bar ini-pagina-barra">
        <button type="button" className="ini-icono ini-pagina-volver" data-pagina-volver="" aria-label={t("volverAlChat")} onClick={p.onVolver}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
        </button>
        {p.barra}
      </header>
      <div className="ini-pagina-abajo">
        {p.junto}
        <div className="ini-pagina-acciones">{p.acciones}</div>
      </div>
    </section>
  );
}
