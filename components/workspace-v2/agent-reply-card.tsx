"use client";

import "./chat/new-chat.css";
import { useCallback, useState } from "react";
import { Loader } from "./icons";
import type { RespuestaPreparada } from "@/lib/agent/resultados";
import { enlaceDeCorreo, enlaceDeWhatsApp } from "@/lib/resultados/enlaces-de-respuesta";

// EL BORRADOR QUE NO SE MANDA SOLO (plans/len-resultados/diseno.md §5). Len lo
// deja con `draft_reply`; el usuario lo corrige si quiere y lo manda con
// un toque. «Enviar» contesta como el negocio por la bandeja; correo y
// WhatsApp abren SU aplicación con el texto puesto. Como la de publicar, no se
// guarda: al recargar, el borrador sigue en el texto de Len. Los textos llegan
// por props: así se prueba sin montar next-intl. La caja y
// los botones son los de `AgentConfirmCard`, para que las dos se vean iguales.

export interface EtiquetasDeRespuesta {
  titulo: (con: string) => string;
  tituloSinNombre: string;
  nota: string;
  enviar: string;
  enviando: string;
  enviado: string;
  correo: string;
  whatsapp: string;
  copiar: string;
  copiado: string;
  asunto: string;
  error: string;
}

type Estado = "listo" | "enviando" | "enviado" | "copiado" | "error";

const BOTON_PRINCIPAL =
  "nc-btn nc-btn-primary order-last";
const BOTON_SECUNDARIO =
  "nc-btn";

export function AgentReplyCard({ respuesta, labels }: { respuesta: RespuestaPreparada; labels: EtiquetasDeRespuesta }) {
  const [texto, setTexto] = useState(respuesta.texto);
  const [estado, setEstado] = useState<Estado>("listo");
  const inerte = estado === "enviado" || estado === "enviando";

  const enviar = useCallback(async () => {
    if (inerte || texto.trim() === "") return;
    setEstado("enviando");
    try {
      const r = await fetch(`/api/inbox/${encodeURIComponent(respuesta.id)}/reply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: texto.trim() }),
      });
      setEstado(r.ok ? "enviado" : "error");
    } catch {
      setEstado("error");
    }
  }, [inerte, texto, respuesta.id]);

  const copiar = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setEstado("copiado");
    } catch {
      setEstado("error");
    }
  }, [texto]);

  const correo = respuesta.correo ? enlaceDeCorreo(respuesta.correo, labels.asunto, texto) : null;
  const whatsapp = respuesta.whatsapp ? enlaceDeWhatsApp(respuesta.whatsapp, texto) : null;

  const titulo = respuesta.con ? labels.titulo(respuesta.con) : labels.tituloSinNombre;
  // Sent: one quiet line.
  if (estado === "enviado") {
    return (
      <div className="nc flex min-w-0 items-center gap-2 text-[13.5px] fg-muted">
        <span className="min-w-0 break-words">
          {titulo} · {labels.enviado}
        </span>
      </div>
    );
  }

  return (
    // `nc` of its own: the call and the old chat mount this card outside the new chat.
    <div className="nc">
    <div className="nc-need">
      <h4 className="nc-need-title m-0">{titulo}</h4>

      <textarea
        className="nc-input mt-3 resize-y"
        rows={3}
        value={texto}
        disabled={inerte}
        onChange={(e) => setTexto(e.target.value)}
      />
      <div className="mt-1.5 text-[13px] fg-muted">{labels.nota}</div>

      {estado === "error" && <div className="nc-state mt-3" data-tone="bad">{labels.error}</div>}

      <div className="nc-need-actions">
        {respuesta.botones.includes("enviar") && (
          <button type="button" className={BOTON_PRINCIPAL} disabled={inerte} onClick={() => void enviar()}>
            {estado === "enviando" ? (
              <>
                <Loader size={12} className="animate-spin" />
                <span>{labels.enviando}</span>
              </>
            ) : (
              labels.enviar
            )}
          </button>
        )}
        {respuesta.botones.includes("correo") && correo && (
          <a className={BOTON_SECUNDARIO} href={correo}>
            {labels.correo}
          </a>
        )}
        {respuesta.botones.includes("whatsapp") && whatsapp && (
          <a className={BOTON_SECUNDARIO} href={whatsapp} target="_blank" rel="noopener noreferrer">
            {labels.whatsapp}
          </a>
        )}
        {respuesta.botones.includes("copiar") && (
          <button type="button" className={BOTON_SECUNDARIO} onClick={() => void copiar()}>
            {estado === "copiado" ? labels.copiado : labels.copiar}
          </button>
        )}
      </div>
    </div>
    </div>
  );
}
