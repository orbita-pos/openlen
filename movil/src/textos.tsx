// Los textos: los mismos ficheros de messages/ que la web, con use-intl (la
// base de next-intl). Se cargan sólo los del idioma del teléfono.
import { useEffect, useState, type ReactNode } from "react";
import { IntlProvider } from "use-intl";
import type { Idioma } from "./config";
import { textosGestion } from "./textos-gestion";
import { textosAvisos } from "./textos-avisos";
import { textosPersonalizacion } from "./textos-personalizacion";
import { textosEntrega } from "./textos-entrega";
import { textosEquipo } from "./textos-equipo";
import { Cargando } from "./pantallas/cargando";
import { textosInterfaz } from "./textos-interfaz";
import { textosAdjuntos } from "./textos-adjuntos";
import { textosLenWatch } from "./textos-len-watch";
import { deliveredTexts } from "./delivered-texts";
import { overviewTexts } from "./overview-texts";
import { textosHerramientas } from "./textos-herramientas";
import { textosAsistente } from "./textos-asistente";
import { textosLenArtifacts } from "./textos-agent-tools";
import { textosInicio } from "./textos-inicio";

// The tools (spec local 2026-11-04-herramientas-hechas-por-len, §4.14) read the web's own texts for what the web
// already says — OpenLen's confirmations and the «Instalar» and «Crear» cards —, so both say the same thing.
const cargas = import.meta.glob<{ default: Record<string, unknown> }>("../../messages/*/{movil,llamada,panelsChat,wsChrome,modalsDeploy,modalsDomain}.json");
const sub = (o: Record<string, unknown>, k: string): Record<string, unknown> => (o[k] && typeof o[k] === "object" ? (o[k] as Record<string, unknown>) : {});

async function mensajesDe(idioma: Idioma): Promise<Record<string, unknown>> {
  const [movil, llamada, panelsChat, wsChrome, modalsDeploy, modalsDomain] = await Promise.all([
    cargas[`../../messages/${idioma}/movil.json`]!(),
    cargas[`../../messages/${idioma}/llamada.json`]!(),
    cargas[`../../messages/${idioma}/panelsChat.json`]!(),
    cargas[`../../messages/${idioma}/wsChrome.json`]!(),
    cargas[`../../messages/${idioma}/modalsDeploy.json`]!(),
    cargas[`../../messages/${idioma}/modalsDomain.json`]!(),
  ]);
  // The Publish screen says what the web's Publish dialog says about an A/B test (review items 13, 14, 26).
  const gestion = { ...textosGestion[idioma], abRunning: sub(modalsDeploy.default, "abRunning"), abBringPending: sub(modalsDeploy.default, "abBringPending"), abDecisionInProgress: sub(modalsDeploy.default, "abDecisionInProgress") };
  const herramientas = { ...textosHerramientas[idioma], tools: sub(wsChrome.default, "tools"), installCard: sub(panelsChat.default, "installCard"), toolCard: sub(panelsChat.default, "toolCard"), mcpApproval: sub(panelsChat.default, "mcpApproval") };
  // The person's own assistant's tab (phase 5): her place's texts are the web's own (`own`).
  const asistente = { ...textosAsistente[idioma], own: sub(panelsChat.default, "ownAssistant") };
  // Inline visuals in the phone's chat (spec local 2026-11-22-visuales-de-verdad, §1): reuse panelsChat's texts.
  const visual = {
    visualLabel: panelsChat.default.visualLabel,
    visualLoading: panelsChat.default.visualLoading,
    visualLinkTitle: panelsChat.default.visualLinkTitle,
    visualLinkOpen: panelsChat.default.visualLinkOpen,
    visualLinkCancel: panelsChat.default.visualLinkCancel,
  };
  return { movil: { ...movil.default, interfaz: textosInterfaz[idioma], chat: { ...(movil.default.chat as Record<string, unknown>), irAlUltimo: textosInterfaz[idioma].irAlUltimo }, gestion, avisos: textosAvisos[idioma], personalizacion: textosPersonalizacion[idioma], entrega: textosEntrega[idioma], equipo: textosEquipo[idioma], adjuntos: textosAdjuntos[idioma], lenWatch: textosLenWatch[idioma], entregado: deliveredTexts[idioma], resumen: overviewTexts[idioma], factsToCheck: sub(sub(modalsDomain.default, "publish"), "factsToCheck"), herramientas, asistente, lenArtifacts: textosLenArtifacts[idioma], visual, sources: sub(sub(panelsChat.default, "newChat"), "sources"), temas: sub(wsChrome.default, "themes"), inicio: textosInicio[idioma] }, llamada: llamada.default };
}

export function Textos({ idioma, children }: { idioma: Idioma; children: ReactNode }) {
  const [m, setM] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    let vigente = true;
    void mensajesDe(idioma).then((m) => { if (vigente) setM(m); });
    return () => { vigente = false; };
  }, [idioma]);
  if (!m) return <Cargando />;
  return (
    <IntlProvider locale={idioma} messages={m} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      {children}
    </IntlProvider>
  );
}
