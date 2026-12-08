"use client";

// «GUARDAR COMO SECRETO» DESDE EL COMPOSITOR (spec local 2026-10-11, Parte 4):
// la clave que el dueño iba a mandarle a Len va a los secretos del proyecto,
// con el nombre de los ejemplos de Supabase (que puede cambiar) y en el entorno
// que dice su forma (`sk_live_` → producción). Quien lo abrió cambia la clave
// del mensaje por ese nombre.

import { useState } from "react";
import { useTranslations } from "next-intl";

import { secretMode, suggestSecretName, type FoundSecret } from "@/lib/apps/env/secret-patterns";
import { secretNameProblem } from "@/lib/functions/secret-names";
import { postFunctionSecrets, type SaveSecretsOutcome, type SecretEnvironment, type SecretInput } from "@/lib/workspace-v2/function-secrets-request";
import { saveErrorText, SecretFieldsView } from "./secrets-card";

type Translate = (key: string, values?: Record<string, string>) => string;
type Props = { projectId: string; found: FoundSecret; onSaved: (name: string) => void; onClose: () => void };
const CLAVE = "valor";
const ENTORNOS: readonly SecretEnvironment[] = ["draft", "live"];

export function SecretDialog(props: Props) {
  const t = useTranslations("panelsChat");
  return <SecretDialogView {...props} t={(k, v) => t(k as never, v as never)} />;
}

export function SecretDialogView({
  projectId,
  found,
  onSaved,
  onClose,
  save = postFunctionSecrets,
  t,
}: Props & { save?: (projectId: string, secrets: readonly SecretInput[]) => Promise<SaveSecretsOutcome>; t: Translate }) {
  const [nombre, setNombre] = useState(() => suggestSecretName(found));
  const [values, setValues] = useState<Record<string, string>>(() => ({ [`${CLAVE}:${secretMode(found.value) === "live" ? "live" : "draft"}`]: found.value }));
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const guardar = async () => {
    const name = nombre.trim();
    if (!name || secretNameProblem(name)) {
      setError(t("functionSecrets.invalidName"));
      return;
    }
    const entradas = ENTORNOS.map((environment) => ({ environment, name, value: (values[`${CLAVE}:${environment}`] ?? "").trim() })).filter((e) => e.value);
    if (entradas.length === 0) return onClose();
    setGuardando(true);
    setError(null);
    const r = await save(projectId, entradas);
    setGuardando(false);
    if (r.kind !== "saved") {
      setError(saveErrorText(r, t));
      return;
    }
    onSaved(name);
  };

  return (
    <div
      className="nc fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onKeyDown={(e) => {
        // /new escucha Escape en `document`: se marca para que no haga lo suyo.
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="secreto-titulo" className="nc-need nice-scroll max-h-full w-full max-w-[420px] overflow-y-auto">
        <h2 id="secreto-titulo" className="nc-need-title m-0">
          {t("functionSecrets.dialogTitle")}
        </h2>
        <p className="nc-need-sub m-0 mb-3">{t("functionSecrets.cardHint")}</p>
        <label className="mb-3 flex flex-col gap-1">
          <span className="text-[13px] fg-muted">{t("functionSecrets.nameField")}</span>
          <input
            value={nombre}
            onChange={(e) => setNombre(e.target.value.toUpperCase())}
            autoComplete="off"
            spellCheck={false}
            disabled={guardando}
            className="nc-input font-mono"
          />
        </label>
        <SecretFieldsView
          secret={{ name: nombre, description: "" }}
          keyName={CLAVE}
          showHeader={false}
          environments={ENTORNOS}
          values={values}
          onChange={(k, v) => setValues((prev) => ({ ...prev, [k]: v }))}
          disabled={guardando}
          t={t}
        />
        {error && (
          <p role="alert" className="nc-state m-0 mt-3" data-tone="bad">
            {error}
          </p>
        )}
        <div className="nc-need-actions">
          <button type="button" onClick={onClose} disabled={guardando} className="nc-btn">
            {t("functionSecrets.cancel")}
          </button>
          <button type="button" onClick={() => void guardar()} disabled={guardando} className="nc-btn nc-btn-primary">
            {t("functionSecrets.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
