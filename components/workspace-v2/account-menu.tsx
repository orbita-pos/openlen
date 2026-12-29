// EL MENÚ DE CUENTA — al pie del rail, no en la barra de arriba.
//
// Bajó aquí el 2026-08-31, y con él dos controles que estaban sueltos en la
// barra superior: el idioma y el conmutador de claro/oscuro. Los tres son lo
// mismo —AJUSTES DE LA PERSONA, no del sitio que edita— y ocupaban tres huecos
// permanentes en la fila donde vive el nombre del proyecto, los créditos y el
// botón de publicar. El idioma solo medía 100px, más que el botón de Deploy.
//
// El pie del rail estaba libre desde que el plegador se fue (mismo día): un
// avatar ahí es donde lo pone medio producto de software que hace esto —VS
// Code, Linear, Slack— y donde la gente ya lo busca.
//
// EL MENÚ SE ABRE HACIA ARRIBA Y HACIA LA DERECHA. Está anclado abajo del todo
// y pegado al borde izquierdo de la pantalla: abrirlo hacia abajo lo sacaría
// de la ventana, y hacia la izquierda no hay ventana.

"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { signOut, useSession } from "next-auth/react";
import { forgetUnsent } from "@/components/workspace-v2/chat/unsent";
import { Plug, UserRound } from "lucide-react";
import { CreditRow, useCredits } from "@/components/app/credit-pill";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Link } from "@/i18n/navigation";
import { ICONO_BARRA, Moon, Sun, Volume2, VolumeX } from "./icons";
import { Tooltip } from "./ui";
import { useForcedThemeWindow } from "./theme/use-forced-theme-window";
import { VERIFICATION_BONUS_CREDITS } from "@/lib/marketing/plan-price";

interface AccountMenuProps {
  dark: boolean;
  onToggleDark: () => void;
  soundVolume?: number;
  onSoundVolume?: (v: number) => void;
  onToggleSoundMute?: () => void;
  /** Dónde está anclado el avatar, que decide hacia dónde abre el menú.
   *  `rail` (por defecto) — al pie del rail, pegado al borde izquierdo: abre
   *  hacia ARRIBA y hacia la derecha o se sale de la ventana.
   *  `barra` — arriba a la derecha, sin rail: abre hacia ABAJO y alineado a
   *  la derecha. Es la pantalla de inicio, donde no hay rail que lo aloje. */
  lugar?: "rail" | "barra";
  /** The credits as a row under the name (Jesús, 06/11: «donde se ve los créditos mételo al dropdown del icono del
   *  user»). Only in the start frame —the home and /new without a project—: inside a project the top bar already
   *  shows the pill, and a second copy would be the same number twice. */
  credits?: boolean;
}

export function AccountMenu({
  dark,
  onToggleDark,
  soundVolume = 0,
  onSoundVolume,
  onToggleSoundMute,
  lugar = "rail",
  credits = false,
}: AccountMenuProps) {
  // `topbar`, NO `wsChrome`. Los textos de este menú —el tema, el sonido, la
  // cuenta— viven en `messages/*/topbar.json` desde que el menú estaba arriba,
  // y al bajarlo al pie del rail se quedaron donde estaban. Pedirlos contra
  // `wsChrome` NO FALLA: next-intl devuelve la ruta de la clave, así que el
  // menú salía con «wsChrome.account.editorSound» de etiqueta.
  const t = useTranslations("topbar");
  // The window a workspace theme is forcing, if any: only for the toggle's hint (`use-forced-theme-window.ts`).
  const forcedWindow = useForcedThemeWindow();
  const locale = useLocale();
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const balance = useCredits(credits);
  // EL PLAN, para ofrecer «Gestionar suscripción» a quien paga. Ese enlace
  // vivía en `components/app/app-header.tsx` y `dashboard-shell.tsx`, que nadie
  // monta desde el rail unificado (`66cd8fa8`): un Pro no tenía desde la app
  // cómo cancelar, y la política de reembolso dice que sí.
  const [plan, setPlan] = useState<string | null>(null);
  const userId = session?.user?.id;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void fetch("/api/usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { plan?: string } | null) => {
        if (!cancelled && d?.plan) setPlan(d.plan);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // THE EMAIL STILL TO CONFIRM (2026-10-22): an account with a password whose sign-up link was never
  // opened can ask for another one here (app/api/auth/verify-email). Asked each time the menu opens, so
  // confirming in another tab hides it.
  const [emailPending, setEmailPending] = useState(false);
  const [resend, setResend] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  useEffect(() => {
    if (!open || !userId) return;
    let cancelled = false;
    void fetch("/api/auth/verify-email")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pending?: boolean } | null) => {
        if (!cancelled) setEmailPending(d?.pending === true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, userId]);

  const resendLink = async () => {
    setResend("sending");
    const r = await fetch("/api/auth/verify-email", { method: "POST" }).catch(() => null);
    setResend(r?.ok ? "sent" : "failed");
  };

  const userName = session?.user?.name ?? "";
  const userEmail = session?.user?.email ?? "";
  const userImage = session?.user?.image ?? null;
  const avatarLetter = (
    (userName || userEmail.split("@")[0] || "?").trim().charAt(0) || "?"
  ).toUpperCase();
  // Un «Nombre A.» de una línea: un apellido largo de Google desbordaba la
  // cabecera del menú, que aquí sólo mide 224px.
  const displayName = (() => {
    const n = userName.trim();
    if (!n) return userEmail || t("account.fallbackName");
    const parts = n.split(/\s+/);
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
  })();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const el = e.target as Node | null;
      if (ref.current && el && !ref.current.contains(el)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      className={`relative ${lugar === "rail" ? "mt-auto mb-2" : ""}`}
      ref={ref}
    >
      <Tooltip label={displayName} side={lugar === "rail" ? "right" : "bottom"}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={displayName}
          className="relative inline-flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-[#FF7E55] to-[#C72E10] text-white text-[11.5px] font-semibold ring-1 ring-white/30 hover:brightness-110 transition overflow-hidden"
        >
          {userImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={userImage}
              alt=""
              width={32}
              height={32}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            avatarLetter
          )}
        </button>
      </Tooltip>

      {open && (
        <div
          className={`absolute w-56 rounded-xl bg-elev border bd shadow-elev p-1 z-50 slide-down ${
            lugar === "rail" ? "bottom-0 left-full ml-2" : "top-full right-0 mt-1.5"
          }`}
        >
          <div className="px-2.5 py-2 border-b bd">
            <div className="text-[12.5px] font-medium fg truncate">
              {displayName}
            </div>
            <div className="text-[11px] fg-faint truncate">
              {userEmail || "—"}
            </div>
            {emailPending && (
              <div className="mt-1 flex items-center gap-1.5 text-[11px]" aria-live="polite">
                {resend === "sent" ? (
                  <span className="fg-muted truncate">{t("account.resendSent")}</span>
                ) : (
                  <>
                    <span className="fg-muted truncate">
                      {resend === "failed" ? t("account.resendFailed") : t("account.emailPending", { credits: VERIFICATION_BONUS_CREDITS })}
                    </span>
                    <button
                      type="button"
                      onClick={() => void resendLink()}
                      disabled={resend === "sending"}
                      className="ml-auto shrink-0 font-medium text-[color:var(--accent)] hover:underline disabled:opacity-60"
                    >
                      {t("account.resend")}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {credits && <CreditRow credits={balance} />}

          {/* TU PERFIL (/me → /@handle, o elegir el @ primero). */}
          <Link
            href="/me"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 w-full text-left px-2.5 py-2 border-b bd text-[12.5px] fg hover:bg-hover transition"
          >
            <UserRound size={ICONO_BARRA} className="shrink-0 fg-muted" />
            <span className="flex-1 min-w-0 truncate">{t("account.profile")}</span>
          </Link>

          {/* LAS APLICACIONES CONECTADAS (el MCP): asistentes de fuera y tokens personales. */}
          <Link
            href="/mcp/connections"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 w-full text-left px-2.5 py-2 border-b bd text-[12.5px] fg hover:bg-hover transition"
          >
            <Plug size={ICONO_BARRA} className="shrink-0 fg-muted" />
            <span className="flex-1 min-w-0 truncate">{t("account.connectedApps")}</span>
          </Link>

          {/* EL IDIOMA, sin `compact`: aquí no compite por el ancho de una
              barra, así que dice su nombre entero en vez de quedarse en un
              globo que hay que adivinar. */}
          <div className="px-1.5 py-1.5 border-b bd">
            <LocaleSwitcher className="w-full" />
          </div>

          {/* The icon and the words are the person's OWN setting — what a click changes — even while a workspace theme
              forces the other window; then the button only says why (Claude Code keeps the user's setting and the
              theme overrides only the window). */}
          <button
            type="button"
            onClick={onToggleDark}
            data-theme-forced={forcedWindow ?? undefined}
            title={forcedWindow ? t(forcedWindow === "dark" ? "theme.forcedDark" : "theme.forcedLight") : undefined}
            aria-description={forcedWindow ? t(forcedWindow === "dark" ? "theme.forcedDark" : "theme.forcedLight") : undefined}
            className="flex items-center gap-2.5 w-full text-left px-2.5 py-2 border-b bd text-[12.5px] fg hover:bg-hover transition"
          >
            {dark ? (
              <Sun size={ICONO_BARRA} className="shrink-0 fg-muted" />
            ) : (
              <Moon size={ICONO_BARRA} className="shrink-0 fg-muted" />
            )}
            <span className="flex-1 min-w-0 truncate">
              {dark ? t("theme.lightMode") : t("theme.darkMode")}
            </span>
          </button>

          {/* El sonido del editor: fila en línea, no un submenú. Un popover
              dentro de otro popover es donde se pierde el ratón. */}
          {onSoundVolume && onToggleSoundMute && (
            <div
              className="flex items-center gap-2 px-2.5 py-2 border-b bd"
              data-no-sound
            >
              <button
                type="button"
                onClick={onToggleSoundMute}
                aria-label={soundVolume === 0 ? t("sound.unmute") : t("sound.mute")}
                className="shrink-0 fg-muted hover:fg transition"
              >
                {soundVolume === 0 ? (
                  <VolumeX size={ICONO_BARRA} />
                ) : (
                  <Volume2 size={ICONO_BARRA} />
                )}
              </button>
              <span className="flex-1 min-w-0 text-[12.5px] fg truncate">
                {t("account.editorSound")}
              </span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={Math.round(soundVolume * 100)}
                onChange={(e) => onSoundVolume(Number(e.target.value) / 100)}
                aria-label={t("sound.volume")}
                className="w-16 h-1 shrink-0 cursor-pointer accent-[color:var(--accent)]"
              />
            </div>
          )}

          {/* `/api/` va en un <a> crudo: el Link de next-intl le pondría el
              idioma delante (/es/api/… → 404). El portal es de Polar. */}
          {plan && plan !== "free" && (
            <a
              href={`/api/billing/portal?locale=${locale}`}
              className="flex items-center gap-2.5 w-full text-left px-2.5 py-1.5 rounded-md text-[13px] fg hover:bg-hover transition"
            >
              {t("account.manageSubscription")}
            </a>
          )}

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              forgetUnsent();
              void signOut({ callbackUrl: `/${locale}/login` });
            }}
            className="flex items-center gap-2.5 w-full text-left px-2.5 py-1.5 rounded-md text-[13px] fg hover:bg-hover transition"
          >
            {t("account.signOut")}
          </button>
        </div>
      )}
    </div>
  );
}
