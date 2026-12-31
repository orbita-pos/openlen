"use client";

// components/workspace-v2/panels/mode-picker.tsx — QUÉ LEN TRABAJA: Len, Len mini o Len Odyssey.
//
// Len mini (`lib/agent/len-mini.ts`) is the cheap Len: the same Len thinking at a low effort, for small changes.
// It is offered only where the deployment switches it on, so the picker has no fixed list: it draws the modes the
// server says (`modes`, always in the order Len, Len mini, Len Odyssey). With more than one, Len carries a
// «Recommended» tag: it is the one that runs when nothing is chosen.
//
// Len Odyssey (por dentro, `dynamis`: ver la cabecera de lib/agent/dynamis.ts) es un MODO aparte (`lib/agent/dynamis.ts`), como el Minimal de
// DeepSeek junto a su Standard: para encargos grandes, más lento y más caro. Se
// elige aquí, junto al mando de esfuerzo, y viaja con el turno igual que él: lo
// que se elija vale para el SIGUIENTE mensaje, nunca para el que ya corre.
//
// LAS ETIQUETAS DESCRIBEN EL TRABAJO, como las del mando de esfuerzo: nada de
// terminal, temperatura ni razonamiento. Quien no programa tiene que poder
// elegir sabiendo qué gana y qué paga.
//
// NO SE GUARDA. El mando de esfuerzo guarda la preferencia en la base; éste
// vive lo que el panel, y al volver se empieza en Len. Un modo que gasta más
// créditos no se queda puesto sin que nadie lo vea: es el perfil de DeepSeek,
// que se elige al abrir la sesión.

import { useLocale } from "next-intl";

import type { ChosenMode } from "@/lib/agent/free-len/policy";
import type { FreeLeft } from "@/lib/agent/free-len/window";
import { freeBackLabel } from "@/lib/credits-client";
import { ChevronDown } from "../icons";
import { useMandoDesplegable } from "../use-mando-desplegable";

/** The picker lists its modes in THIS order, whatever order `modes` comes in. */
const OPTIONS: readonly { readonly mode: ChosenMode; readonly label: string; readonly desc: string }[] = [
  { mode: "len", label: "composer.modeLen", desc: "composer.modeLenDesc" },
  { mode: "mini", label: "composer.modeMini", desc: "composer.modeMiniDesc" },
  { mode: "free", label: "composer.modeFree", desc: "composer.modeFreeDesc" },
  { mode: "dynamis", label: "composer.modeDynamis", desc: "composer.modeDynamisDesc" },
];

/** What the picker offered before Len mini existed: for a caller that has a picker and has not been told the modes. */
export const DEFAULT_MODES: readonly ChosenMode[] = ["len", "dynamis"];

/** What is left of the free Len: the bar and, once something is spent, when it is whole again. */
function FreeAllowance({ free, t }: { free: FreeLeft; t: (clave: string, valores?: Record<string, string>) => string }) {
  const locale = useLocale();
  if (free.needsEmail) return <span className="mt-1 text-[10px] leading-tight fg-muted">{t("composer.modeFreeEmail")}</span>;
  const when = free.left < 100 ? freeBackLabel(free.resetsAt, locale) : null;
  const left = t("composer.modeFreeLeft", { percent: String(free.left) });
  return (
    <span className="mt-1 flex w-full flex-col gap-1">
      <span role="meter" aria-label={left} aria-valuemin={0} aria-valuemax={100} aria-valuenow={free.left} className="h-1 w-full overflow-hidden rounded-full bg-hover ring-1 ring-[color:var(--border)]">
        <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${free.left}%` }} />
      </span>
      <span className="flex w-full flex-wrap justify-between gap-x-2 text-[10px] leading-tight fg-muted">
        <span>{left}</span>
        {when && <span>{t("composer.modeFreeBack", { when })}</span>}
      </span>
    </span>
  );
}

export function ModePicker({
  mode,
  modes,
  free,
  onChange,
  abierto,
  onAbrir,
  dynamisUpgradeHref,
  variant = "chip",
  t,
}: {
  mode: ChosenMode;
  /** The modes the server offers this person (`modeOffered` / `modesOffered` of `use-agent-chat.ts`). */
  modes: readonly ChosenMode[];
  /** What the person has left of the free Len, when it is one of `modes`. */
  free?: FreeLeft | null;
  onChange: (m: ChosenMode) => void;
  abierto: boolean;
  onAbrir: (v: boolean) => void;
  /** En Gratis y Pro, enlace para subir al plan Max (`/api/billing/checkout?plan=max&locale=…`).
   *  Cuando viene, «Len Odyssey» muestra insignia `Max` y abre la mejora en vez de activar el modo. */
  dynamisUpgradeHref?: string;
  /** El traductor del panel, como en `MandoEsfuerzo`: así la prueba no monta
   *  el proveedor de next-intl. */
  t: (clave: string, valores?: Record<string, string>) => string;
  /** «chip»: el del chat de hoy. «pill»: la pastilla redonda del chat nuevo,
   *  junto a la del esfuerzo, con el menú abierto hacia la izquierda
   *  (plans/new-chat/). El menú es el mismo. */
  variant?: "chip" | "pill";
}) {
  const { refContenedor, refDisparador, alPulsarTecla } = useMandoDesplegable({
    abierto,
    cerrar: () => onAbrir(false),
  });
  const pick = (m: ChosenMode) => {
    onChange(m);
    onAbrir(false);
  };
  const offered = OPTIONS.filter((o) => modes.includes(o.mode));
  // Len is the recommended one only when there is a choice to make.
  const recommendLen = offered.length > 1;

  return (
    <div className={variant === "pill" ? "" : "relative"} ref={refContenedor} onKeyDown={alPulsarTecla}>
      <button
        type="button"
        ref={refDisparador}
        aria-label={t("composer.mode")}
        title={t("composer.modeTitle")}
        aria-expanded={abierto}
        aria-haspopup="menu"
        // NO SE DESHABILITA CON EL TURNO CORRIENDO: vale para el siguiente.
        onClick={() => onAbrir(!abierto)}
        className={
          variant === "pill"
            ? `inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[13px] transition ${
                mode !== "len"
                  ? "fg font-medium hover:bg-hover"
                  : "fg-muted hover:fg hover:bg-hover"
              }`
            : `inline-flex h-7 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium transition ${
                abierto || mode !== "len"
                  ? "bg-[var(--accent-strong)] text-white shadow-coral"
                  : "fg-faint hover:fg hover:bg-hover"
              }`
        }
      >
        {t(OPTIONS.find((o) => o.mode === mode)?.label ?? "composer.modeLen")}
        <ChevronDown size={11} />
      </button>
      {abierto && (
        <div
          role="menu"
          aria-label={t("composer.mode")}
          className={`absolute bottom-full z-20 mb-1.5 ${variant === "pill" ? "nc-pop nc-choices nc-card-in right-0 w-[270px]" : "left-0 w-64 overflow-hidden rounded-md bg-card ring-1 ring-[color:var(--border)] shadow-lg fade-in"}`}
        >
          {offered.map((o) =>
            o.mode === "dynamis" && dynamisUpgradeHref ? (
              <a
                key={o.mode}
                href={dynamisUpgradeHref}
                role="menuitem"
                onClick={() => onAbrir(false)}
                className="flex w-full flex-col items-start gap-0.5 px-2.5 py-1.5 text-left transition hover:bg-hover"
              >
                <span className="flex w-full items-center justify-between gap-2 text-[11px] font-medium">
                  <span>{t(o.label)}</span>
                  <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-accent">
                    {t("composer.modeDynamisPlanBadge")}
                  </span>
                </span>
                <span className="text-[10px] leading-tight fg-faint">{t("composer.modeDynamisUpgradeDesc")}</span>
              </a>
            ) : (
              <button
                key={o.mode}
                type="button"
                role="menuitemradio"
                aria-checked={mode === o.mode}
                onClick={() => pick(o.mode)}
                className={`flex w-full flex-col items-start gap-0.5 px-2.5 py-1.5 text-left transition hover:bg-hover ${
                  mode === o.mode ? "bg-accent-soft" : ""
                }`}
              >
                <span
                  className={`flex w-full items-center justify-between gap-2 text-[11px] font-medium ${mode === o.mode ? "text-accent" : ""}`}
                >
                  <span>{t(o.label)}</span>
                  {o.mode === "len" && recommendLen && (
                    <span className="rounded-full bg-hover px-1.5 py-0.5 text-[9.5px] font-medium fg-muted">
                      {t("composer.modeLenRecommended")}
                    </span>
                  )}
                  {o.mode === "free" && (
                    <span className="rounded-full bg-hover px-1.5 py-0.5 text-[9.5px] font-medium fg-muted">
                      {t("composer.modeFreeBadge")}
                    </span>
                  )}
                </span>
                <span className="text-[10px] leading-tight fg-faint">{t(o.desc)}</span>
                {o.mode === "free" && free && <FreeAllowance free={free} t={t} />}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
