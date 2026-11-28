// AN EMPTY CHAT (spec local 2026-11-28-movil-como-gemini): as Gemini opens — who you talk to, a greeting with your name,
// and a few suggestions. A suggestion fills the composer or opens what it names; it never sends a message by itself.
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

import "./inicio.css";

export interface Sugerencia {
  readonly clave: string;
  readonly texto: string;
  readonly onClick: () => void;
}

export function VacioDelChat({ nombre, figura, sugerencias }: { nombre: string | null; figura: ReactNode; sugerencias: readonly Sugerencia[] }) {
  const t = useTranslations("movil.inicio");
  return (
    <div className="ini-vacio" data-vacio-del-chat="">
      <div className="ini-vacio-figura" aria-hidden="true">{figura}</div>
      <h2>{nombre ? t("saludo", { name: nombre }) : t("saludoSinNombre")}</h2>
      {sugerencias.length > 0 && (
        <ul>
          {sugerencias.map((x) => (
            <li key={x.clave}>
              <button type="button" data-sugerencia={x.clave} onClick={x.onClick}>{x.texto}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
