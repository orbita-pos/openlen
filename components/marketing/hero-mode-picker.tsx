"use client";

// THE HOME'S MODE PICKER (Jesús, 21/12: «el len spark también estará en el input /?… sí, agrégalo también»): Len or
// Len Spark for the first message, beside the kind pill. The chat has its own (`workspace-v2/panels/mode-picker.tsx`),
// in the workspace's tokens, which don't reach the home; this one wears the kind pill's skin and says the SAME words
// (`panelsChat.composer.mode*`), so the two never disagree on what each Len is.
//
// It is drawn only when the server offers Len Spark to this person (`mini` on /api/agent/esfuerzo, read by the home):
// with Len alone there is nothing to choose. What it picks rides in the first message's ticket
// (`lib/marketing/first-message-in-transit.ts`) and the chat's picker stays on it. Odyssey isn't offered here: it is
// off in production and, where on, behind a plan — the chat handles that.

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown } from "lucide-react";
import { useMandoDesplegable } from "@/components/workspace-v2/use-mando-desplegable";
import { ladoQueCabe } from "@/components/marketing/hero-kind-picker";
import { cn } from "@/lib/cn";

export type HomeMode = "len" | "mini" | "free";

const HUECO = 8;
const HACIA = { arriba: "bottom-[calc(100%+8px)]", abajo: "top-[calc(100%+8px)]" } as const;

/** The kind pill's skin (hero-kind-picker.tsx), so the two pills read as one row. */
const PIEL = {
  pill: "hover:bg-zinc-100 dark:hover:bg-zinc-900",
  pillElegida: "text-coral-600 dark:text-coral-400",
  pillNeutra: "text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100",
  pillAbierta: "bg-zinc-100 dark:bg-zinc-900",
  menu: "border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-950",
  rotulo: "text-zinc-500 dark:text-zinc-400",
  opcion: "hover:bg-zinc-100 dark:hover:bg-zinc-900",
  titulo: "text-zinc-900 dark:text-zinc-100",
  linea: "text-zinc-500 dark:text-zinc-400",
  insignia: "bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300",
  marca: "text-coral-600 dark:text-coral-400",
} as const;

const OPCIONES: readonly { readonly id: HomeMode; readonly titulo: string; readonly linea: string }[] = [
  { id: "len", titulo: "composer.modeLen", linea: "composer.modeLenDesc" },
  { id: "mini", titulo: "composer.modeMini", linea: "composer.modeMiniDesc" },
  { id: "free", titulo: "composer.modeFree", linea: "composer.modeFreeDesc" },
];

export function HeroModePicker({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: HomeMode;
  /** The ones the server offers this person. */
  options: readonly HomeMode[];
  onChange: (m: HomeMode) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("panelsChat");
  const s = PIEL;
  const [open, setOpen] = useState(false);
  const mando = useMandoDesplegable({ abierto: open, cerrar: () => setOpen(false) });
  const refMenu = useRef<HTMLDivElement>(null);
  const [lado, setLado] = useState<keyof typeof HACIA>("arriba");
  // Opens upwards, like the kind pill, unless the window has no room there.
  useLayoutEffect(() => {
    if (!open) return;
    const menu = refMenu.current;
    const ancla = menu?.offsetParent?.getBoundingClientRect();
    if (!menu || !ancla) return;
    setLado(ladoQueCabe("arriba", menu.scrollHeight || menu.offsetHeight, ancla.top - HUECO, window.innerHeight - ancla.bottom - HUECO));
  }, [open]);

  const elegir = (id: HomeMode) => {
    setOpen(false);
    onChange(id);
    mando.refDisparador.current?.focus();
  };
  const nombre = t(OPCIONES.find((o) => o.id === value)?.titulo ?? "composer.modeLen");

  return (
    <div ref={mando.refContenedor} onKeyDown={mando.alPulsarTecla}>
      <button
        type="button"
        ref={mando.refDisparador}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t("composer.mode")} ${nombre}`}
        title={t("composer.modeTitle")}
        disabled={disabled}
        onClick={() => setOpen((x) => !x)}
        className={cn(
          "inline-flex h-[30px] items-center gap-1 whitespace-nowrap rounded-[9px] pl-2 pr-1.5 text-[12.5px] font-medium transition disabled:opacity-40",
          s.pill,
          value !== "len" ? s.pillElegida : s.pillNeutra,
          open && s.pillAbierta,
        )}
      >
        <span>{nombre}</span>
        <ChevronDown size={13} aria-hidden className={cn("opacity-60 transition-transform duration-200", open && "rotate-180")} />
      </button>
      {open && (
        <div
          ref={refMenu}
          role="menu"
          aria-label={t("composer.mode")}
          data-lado={lado}
          className={cn(
            "nc-card-in absolute right-0 z-20 w-[290px] max-w-full rounded-[14px] border p-1.5 shadow-[0_18px_40px_-12px_rgb(20_10_5/0.35)]",
            HACIA[lado],
            s.menu,
          )}
        >
          <p className={cn("px-2 pb-1 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.14em]", s.rotulo)}>
            {t("composer.mode")}
          </p>
          {OPCIONES.filter((o) => options.includes(o.id)).map((o) => {
            const elegida = value === o.id;
            return (
              <button
                key={o.id}
                type="button"
                role="menuitemradio"
                aria-checked={elegida}
                onClick={() => elegir(o.id)}
                className={cn("nc-up flex w-full items-center gap-2.5 rounded-[10px] p-2 text-left", s.opcion)}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <b className={cn("text-[13px] font-semibold", s.titulo)}>{t(o.titulo)}</b>
                    {o.id === "len" && (
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", s.insignia)}>
                        {t("composer.modeLenRecommended")}
                      </span>
                    )}
                    {o.id === "free" && (
                      <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", s.insignia)}>
                        {t("composer.modeFreeBadge")}
                      </span>
                    )}
                  </span>
                  <small className={cn("block text-[11.5px] leading-snug", s.linea)}>{t(o.linea)}</small>
                </span>
                <span className="grid w-[16px] shrink-0 place-items-center">
                  {elegida && <Check size={15} className={s.marca} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
