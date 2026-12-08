"use client";

// LO QUE CAMBIÓ EL TURNO, en palabras (plans/new-chat/): «Cambió la portada ·
// Ver», tres a la vista y «Ver los 6 cambios», y «Comparar antes y después».
// Nunca HTML: el cambio va en palabras (Jesús, revisión del mock). Debajo, para
// quien quiera el código, los ficheros del turno (la tarjeta de DeepSeek de
// siempre).
//
// La cuenta es `turnChanges` (la misma del chat de hoy). «Ver» resalta la
// sección en el lienzo y sólo sale cuando hay a dónde ir: una sección quitada ya
// no está, y un turno de otra página movería el lienzo a otro documento.

import { useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeftRight, Minus, Pencil, Plus } from "lucide-react";

import { agruparCambios, MAX_SECCIONES } from "@/lib/workspace-v2/diff-de-turno";
import { resaltarController } from "@/lib/workspace-v2/resaltar-controller";
import { FicherosDelTurnoEnVivo } from "../ficheros-del-turno";
import { CompareDialog } from "./compare-dialog";
import { turnChanges } from "./turn-changes";
import type { DesignTurn } from "./use-agent-chat";

/** Cuántos cambios se ven antes de «Ver los N cambios». */
const SHOWN = 3;

export function ChangesCard({
  turn,
  projectId,
  samePage,
  esApp = false,
}: {
  turn: DesignTurn;
  projectId: string;
  /** El turno fue de la página que se está mirando. */
  samePage: boolean;
  /** En una app no se compara: su HTML es el cascarón, y en marcos sin scripts
   *  (`CompareDialog`) el antes y el después son dos marcos en blanco. */
  esApp?: boolean;
}) {
  const t = useTranslations("panelsChat");
  const [all, setAll] = useState(false);
  const [comparing, setComparing] = useState(false);
  // «Ver» a secas no dice QUÉ resalta: cada botón se describe con su fila.
  const rowId = useId();
  const changes = useMemo(
    () => agruparCambios(turnChanges(turn, (place) => t(`diff.${place}`))).slice(0, MAX_SECCIONES * 2),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [turn.actions, turn.preEditHtml, turn.postEditHtml, turn.page, turn.paginasTocadas, t],
  );
  const canCompare = !esApp && samePage && Boolean(turn.preEditHtml) && Boolean(turn.postEditHtml);
  if (changes.length === 0 && !canCompare) {
    return <FicherosDelTurnoEnVivo projectId={projectId} turnId={turn.id} />;
  }
  const shown = all ? changes : changes.slice(0, SHOWN);
  const hidden = changes.length - SHOWN;

  return (
    <div className={`nc-list ${turn.status === "reverted" ? "opacity-55" : ""}`}>
      {shown.map((c, i) => (
        <div
          key={`${c.tipo}-${c.indice}-${i}`}
          className="nc-item nc-up"
        >
          <span
            aria-hidden
            className="nc-tile"
          >
            {c.tipo === "anadida" ? <Plus size={17} /> : c.tipo === "quitada" ? <Minus size={17} /> : <Pencil size={16} />}
          </span>
          <span id={`${rowId}-${i}`} className="nc-item-body break-words fg">
            {c.etiqueta ? t(`diff.${c.tipo}`, { que: c.etiqueta }) : t(`diff.${c.tipo}SinNombre`)}
          </span>
          {c.veces > 1 && <span className="shrink-0 tabular-nums text-[11.5px] fg-faint">×{c.veces}</span>}
          {c.indice >= 0 && samePage && turn.status !== "reverted" && (
            <button
              type="button"
              aria-describedby={`${rowId}-${i}`}
              onClick={() => resaltarController.resaltar(c.ruta ?? c.indice)}
              className="nc-btn nc-btn-sm shrink-0"
            >
              {t("diff.ver")}
            </button>
          )}
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setAll((x) => !x)}
          aria-expanded={all}
          className="py-1.5 text-[13px] fg-muted hover:fg"
        >
          {all ? t("newChat.changes.showLess") : t("newChat.changes.showAll", { count: changes.length })}
        </button>
      )}
      {canCompare && turn.status !== "reverted" && (
        <div className="mt-2 flex gap-1.5">
          <button
            type="button"
            onClick={() => setComparing(true)}
            className="nc-btn nc-btn-sm"
          >
            <ArrowLeftRight size={13} />
            {t("newChat.changes.compare")}
          </button>
        </div>
      )}
      <FicherosDelTurnoEnVivo projectId={projectId} turnId={turn.id} />
      {comparing && turn.preEditHtml && turn.postEditHtml && (
        <CompareDialog
          open={comparing}
          onClose={() => setComparing(false)}
          before={turn.preEditHtml}
          after={turn.postEditHtml}
        />
      )}
    </div>
  );
}
