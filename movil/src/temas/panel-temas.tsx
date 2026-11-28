// THE «TEMAS» PANEL (28/11): the picker on its own, from «Tus páginas» — in her app «Tu Len» isn't offered, and the
// theme is the person's whichever app it is. The same frame as the other panels of the sheet.
import { useTranslations } from "use-intl";

import type { ClienteDeOpenLen } from "@/components/llamada/cliente";

import { useAtras } from "../atras";
import { ElegirTema } from "./elegir-tema";

export function PanelTemas({ cliente, idioma, onCerrar }: { cliente: ClienteDeOpenLen; idioma: string; onCerrar: () => void }) {
  const t = useTranslations("movil.temas");
  const tas = useTranslations("movil.asistente");
  useAtras(true, onCerrar);
  return (
    <section className="app-gestion app-resumen lm-m lm-marca" role="dialog" aria-modal="true" aria-labelledby="temas-titulo" data-panel-temas="">
      <header>
        <div>
          <h1 id="temas-titulo">{t("title")}</h1>
        </div>
        <button className="gestion-cerrar" onClick={onCerrar} aria-label={tas("cerrar")}>
          ×
        </button>
      </header>
      <div className="gestion-cuerpo">
        <ElegirTema cliente={cliente} idioma={idioma} />
      </div>
    </section>
  );
}
