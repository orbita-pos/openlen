"use client";

// LA TARJETA SEGURA DE LOS SECRETOS (spec local 2026-10-11, Parte 4). Lo que Len
// pide con `request_secrets`: dos campos por secreto —para probar (borrador) y
// para la publicada— que van DIRECTOS a la ruta de secretos. Al turno sólo sube
// qué se guardó dónde (`NOMBRE:draft`), nunca un valor. Los campos también los
// usan «Guardar como secreto» del compositor y los que faltan al publicar.

import "./new-chat.css";
import { useState } from "react";
import { Check, ExternalLink, Loader, X } from "lucide-react";

import { SECRETS_QUESTION_ID, type QuestionAnswer, type SecretRequest } from "@/lib/agent/ask-user-question";
import { secretModeWarning } from "@/lib/apps/env/secret-patterns";
import { postFunctionSecrets, type SaveSecretsOutcome, type SecretEnvironment, type SecretInput } from "@/lib/workspace-v2/function-secrets-request";

type Translate = (key: string, values?: Record<string, string>) => string;

const ENTORNOS: readonly SecretEnvironment[] = ["draft", "live"];

// STRIPE (spec local 2026-10-21-stripe-integration, §6.1): the server checks the key;
// the card says why it refused one, and where each environment's key is.
const STRIPE_KEY_PROBLEMS: ReadonlySet<string> = new Set(["publishable_key", "webhook_secret", "not_a_stripe_key", "live_in_draft", "test_in_live", "rejected_by_stripe", "other_account"]);
const STRIPE_KEYS_PAGE: Readonly<Record<SecretEnvironment, string>> = {
  draft: "https://dashboard.stripe.com/test/apikeys",
  live: "https://dashboard.stripe.com/apikeys",
};
const claveDe = (name: string, env: SecretEnvironment) => `${name}:${env}`;
const envKey = (env: SecretEnvironment) => (env === "draft" ? "functionSecrets.envDraft" : "functionSecrets.envLive");

export function saveErrorText(o: Exclude<SaveSecretsOutcome, { kind: "saved" }>, t: Translate): string {
  if (o.kind === "too_large") return t("functionSecrets.tooLarge", { available: String(o.availableVars), environment: t(envKey(o.environment)) });
  if (o.kind === "invalid_name") return t("functionSecrets.invalidName");
  if (o.kind === "rejected" && STRIPE_KEY_PROBLEMS.has(o.reason)) return t(`functionSecrets.stripe.${o.reason}`);
  return t("functionSecrets.saveFailed");
}

/** Lo que se guardaría: los campos con algo, RECORTADOS (un salto de línea al
 *  copiar una clave del panel rompe su autenticación). */
export function secretInputs(
  secrets: readonly Pick<SecretRequest, "name">[],
  environments: readonly SecretEnvironment[],
  values: Readonly<Record<string, string>>,
  keyName?: string,
): SecretInput[] {
  return secrets
    .flatMap((s) => environments.map((environment) => ({ environment, name: s.name, value: (values[claveDe(keyName ?? s.name, environment)] ?? "").trim() })))
    .filter((x) => x.value.length > 0);
}

/** «Guardado: STRIPE_SECRET_KEY (borrador, producción)» de lo que contestó la
 *  tarjeta (`NOMBRE:entorno`); otra respuesta (la que salió como mensaje), tal cual. */
export function savedSummary(answer: string, t: Translate): string {
  const partes = answer.split(", ").filter(Boolean);
  if (partes.length === 0) return t("functionSecrets.skipped");
  const porNombre = new Map<string, string[]>();
  for (const p of partes) {
    const m = /^([A-Za-z][A-Za-z0-9_]*):(draft|live)$/.exec(p);
    if (!m) return answer;
    porNombre.set(m[1]!, [...(porNombre.get(m[1]!) ?? []), t(envKey(m[2] as SecretEnvironment))]);
  }
  return t("functionSecrets.answered", { list: [...porNombre].map(([n, e]) => `${n} (${e.join(", ")})`).join(", ") });
}

/** Los campos de UN secreto: su nombre, para qué, dónde sacarlo, y uno por
 *  entorno — de contraseña y sin autocompletar —, con el aviso de prueba/real. */
export function SecretFieldsView({
  secret,
  keyName,
  showHeader = true,
  environments,
  values,
  onChange,
  disabled,
  t,
}: {
  secret: Pick<SecretRequest, "name" | "description" | "url">;
  /** La clave de sus valores en `values`; por defecto, su nombre (el diálogo lo deja fijo mientras se escribe el nombre). */
  keyName?: string;
  showHeader?: boolean;
  environments: readonly SecretEnvironment[];
  values: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
  disabled: boolean;
  t: Translate;
}) {
  const k = keyName ?? secret.name;
  return (
    // `nc` of its own: the publish dialog and the Database view mount these fields outside the chat.
    <div className="nc flex min-w-0 flex-col gap-2">
      {showHeader && (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <code className="break-all text-[13px] font-semibold fg">{secret.name}</code>
          {secret.url ? (
            <a href={secret.url} target="_blank" rel="noreferrer noopener" className="nc-link inline-flex items-center gap-1 text-[13px] fg-muted">
              {t("functionSecrets.whereToGet")}
              <ExternalLink size={10} />
            </a>
          ) : null}
        </div>
      )}
      {showHeader && secret.description ? <p className="m-0 text-[13px] leading-snug fg-muted">{secret.description}</p> : null}
      {secret.name === "STRIPE_SECRET_KEY" ? <p className="m-0 text-[13px] leading-snug fg-muted">{t("functionSecrets.stripe.hint")}</p> : null}
      {environments.map((env) => {
        const valor = values[claveDe(k, env)] ?? "";
        const aviso = valor.trim() ? secretModeWarning(env, valor) : null;
        const etiqueta = t(env === "draft" ? "functionSecrets.draftField" : "functionSecrets.liveField");
        return (
          <label key={env} className="flex flex-col gap-1">
            <span className="text-[13px] fg-muted">
              {etiqueta}
              {env === "live" && environments.length > 1 ? <span className="fg-faint"> · {t("functionSecrets.liveLater")}</span> : null}
              {secret.name === "STRIPE_SECRET_KEY" ? (
                <a href={STRIPE_KEYS_PAGE[env]} target="_blank" rel="noreferrer noopener" className="nc-link ml-1.5 inline-flex items-center gap-0.5">
                  {t("functionSecrets.stripe.dashboard")}
                  <ExternalLink size={9} />
                </a>
              ) : null}
            </span>
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              data-1p-ignore=""
              data-lpignore="true"
              aria-label={`${secret.name} · ${etiqueta}`}
              disabled={disabled}
              value={valor}
              onChange={(e) => onChange(claveDe(k, env), e.target.value)}
              className="nc-input font-mono"
            />
            {aviso ? (
              <span role="note" className="nc-state !text-[13px]">
                <span>{t(aviso === "live_in_draft" ? "functionSecrets.liveInDraft" : "functionSecrets.testInLive")}</span>
              </span>
            ) : null}
          </label>
        );
      })}
    </div>
  );
}

export function SecretsCardView({
  projectId,
  secrets,
  answer,
  cancelled,
  onAnswer,
  save = postFunctionSecrets,
  t,
}: {
  projectId: string | null;
  secrets: readonly SecretRequest[];
  answer: string | null;
  cancelled?: boolean;
  onAnswer?: (answers: QuestionAnswer[]) => void;
  save?: (projectId: string, secrets: readonly SecretInput[]) => Promise<SaveSecretsOutcome>;
  t: Translate;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [estado, setEstado] = useState<{ kind: "idle" } | { kind: "saving" } | { kind: "error"; text: string } | { kind: "sent" }>({ kind: "idle" });

  if (answer !== null || cancelled) {
    return (
      <div className="nc-up flex min-w-0 items-center gap-2 text-[13.5px] fg-muted">
        {cancelled ? <X size={13} className="shrink-0 fg-faint" /> : <Check size={13} className="shrink-0 fg-faint" />}
        <span className="min-w-0 break-words">{cancelled ? t("newChat.question.cancelled") : savedSummary(answer ?? "", t)}</span>
      </div>
    );
  }

  const contestable = Boolean(onAnswer && projectId) && estado.kind !== "sent";
  const contestar = (selected: string[]) => {
    setEstado({ kind: "sent" });
    onAnswer?.([{ id: SECRETS_QUESTION_ID, selected }]);
  };
  const guardar = async () => {
    if (!contestable || !projectId) return;
    const entradas = secretInputs(secrets, ENTORNOS, values);
    if (entradas.length === 0) {
      contestar([]);
      return;
    }
    setEstado({ kind: "saving" });
    const r = await save(projectId, entradas);
    if (r.kind !== "saved") {
      setEstado({ kind: "error", text: saveErrorText(r, t) });
      return;
    }
    // Del valor no queda nada en la tarjeta: lo que sube al turno son nombres.
    setValues({});
    contestar(entradas.map((e) => claveDe(e.name, e.environment)));
  };

  return (
    <div className="nc-need nc-card-in">
      <h4 className="nc-need-title m-0">{t("functionSecrets.cardLabel")}</h4>
      <p className="nc-need-sub m-0 mb-3">{t("functionSecrets.cardHint")}</p>
      <div className="flex flex-col gap-4">
        {secrets.map((s) => (
          <SecretFieldsView
            key={s.name}
            secret={s}
            environments={ENTORNOS}
            values={values}
            onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))}
            disabled={!contestable || estado.kind === "saving"}
            t={t}
          />
        ))}
      </div>
      {estado.kind === "error" ? (
        <p role="alert" className="nc-state m-0 mt-3" data-tone="bad">
          {estado.text}
        </p>
      ) : null}
      {contestable ? (
        <div className="nc-need-actions">
          <button
            type="button"
            onClick={() => void guardar()}
            disabled={estado.kind === "saving"}
            className="nc-btn nc-btn-primary order-last"
          >
            {estado.kind === "saving" ? (
              <>
                <Loader size={12} className="animate-spin" />
                {t("functionSecrets.saving")}
              </>
            ) : (
              t("functionSecrets.save")
            )}
          </button>
          <button type="button" onClick={() => contestar([])} disabled={estado.kind === "saving"} className="nc-btn">
            {t("functionSecrets.skip")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
