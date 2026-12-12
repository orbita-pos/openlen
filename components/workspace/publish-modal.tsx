"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DestructiveChange } from "@/lib/backend/data-changes-types";
import { postPublishAfterSecurity } from "@/lib/workspace-v2/publish-request";
import { DataChangesNotice, DestructiveConfirm, useDataChangesPreview } from "@/components/workspace-v2/data-changes-notice";
import { MissingSecrets } from "@/components/workspace-v2/missing-secrets";
import { AbBringPending } from "@/components/workspace-v2/ab/bring-pending";
import { AbDecisionInProgress } from "@/components/workspace-v2/ab/decision-in-progress";
import { AbExperimentRunning } from "@/components/workspace-v2/ab/experiment-running";
import { LenWatchFixPending } from "@/components/workspace-v2/len-watch/fix-pending";
import { SecurityPanel, fixRequestText } from "@/components/workspace-v2/security-findings";
import { useSecurityReview } from "@/components/workspace-v2/use-security-review";
import { useDesktopInstalledForPublish } from "@/components/workspace-v2/desktop-apps/use-desktop-app";
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Sparkles,
  Trash2,
  Triangle,
  X,
} from "lucide-react";
import { GithubIcon } from "@/components/ui/brand-icons";
import type { BuildOfProject } from "@/lib/projects/types";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/cn";
import { SpeedCard } from "@/components/workspace/speed-card";
import { PUBLISH_LOCALES } from "@/lib/publish/publish-locales";
import { PUBLISHED_BASE_HOST } from "@/lib/publish/base-host";
import { MAX_SUBDOMAINS_PER_PLAN, upgradeRaisesSubdomainLimit } from "@/lib/subdomain/limits";

// ─────────────────────────────────────────────────────────────────────────────
// Publish-to-openlen.com modal.
//
// State machine:
//   idle      — input empty or unchanged from current claim
//   checking  — POST /api/subdomains/check in flight (debounced 300ms)
//   available — name passes regex, reserved, taken, and limit checks
//   invalid   — fails regex/length/xn--/numeric
//   reserved  — hits the reserved list
//   taken     — another user claims it
//   limit     — caller's plan cap is already used
//   publishing — POST /api/projects/[id]/publish in flight
//   unpublishing — DELETE /api/projects/[id]/publish in flight
//   error     — non-validation failure (network, 500)
// ─────────────────────────────────────────────────────────────────────────────

export interface PublishModalProject {
  id: string;
  title?: string;
  subdomain: string | null;
  publishedAt: Date | null;
  hasUnpublishedChanges: boolean;
  /** Speak Every Language: stored target locales (data.settings.languages). */
  languages?: string[];
  /** Es una app: sin traducción automática (invariante 6) — ni se ofrecen
   *  idiomas ni se mandan; su texto vive en el código. */
  esApp?: boolean;
  /** Carril 3 (`data.build`, spec local 2026-12-11): when `outDir === ""`, shows GitHub / Download ZIP shortcuts. */
  build?: BuildOfProject | null;
  /** Members module: pages flagged members-only while the module is OFF —
   *  they'd publish wide open. >0 renders the amber warning. */
  gatedFlagsWithModuleOff?: number;
  /** Members module ON: count of pages that will publish gated. */
  gatedPagesCount?: number;
  // ⚰️ AQUÍ VIVÍAN DOS AVISOS, y los dos llevaban tiempo SIN PRODUCTOR:
  // `bandsWithModuleOff` (una banda cuyo módulo estaba apagado, que publicar
  // recortaba en silencio) y `platformsBandWithoutLinks`. Se declaraban, se
  // leían, y ningún llamador los pasaba — así que el aviso no podía pintarse.
  //
  // Su productor se fue con los módulos: ya no hay nada que encender. Lo que
  // queda de esas secciones lo CONSERVA `strip-disabled-bands` cuando el
  // modelo las diseñó, que es lo contrario de recortarlas — el aviso avisaba
  // de un peligro que ya no existe.
}

export interface PublishModalProps {
  open: boolean;
  onClose: () => void;
  project: PublishModalProject;
  onSuccess: (subdomain: string | null) => void;
  /**
   * Se espera ANTES de publicar.
   *
   * Publicar no manda el documento: publica lo que hay en la base de datos. Con
   * el «Aplicar» explícito del taller, los cambios del usuario pueden estar aún
   * en su pantalla y no ahí — y entonces su web saldría como estaba mientras él
   * ve sus cambios en el lienzo. Se aplican primero, y se ESPERA: abrir el modal
   * y confiar en que dé tiempo es una carrera que se pierde en una red lenta.
   */
  onAntesDePublicar?: () => Promise<void>;
  /** Optional escape hatch — when present, the modal shows an "Or use my
   *  own domain" link that closes this modal and opens the Custom Domain
   *  flow. Keeps the *.openlen.com path discoverable without making it
   *  feel mandatory for users who already have their own domain. */
  onOpenCustomDomain?: () => void;
  /** «Arreglar con Len» (revisión de seguridad, spec local 2026-10-15): el texto
   *  que se le manda a Len. Sin ella, el botón no sale. */
  onFixWithLen?: (text: string) => void;
  /** Carril 3 solo-código (`outDir === ""`): abre la conexión / deploy a Vercel o GitHub. */
  onDeployVercel?: () => void;
  onConnectGitHub?: () => void;
  onDeployGitHub?: () => void;
}

type CheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "available" }
  | { kind: "invalid" }
  | { kind: "reserved" }
  | { kind: "taken" }
  | { kind: "limit"; limit?: number };

const BASE_HOST = PUBLISHED_BASE_HOST;

// Match server validators byte-for-byte so the client doesn't fire a
// pointless check round-trip for clearly-bad input. The server still
// re-validates — this is purely a UX optimization.
const SUBDOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** What publishing did in Stripe's live mode (lib/projects.ts, `PublishResult.stripe`). */
interface StripePublishSummary {
  readonly created: Readonly<Record<"products" | "prices" | "paymentLinks" | "shippingRates" | "portalConfigurations" | "webhookEndpoints", number>>;
  readonly swaps: number;
  readonly chargesEnabled: boolean | null;
}

const STRIPE_KINDS = ["products", "prices", "paymentLinks", "shippingRates", "portalConfigurations", "webhookEndpoints"] as const;

function stripeCreatedKinds(s: StripePublishSummary): [string, number][] {
  return STRIPE_KINDS.filter((k) => (s.created[k] ?? 0) > 0).map((k) => [k, s.created[k]]);
}

/** Worth keeping the modal open: something was copied, or the account can't charge yet. */
function stripeWorthSaying(s: StripePublishSummary): boolean {
  return stripeCreatedKinds(s).length > 0 || s.chargesEnabled === false;
}

export function PublishModal({
  open,
  onClose,
  project,
  onSuccess,
  onOpenCustomDomain,
  onAntesDePublicar,
  onFixWithLen,
  onDeployVercel,
  onConnectGitHub,
  onDeployGitHub,
}: PublishModalProps) {
  const t = useTranslations("modalsDomain");
  const tSecretos = useTranslations("panelsChat");
  const isCodeOnly = Boolean(project.build && project.build.outDir === "");
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [value, setValue] = useState(project.subdomain ?? "");
  const [langs, setLangs] = useState<string[]>(project.languages ?? []);
  const [check, setCheck] = useState<CheckState>({ kind: "idle" });
  const [submitting, setSubmitting] = useState<
    "publishing" | "unpublishing" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  // Idiomas PEDIDOS que no salieron. No es un error —la página se publicó—
  // pero tampoco un éxito callado: el modal se queda ABIERTO para que se lea,
  // porque el usuario acaba de encender esas banderas a mano.
  const [langsFallidos, setLangsFallidos] = useState<string[]>([]);
  // STRIPE (spec local 2026-10-21-stripe-integration, §6.4): what went to live mode, said after publishing.
  const [stripeDone, setStripeDone] = useState<StripePublishSummary | null>(null);
  const [confirmUnpublish, setConfirmUnpublish] = useState(false);
  // Los datos (spec local 2026-10-09): la casilla de copiar los datos de prueba
  // en la primera publicación, y lo destructivo que pide confirmar (428).
  const [copyDraftData, setCopyDraftData] = useState(false);
  const [destructive, setDestructive] = useState<{ list: DestructiveChange[]; fingerprint: string } | null>(null);
  // Las Edge Functions (spec local 2026-10-11): los secretos que faltan en
  // producción (428), y si ya se eligió «Publicar igual» (vale también para la
  // petición que confirma lo destructivo).
  const [missingSecrets, setMissingSecrets] = useState<string[] | null>(null);
  const saltarSecretos = useRef(false);
  // Len Watch (spec local 2026-10-30-len-watch, §5.5): the fix it published that the draft doesn't have yet (428),
  // and «Publicar igual» once chosen.
  const [lenWatchFix, setLenWatchFix] = useState<{ incidentId: string } | null>(null);
  const aceptarArreglo = useRef<string | null>(null);
  // A live A/B experiment the publish would end (428): the owner confirms with «Detener y publicar» (`stopActiveAb`).
  const [abRunning, setAbRunning] = useState<{ name: string } | null>(null);
  // A promoted A/B winner that isn't in the draft yet: the publish waits for it (review item 26).
  const [abBring, setAbBring] = useState<{ experimentId: string; name: string } | null>(null);
  // «Stop and publish» met a decision being applied on the test: it says so and touches nothing.
  const [abDeciding, setAbDeciding] = useState(false);
  const detenerPrueba = useRef(false);
  const dataPreview = useDataChangesPreview(project.id, open && !isCodeOnly);
  // La revisión de seguridad (spec local 2026-10-15): arranca al abrir y se
  // sigue mientras corre; un 428 de la ruta la sustituye. «Publicar igual»
  // vale para las peticiones siguientes (también la de los secretos o los datos).
  const locale = useLocale();
  const tSecurity = useTranslations("modalsDomain.security");
  const [security, setSecurity] = useSecurityReview(project.id, open && !isCodeOnly, locale);
  const aceptarSeguridad = useRef<string | null>(null);
  // La app en el escritorio (spec local 2026-11-26-apps-en-el-escritorio, §5): hay UNA producción, la del sitio y la de
  // la app instalada. Si alguien la tiene instalada, publicar lo dice — también a un editor: su publicación migra la base
  // de producción que usa la versión congelada del dueño, así que la pregunta es la de quien publica (`?for=publish`, un
  // booleano para cualquiera con acceso de edición), no la lectura del dueño. Sólo una app se instala.
  const escritorioInstalado = useDesktopInstalledForPublish(project.id, open && !isCodeOnly && project.esApp === true);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Reset when the modal re-opens for a different project (or after success).
  useEffect(() => {
    if (!open) return;
    setValue(project.subdomain ?? "");
    setLangs(project.languages ?? []);
    setLangsFallidos([]);
    setCheck({ kind: "idle" });
    setError(null);
    setSubmitting(null);
    setConfirmUnpublish(false);
    setCopyDraftData(false);
    setDestructive(null);
    setMissingSecrets(null);
    saltarSecretos.current = false;
    aceptarSeguridad.current = null;
    setLenWatchFix(null);
    aceptarArreglo.current = null;
    setAbRunning(null);
    detenerPrueba.current = false;
    setDownloadingZip(false);
    setZipError(null);
    // Focus input after the modal mount animation settles.
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open, project.id, project.subdomain]);

  // Esc closes (when not submitting).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, submitting, onClose]);

  const normalized = useMemo(() => value.trim().toLowerCase(), [value]);
  const isCurrent =
    project.subdomain !== null && normalized === project.subdomain;

  // Debounced availability check. Skips when the value matches the current
  // claim (re-publish doesn't need a check) and short-circuits clearly-bad
  // input to the local validators.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    abortRef.current?.abort();

    if (isCodeOnly || !normalized) {
      setCheck({ kind: "idle" });
      return;
    }
    if (isCurrent) {
      setCheck({ kind: "available" });
      return;
    }
    if (normalized.length > 63 || !SUBDOMAIN_REGEX.test(normalized)) {
      setCheck({ kind: "invalid" });
      return;
    }
    if (normalized.startsWith("xn--") || /^[0-9]+$/.test(normalized)) {
      setCheck({ kind: "invalid" });
      return;
    }
    setCheck({ kind: "checking" });
    debounceRef.current = setTimeout(() => {
      const controller = new AbortController();
      abortRef.current = controller;
      void fetch("/api/subdomains/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subdomain: normalized }),
        signal: controller.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw new Error(`check HTTP ${r.status}`);
          const data = (await r.json()) as
            | { available: true }
            | {
                available: false;
                reason: "invalid" | "reserved" | "taken" | "limit_reached";
                limit?: number;
              };
          if (data.available) {
            setCheck({ kind: "available" });
            return;
          }
          if (data.reason === "limit_reached") setCheck({ kind: "limit", limit: data.limit });
          else if (data.reason === "taken") setCheck({ kind: "taken" });
          else if (data.reason === "reserved") setCheck({ kind: "reserved" });
          else setCheck({ kind: "invalid" });
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          // eslint-disable-next-line no-console
          console.error("[publish-modal] availability check failed:", err);
          setCheck({ kind: "idle" });
        });
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, [normalized, isCurrent]);

  const doPublish = useCallback(async (o: { confirmFingerprint?: string; skipMissingSecrets?: boolean; acceptSecurityFingerprint?: string; acceptLenWatchFix?: string; stopActiveAb?: boolean } = {}) => {
    if (submitting) return;
    // Allow the existing subdomain through even when the availability check
    // hasn't settled yet — same precedence as `canPublish` below.
    if (check.kind !== "available" && !isCurrent) return;
    if (o.skipMissingSecrets) saltarSecretos.current = true;
    if (o.acceptSecurityFingerprint) aceptarSeguridad.current = o.acceptSecurityFingerprint;
    if (o.acceptLenWatchFix) aceptarArreglo.current = o.acceptLenWatchFix;
    if (o.stopActiveAb) detenerPrueba.current = true;
    setSubmitting("publishing");
    setError(null);
    try {
      // Lo que el usuario tenga sin aplicar, aplicado — y esperado. Es lo que
      // hace que «Publicar» publique lo que se ve.
      await onAntesDePublicar?.();
      const outcome = await postPublishAfterSecurity(
        project.id,
        {
          subdomain: normalized,
          // En una app no hay traducción automática (invariante 6): no se mandan idiomas.
          ...(project.esApp ? {} : { languages: langs }),
          copyDraftData,
          ...(o.confirmFingerprint ? { confirmFingerprint: o.confirmFingerprint } : {}),
          ...(saltarSecretos.current ? { skipMissingSecrets: true } : {}),
          locale,
          ...(aceptarSeguridad.current ? { acceptSecurityFingerprint: aceptarSeguridad.current } : {}),
          ...(aceptarArreglo.current ? { acceptLenWatchFix: aceptarArreglo.current } : {}),
          ...(detenerPrueba.current ? { stopActiveAb: true } : {}),
        },
        setSecurity,
      );
      // A running A/B test the publish would stop (review items 13, 14): the owner decides.
      if (outcome.kind === "ab_experiment_running") {
        detenerPrueba.current = false;
        setAbRunning({ name: outcome.name });
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "ab_decision_in_progress") {
        detenerPrueba.current = false;
        setAbDeciding(true);
        setSubmitting(null);
        return;
      }
      // A promoted A/B winner that isn't in the draft yet: publishing would undo it (review item 26).
      if (outcome.kind === "ab_bring_pending") {
        setAbBring({ experimentId: outcome.experimentId, name: outcome.name });
        setSubmitting(null);
        return;
      }
      // Len Watch (spec local 2026-10-30-len-watch, §5.5): the fix it published isn't in the draft yet.
      if (outcome.kind === "len_watch_fix_pending") {
        setLenWatchFix({ incidentId: outcome.incidentId });
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "security_findings") {
        setSecurity(outcome.view);
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "security_review_pending") {
        setError(tSecurity("slow"));
        setSubmitting(null);
        return;
      }
      // Aceptado: lo que frenaba pasa a «Aceptados antes».
      if (aceptarSeguridad.current) {
        const accepted = aceptarSeguridad.current;
        setSecurity((v) => (v && v.fingerprint === accepted ? { ...v, blocking: [], accepted: [...v.accepted, ...v.blocking] } : v));
      }
      // Lo destructivo (428): la confirmación roja sustituye al botón.
      if (outcome.kind === "needs_confirmation") {
        setDestructive({ list: outcome.destructive, fingerprint: outcome.fingerprint });
        setSubmitting(null);
        return;
      }
      // Las Edge Functions (spec local 2026-10-11): secretos que faltan en
      // producción, funciones que no compilan, o que no se pudieron poner en marcha.
      if (outcome.kind === "secrets_required") {
        setMissingSecrets(outcome.missing);
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "functions_do_not_compile") {
        setError(tSecretos("functionSecrets.functionsDoNotCompile", { errors: outcome.errors.join("\n") }));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "functions_failed") {
        setError(tSecretos("functionSecrets.functionsFailed"));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "migration_failed") {
        setError(t("dataChanges.migrationFailed", { migration: outcome.migration, message: outcome.message }));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "stripe_account_mismatch") {
        setError(t("publish.stripe.accountMismatch"));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "stripe_sync_failed") {
        setError(t("publish.stripe.syncFailed", { message: outcome.message }));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "diverged") {
        setError(t("dataChanges.diverged", { versions: outcome.versions.join(", ") }));
        setSubmitting(null);
        return;
      }
      if (outcome.kind === "error") {
        const reason = outcome.error;
        if (reason === "taken") setCheck({ kind: "taken" });
        else if (reason === "reserved") setCheck({ kind: "reserved" });
        else if (reason === "invalid") setCheck({ kind: "invalid" });
        else if (reason === "limit_reached") setCheck({ kind: "limit" });
        else setError(t("publish.errors.publishGeneric", { reason }));
        setSubmitting(null);
        return;
      }
      setDestructive(null);
      setMissingSecrets(null);
      // LO QUE SE PIDIÓ CONTRA LO QUE SALIÓ. El endpoint devuelve el
      // PublishResult entero y esto lo tiraba sin leerlo: llamaba a onSuccess
      // y cerraba. Medido el 2026-08-28, la traducción llevaba desde su
      // estreno sin producir un solo idioma y nadie se enteró — la raíz
      // publica igual y el único rastro era un console.warn.
      const datos = outcome.data as {
        localesFallidos?: string[];
        stripe?: StripePublishSummary;
      };
      const fallidos = datos.localesFallidos ?? [];
      const stripeSummary = datos.stripe && stripeWorthSaying(datos.stripe) ? datos.stripe : null;
      onSuccess(normalized);
      if (fallidos.length > 0 || stripeSummary) {
        // La página SÍ se publicó, así que onSuccess va igual; lo que no va es
        // el cierre, o el aviso se iría con el modal.
        setLangsFallidos(fallidos);
        setStripeDone(stripeSummary);
        setSubmitting(null);
        return;
      }
      onClose();
    } catch (err) {
      setError(
        t("publish.errors.publishGeneric", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
      setSubmitting(null);
    }
  }, [
    submitting,
    check,
    isCurrent,
    project.id,
    project.esApp,
    normalized,
    langs,
    copyDraftData,
    onSuccess,
    onClose,
    onAntesDePublicar,
    t,
    tSecretos,
    locale,
    tSecurity,
    setSecurity,
  ]);

  const doUnpublish = useCallback(async () => {
    if (submitting) return;
    if (!project.subdomain) return;
    setSubmitting("unpublishing");
    setError(null);
    try {
      const res = await fetch(`/api/projects/${project.id}/publish`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}) as { error?: string });
        setError(
          t("publish.errors.unpublishGeneric", {
            reason: data?.error ?? `HTTP ${res.status}`,
          }),
        );
        setSubmitting(null);
        return;
      }
      onSuccess(null);
      onClose();
    } catch (err) {
      setError(
        t("publish.errors.unpublishGeneric", {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
      setSubmitting(null);
    }
  }, [submitting, project.id, project.subdomain, onSuccess, onClose, t]);

  const handleDownloadZip = useCallback(async () => {
    if (downloadingZip) return;
    setDownloadingZip(true);
    setZipError(null);
    try {
      const res = await fetch("/api/export/zip", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          html: "",
          ...(project.title ? { title: project.title } : {}),
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setZipError(data?.error ?? `HTTP ${res.status}`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const slug = (project.title || "project")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "project";
      link.href = url;
      link.download = `${slug}.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setZipError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloadingZip(false);
    }
  }, [downloadingZip, project.id, project.title]);

  if (!open) return null;

  if (isCodeOnly) {
    const openGitHub = onConnectGitHub ?? onDeployGitHub;
    const stackLabel = project.build?.stack?.trim();
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        onClick={(e) => {
          if (e.target === e.currentTarget && !downloadingZip) onClose();
        }}
      >
        <div
          data-testid="publish-code-only-modal"
          className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0a0a0a] ring-1 ring-zinc-200 dark:ring-zinc-800 shadow-2xl overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100 dark:border-zinc-900">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300">
                <Code2 size={14} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold tracking-tight truncate">
                    {t("publish.codeOnly.title")}
                  </span>
                  {stackLabel && (
                    <span className="inline-flex items-center rounded bg-zinc-100 dark:bg-zinc-900 px-1.5 py-0.5 text-[10.5px] font-mono uppercase text-zinc-600 dark:text-zinc-400">
                      {stackLabel}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-500 truncate">
                  {t("publish.codeOnly.subtitle", { host: BASE_HOST })}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={downloadingZip}
              aria-label={t("publish.close")}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-100 transition"
            >
              <X size={14} />
            </button>
          </div>
          <div className="px-5 py-4 space-y-3">
            <p className="text-[12.5px] leading-relaxed text-zinc-600 dark:text-zinc-400">
              {t("publish.codeOnly.body", { host: BASE_HOST })}
            </p>
            <div className="grid gap-2">
              {onDeployVercel && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDeployVercel();
                  }}
                  className="flex items-center gap-3 w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition"
                >
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black text-white dark:bg-white dark:text-black">
                    <Triangle size={13} className="fill-current" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                      {t("publish.codeOnly.vercelTitle")}
                    </span>
                    <span className="block text-[11.5px] text-zinc-500">
                      {t("publish.codeOnly.vercelSubtitle")}
                    </span>
                  </span>
                  <ExternalLink size={13} className="shrink-0 text-zinc-400" />
                </button>
              )}
              {openGitHub && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    openGitHub();
                  }}
                  className="flex items-center gap-3 w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition"
                >
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
                    <GithubIcon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                      {t("publish.codeOnly.githubTitle")}
                    </span>
                    <span className="block text-[11.5px] text-zinc-500">
                      {t("publish.codeOnly.githubSubtitle")}
                    </span>
                  </span>
                  <ExternalLink size={13} className="shrink-0 text-zinc-400" />
                </button>
              )}
              <button
                type="button"
                disabled={downloadingZip}
                onClick={() => void handleDownloadZip()}
                className="flex items-center gap-3 w-full text-left rounded-xl border border-zinc-200 dark:border-zinc-800 px-3.5 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition disabled:opacity-60"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-coral-50 dark:bg-coral-500/15 text-coral-600 dark:text-coral-400">
                  {downloadingZip ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                    {downloadingZip ? t("publish.codeOnly.downloading") : t("publish.codeOnly.downloadTitle")}
                  </span>
                  <span className="block text-[11.5px] text-zinc-500">
                    {t("publish.codeOnly.downloadSubtitle")}
                  </span>
                </span>
              </button>
            </div>
            {zipError && (
              <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-700 dark:text-red-300">
                <AlertCircle size={13} className="shrink-0" />
                <span>{zipError}</span>
              </div>
            )}
          </div>
          <div className="flex justify-end px-5 py-3 border-t border-zinc-100 dark:border-zinc-900">
            <button
              type="button"
              onClick={onClose}
              disabled={downloadingZip}
              className="inline-flex h-8 items-center rounded-lg border border-zinc-200 dark:border-zinc-800 px-3.5 text-[12px] font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition"
            >
              {t("publish.close")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const previewSub = normalized || t("publish.previewName");
  const fullUrl = `https://${previewSub}.${BASE_HOST}`;
  const isPublished = project.subdomain !== null;
  // canPublish stays true while the modal renders the project's current
  // subdomain — the availability effect briefly leaves check.kind === "idle"
  // on first paint (and on any reset) before the [normalized, isCurrent]
  // dependency settles, which would otherwise force the user to edit the
  // input just to wake up the Re-publish button. The server re-validates.
  const canPublish = !submitting && (check.kind === "available" || isCurrent);
  // Mientras se pide confirmar lo destructivo, publicar va por «Publicar igual»:
  // el botón de siempre está apagado y se VE apagado.
  // Lo grave de la revisión de seguridad frena el botón: se decide en su panel.
  const publishEnabled = canPublish && destructive === null && !(security && security.blocking.length > 0);
  const wouldChangeName =
    isPublished && !isCurrent && check.kind === "available";

  // Action button label — three modes per spec. We always show "Re-publish"
  // when the user is on their current subdomain (even if hasUnpublishedChanges
  // is false), because other publish-time inputs (logo, form config, analytics
  // toggle) can change without touching the HTML and the user still needs a
  // way to push them live. Publish is content-addressed on disk so a no-op
  // re-publish is essentially free.
  let primaryLabel: string;
  if (submitting === "publishing") primaryLabel = t("publish.primary.publishing");
  else if (wouldChangeName) primaryLabel = t("publish.primary.moveSubdomain");
  else if (isPublished && isCurrent) primaryLabel = t("publish.primary.republish");
  else primaryLabel = t("publish.primary.publish");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      {/* Se desplaza dentro de la pantalla: con hallazgos de seguridad largos el
          diálogo pasaba de la altura de la ventana y sus botones quedaban fuera. */}
      <div className="w-full max-w-lg max-h-full rounded-2xl bg-white dark:bg-[#0a0a0a] ring-1 ring-zinc-200 dark:ring-zinc-800 shadow-2xl overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-100 dark:border-zinc-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-coral-50 dark:bg-coral-500/10 text-coral-600 dark:text-coral-400">
              <Globe size={14} />
            </span>
            <div className="min-w-0">
              <div className="text-[14px] font-semibold tracking-tight truncate">
                {isPublished
                  ? t("publish.header.titleManage")
                  : t("publish.header.titlePublish", { host: BASE_HOST })}
              </div>
              <div className="text-[11px] text-zinc-500 truncate">
                {isPublished
                  ? t("publish.header.subtitleManage")
                  : t("publish.header.subtitlePublish")}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting !== null}
            aria-label={t("publish.close")}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <X size={14} />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div>
            <label
              htmlFor="publish-subdomain"
              className="block text-[11px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500 font-semibold mb-1.5"
            >
              {t("publish.subdomainLabel")}
            </label>
            <div
              className={cn(
                "flex items-stretch rounded-lg bg-zinc-50 dark:bg-zinc-900 ring-1 transition focus-within:ring-2",
                check.kind === "available"
                  ? "ring-emerald-300 dark:ring-emerald-500/40 focus-within:ring-emerald-500/40"
                  : check.kind === "invalid" ||
                      check.kind === "reserved" ||
                      check.kind === "taken" ||
                      check.kind === "limit"
                    ? "ring-red-300 dark:ring-red-500/40 focus-within:ring-red-500/40"
                    : "ring-zinc-200 dark:ring-zinc-800 focus-within:ring-coral-500/40",
              )}
            >
              <input
                ref={inputRef}
                id="publish-subdomain"
                value={value}
                onChange={(e) =>
                  setValue(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                }
                onKeyDown={(e) => {
                  if (e.key === "Enter" && publishEnabled) {
                    e.preventDefault();
                    void doPublish();
                  }
                }}
                placeholder={t("publish.subdomainPlaceholder")}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                disabled={submitting !== null}
                className="flex-1 min-w-0 bg-transparent px-3 py-2.5 text-[13.5px] font-medium text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none disabled:opacity-50"
              />
              <span className="inline-flex shrink-0 items-center px-3 text-[13px] text-zinc-500 dark:text-zinc-400 border-l border-zinc-200 dark:border-zinc-800 select-none">
                .{BASE_HOST}
              </span>
            </div>
            <div className="mt-2 min-h-[18px]">
              <Status check={check} isCurrent={isCurrent} url={fullUrl} esApp={project.esApp === true} />
            </div>
          </div>

          <div className="rounded-lg bg-zinc-50/60 dark:bg-zinc-900/50 ring-1 ring-zinc-200 dark:ring-zinc-800 px-3.5 py-3">
            <div className="text-[10.5px] uppercase tracking-wider text-zinc-400 font-semibold mb-1">
              {t("publish.preview")}
            </div>
            <div className="text-[13px] font-mono text-zinc-700 dark:text-zinc-300 break-all">
              {fullUrl}
            </div>
          </div>

          {!project.esApp && <div>
            <div className="text-[11px] uppercase tracking-wider text-zinc-400 dark:text-zinc-500 font-semibold mb-1.5">
              {t("publish.languages.title")}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PUBLISH_LOCALES.map((l) => {
                const on = langs.includes(l.code);
                return (
                  <button
                    key={l.code}
                    type="button"
                    aria-pressed={on}
                    disabled={submitting !== null}
                    onClick={() =>
                      setLangs((prev) =>
                        on ? prev.filter((c) => c !== l.code) : [...prev, l.code],
                      )
                    }
                    className={cn(
                      "h-7 px-2.5 rounded-full text-[11.5px] font-medium ring-1 transition disabled:opacity-50",
                      on
                        ? "bg-coral-500 text-white ring-coral-500"
                        : "bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 ring-zinc-200 dark:ring-zinc-800 hover:ring-coral-300 dark:hover:ring-coral-500/40",
                    )}
                  >
                    {l.name}
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 text-[10.5px] text-zinc-400">
              {t("publish.languages.hint")}
            </div>
          </div>}

          {(project.gatedFlagsWithModuleOff ?? 0) > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 ring-1 ring-amber-200 dark:ring-amber-500/30 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span>
                {t("publish.membersOffWarning", {
                  count: project.gatedFlagsWithModuleOff ?? 0,
                })}
              </span>
            </div>
          )}
          {(project.gatedPagesCount ?? 0) > 0 && (
            <div className="text-[11px] text-zinc-500 leading-relaxed">
              {t("publish.membersGatedSummary", {
                count: project.gatedPagesCount ?? 0,
              })}
            </div>
          )}

          {isPublished && <SpeedCard projectId={project.id} active={open} esApp={project.esApp === true} />}

          {langsFallidos.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 ring-1 ring-amber-200 dark:ring-amber-500/30 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-200">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span>
                {t("publish.languages.failed", {
                  langs: langsFallidos
                    .map((c) => PUBLISH_LOCALES.find((l) => l.code === c)?.name ?? c)
                    .join(", "),
                })}
              </span>
            </div>
          )}

          {stripeDone && (
            <div className="flex items-start gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 ring-1 ring-emerald-200 dark:ring-emerald-500/30 px-3 py-2 text-[12px] text-emerald-900 dark:text-emerald-100">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <div className="flex flex-col gap-1">
                {stripeCreatedKinds(stripeDone).length > 0 && (
                  <span>
                    {t("publish.stripe.created", {
                      list: stripeCreatedKinds(stripeDone)
                        .map(([kind, count]) => t(`publish.stripe.kind.${kind}`, { count }))
                        .join(", "),
                    })}
                  </span>
                )}
                {stripeDone.chargesEnabled === false && (
                  <span>
                    {t("publish.stripe.cannotChargeYet")}{" "}
                    <a href="https://dashboard.stripe.com/account/onboarding" target="_blank" rel="noreferrer noopener" className="underline">
                      {t("publish.stripe.finishInStripe")}
                    </a>
                  </span>
                )}
              </div>
            </div>
          )}

          <DataChangesNotice preview={dataPreview} copyDraftData={copyDraftData} onCopyDraftData={setCopyDraftData} />

          {escritorioInstalado && (
            <div data-desktop-notice className="flex items-start gap-2 rounded-lg bg-zinc-50/60 dark:bg-zinc-900/50 ring-1 ring-zinc-200 dark:ring-zinc-800 px-3 py-2 text-[12px] text-zinc-600 dark:text-zinc-300">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span>{tSecretos("desktopInstall.publishNotice")}</span>
            </div>
          )}

          <SecurityPanel
            view={security}
            busy={submitting !== null}
            {...(security && security.blocking.length > 0
              ? {
                  onPublishAnyway: () => void doPublish({ acceptSecurityFingerprint: security.fingerprint }),
                  ...(onFixWithLen
                    ? {
                        onFixWithLen: () => {
                          onFixWithLen(fixRequestText(security, (k, v) => tSecurity(k as never, v as never)));
                          onClose();
                        },
                      }
                    : {}),
                }
              : {})}
          />

          {destructive && (
            <DestructiveConfirm
              destructive={destructive.list}
              busy={submitting !== null}
              onConfirm={() => void doPublish({ confirmFingerprint: destructive.fingerprint })}
              onCancel={() => setDestructive(null)}
            />
          )}

          {missingSecrets && (
            <MissingSecrets
              projectId={project.id}
              missing={missingSecrets}
              busy={submitting !== null}
              onSavedPublish={() => void doPublish()}
              onPublishAnyway={() => void doPublish({ skipMissingSecrets: true })}
              onCancel={() => setMissingSecrets(null)}
            />
          )}

          {lenWatchFix && (
            <LenWatchFixPending
              projectId={project.id}
              incidentId={lenWatchFix.incidentId}
              busy={submitting !== null}
              onPublishAgain={() => {
                setLenWatchFix(null);
                void doPublish();
              }}
              onPublishAnyway={() => {
                const id = lenWatchFix.incidentId;
                setLenWatchFix(null);
                void doPublish({ acceptLenWatchFix: id });
              }}
              onCancel={() => setLenWatchFix(null)}
            />
          )}

          {abDeciding && <AbDecisionInProgress onClose={() => setAbDeciding(false)} />}

          {abBring && (
            <AbBringPending
              projectId={project.id}
              experimentId={abBring.experimentId}
              name={abBring.name}
              busy={submitting !== null}
              onPublishAgain={() => {
                setAbBring(null);
                void doPublish();
              }}
              onCancel={() => setAbBring(null)}
            />
          )}

          {abRunning && (
            <AbExperimentRunning
              name={abRunning.name}
              busy={submitting !== null}
              onStopAndPublish={() => {
                setAbRunning(null);
                void doPublish({ stopActiveAb: true });
              }}
              onCancel={() => setAbRunning(null)}
            />
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-red-50 dark:bg-red-500/10 ring-1 ring-red-200 dark:ring-red-500/30 px-3 py-2 text-[12px] text-red-700 dark:text-red-300">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span className="whitespace-pre-line">{error}</span>
            </div>
          )}

          <div className="text-[11px] text-zinc-500 leading-relaxed">
            {/* Los números, del código: cuenta proyectos con subdominio (páginas y apps). */}
            {t("publish.limitsHint", { free: MAX_SUBDOMAINS_PER_PLAN.free, pro: MAX_SUBDOMAINS_PER_PLAN.pro, max: MAX_SUBDOMAINS_PER_PLAN.max, ultra: MAX_SUBDOMAINS_PER_PLAN.ultra })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-zinc-100 dark:border-zinc-900 bg-zinc-50/60 dark:bg-zinc-900/40">
          <div className="flex items-center gap-2">
            {isPublished &&
              (confirmUnpublish ? (
                <>
                  <span className="text-[11px] text-red-600 dark:text-red-400">
                    {t("publish.unpublish.sure")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void doUnpublish()}
                    disabled={submitting !== null}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 ring-1 ring-red-200 dark:ring-red-500/30 hover:bg-red-100 dark:hover:bg-red-500/20 transition disabled:opacity-50"
                  >
                    {submitting === "unpublishing" ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Trash2 size={12} />
                    )}
                    {t("publish.unpublish.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmUnpublish(false)}
                    disabled={submitting !== null}
                    className="h-8 px-2.5 rounded-md text-[12px] font-medium text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
                  >
                    {t("publish.unpublish.no")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmUnpublish(true)}
                  disabled={submitting !== null}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-[12px] font-medium text-zinc-500 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition disabled:opacity-50"
                >
                  <Trash2 size={12} /> {t("publish.unpublish.button")}
                </button>
              ))}
          </div>
          <div className="flex items-center gap-2">
            {/* Escape hatch — when the user has their own domain ready,
                they shouldn't have to think about choosing a *.openlen.com
                slug. Clicking this routes straight to the Custom Domain
                flow, which auto-publishes to an internal slug behind the
                scenes. Hidden once a subdomain is claimed (the modal is
                in "manage" mode at that point). */}
            {onOpenCustomDomain && !isPublished && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCustomDomain();
                }}
                className="mr-auto inline-flex items-center gap-1 h-8 px-2 rounded-md text-[12px] font-medium text-zinc-600 dark:text-zinc-300 hover:text-coral-600 dark:hover:text-coral-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition"
              >
                {t("publish.useOwnDomain")}
                <span aria-hidden>→</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={submitting !== null}
              className="h-8 px-3 rounded-md text-[12px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition disabled:opacity-50"
            >
              {t("publish.cancel")}
            </button>
            <button
              type="button"
              onClick={() => void doPublish()}
              disabled={!publishEnabled}
              className={cn(
                "inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-[12px] font-medium transition",
                publishEnabled
                  ? "bg-coral-500 text-white hover:bg-coral-600 active:bg-coral-700 btn-coral-shadow"
                  : "bg-zinc-200 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed",
              )}
            >
              {submitting === "publishing" ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <Sparkles size={11} />
              )}
              {primaryLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Status({
  check,
  isCurrent,
  url,
  esApp,
}: {
  check: CheckState;
  isCurrent: boolean;
  url: string;
  esApp: boolean;
}) {
  const t = useTranslations("modalsDomain");
  if (check.kind === "idle") {
    return (
      <span className="text-[11px] text-zinc-400">
        {t("publish.status.choose")}
      </span>
    );
  }
  if (check.kind === "checking") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
        <Loader2 size={11} className="animate-spin" />{" "}
        {t("publish.status.checking")}
      </span>
    );
  }
  if (check.kind === "available") {
    if (isCurrent) {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 size={11} /> {t(esApp ? "publish.status.currentPageApp" : "publish.status.currentPage")}{" "}
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 underline-offset-2 hover:underline"
          >
            {t("publish.status.visit")} <ExternalLink size={9} />
          </a>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 size={11} /> {t("publish.status.available")}
      </span>
    );
  }
  if (check.kind === "invalid") {
    return (
      <span className="text-[11px] text-red-600 dark:text-red-400">
        {t("publish.status.invalid")}
      </span>
    );
  }
  if (check.kind === "reserved") {
    return (
      <span className="text-[11px] text-red-600 dark:text-red-400">
        {t("publish.status.reserved")}
      </span>
    );
  }
  if (check.kind === "taken") {
    return (
      <span className="text-[11px] text-red-600 dark:text-red-400">
        {t("publish.status.taken")}
      </span>
    );
  }
  if (check.kind === "limit") {
    return (
      <span className="text-[11px] text-red-600 dark:text-red-400">
        {t("publish.status.limit", { more: check.limit !== undefined && upgradeRaisesSubdomainLimit(check.limit) ? "yes" : "no" })}
      </span>
    );
  }
  return null;
}
