"use client";

import type { SubagentRef } from "@/lib/agent/subagents/card";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, Check, ChevronDown, ChevronRight, ExternalLink, Loader } from "./icons";
import { SalidaEnLaTarjeta, type DondeEstaLaSalida } from "./salida-en-la-tarjeta";

import type { OpDescrita } from "@/lib/agent/ops-descritas";
import { asksTheOwner, type UserQuestion } from "@/lib/agent/ask-user-question";
import { currentToolName } from "@/lib/agent/tool-renames";
import { FILE_TOOLS, isOtherFile, type FileTool } from "@/lib/workspace-v2/step-file";
import type { OwnerReason } from "@/lib/agent/owner-reason";
import { rutaDeLaTarjeta } from "@/lib/workspace-v2/abrir-fichero";
import { isPagePath, NEW_PAGE_MARK } from "@/lib/agent/new-page-mark";
import type { TodoItem } from "@/lib/agent/todo-list";
import type { VisualWidget } from "@/lib/agent/visuals/widget";
import type { DeliveredFile } from "@/lib/agent/skills/present";
import type { PlacesMapCardData } from "@/lib/places/types";
import type { WebSource } from "@/lib/agent/web/sources";

export interface AgentAction {
  tool: string;
  /** A local agent's own name for the step, shown as it is (Len Desktop). */
  label?: string;
  /**
   * `warning` entró el 2026-09-04, y NO es un `error` reciclado.
   *
   * La tarjeta de `verificar_diseno` salía con `status: "done"` en sus tres
   * desenlaces, así que «con problemas» y «sin comprobar» se pintaban con el
   * MISMO tick verde que «sin problemas». El texto decía una cosa y el icono la
   * contraria — la degradación que este repo prohíbe, en su forma más barata.
   *
   * 🔴 Y por qué no se reusó `error`, que era lo obvio: `status` no sólo pinta
   * un icono. Lo leen otros dos sitios, y en los dos `error` habría mentido.
   *   · `chat-panel.tsx` reconstruye el historial para el MODELO con
   *     `response: { ok: a.status !== "error" }` — o sea que `error` le diría a
   *     Len que su llamada FALLÓ, cuando la verificación corrió perfectamente y
   *     lo que hizo fue encontrar cosas.
   *   · `lib/agent/evals/cases.ts` juzga con `actionDone` / `actionErrored`.
   * `warning` deja los dos intactos: `ok: true` y ni `done` ni `error`.
   */
  status: "running" | "done" | "warning" | "error";
  summary: string;
  /** Lo que VIO el crítico con visión cuando no hay nada roto, en el idioma del
   *  usuario y escrito por él. Sale en el `title` junto a la cobertura; hasta
   *  el 2026-09-16 se pegaba al final de la respuesta de Len y era ruido
   *  medido. Ver el comentario del emisor en `loop.ts`. */
  observacion?: string;
  /**
   * CUÁNTAS PÁGINAS MIRARON LOS OJOS, y cuántas tocó el turno.
   *
   * 🔴 Medido el 2026-09-20 en producción: un turno que crea una página y
   * después retoca la Home sólo verifica la ÚLTIMA mutada, así que el
   * ENTREGABLE puede no mirarse nunca — y la tarjeta decía «sin fallos
   * medidos», que un creador lee como «se miró y está bien».
   *
   * La vara es el informe de `preview` de Claude Code, cuya primera línea es
   * siempre un recuento (`N of M captures`) ANTES de cualquier juicio: el
   * alcance va en la línea visible, no en un `title`. Con el recuento delante
   * el agujero se ve solo, sin que nadie lea los logs del servidor.
   *
   * Los DOS son opcionales: un turno ya guardado antes de hoy no los trae y se
   * pinta exactamente como se pintaba.
   */
  paginasMiradas?: number;
  paginasTocadas?: number;
  /**
   * EL MOTIVO DEL FALLO, literal, tal y como lo devolvió la herramienta
   * (`outcome.response.error`). Sólo viaja con `status: "error"`.
   *
   * Es el mismo string que el diario del turno guarda y que el modelo recibió:
   * la forma de Claude Code, donde el texto del error es UNO —va
   * al modelo envuelto en `<tool_use_error>` y la interfaz pinta ese mismo
   * string sin el envoltorio—. Dos redacciones para el mismo fallo son dos
   * verdades, y una miente.
   *
   * 🔴 SE SUMA A `agent.failed`, NO LA SUSTITUYE: los motivos son prosa en
   * español y esta tarjeta se pinta en 10 idiomas. Quitar la etiqueta
   * localizada le dejaría a un usuario japonés una frase que no puede leer y
   * ni siquiera la palabra «falló».
   *
   * ⚠️ N41 (03/10): desde que Len lee en inglés, el `motivo` de una ROJA era
   * «the user has never said… you made that name up». Ya no se pinta en rojo
   * (las filas de antes lo traen): la roja dice su `ownerReason`. Se queda para
   * el ÁMBAR, que sí se escribe para el dueño. Ver `reasonLine`.
   */
  motivo?: string;
  /** N41 · por qué falló, PARA EL DUEÑO: un código que se traduce aquí. Sólo
   *  en rojo, y sólo si la herramienta lo declaró. */
  ownerReason?: OwnerReason;
  /** Los valores que aplicó la llamada. NO se pinta: lo lee el historial que
   *  se le reenvía al modelo (`lib/chat/historial-del-agente.ts`). */
  valores?: string;
  /** La pregunta de `preguntar`, literal. Al revés que `valores`: SÓLO se
   *  pinta (la tarjeta destacada del chat nuevo, plans/new-chat/) y el
   *  historial del modelo no la copia. */
  pregunta?: string;
  /** Pieza 3 de Len 2.5: las preguntas con sus opciones, para la tarjeta que
   *  se contesta con un toque. */
  preguntas?: UserQuestion[];
  /** Lo que contestó el dueño DENTRO del turno, en una línea. Con ella, la
   *  pregunta ya no es «te toca»: Len la tuvo y siguió. */
  respuesta?: string;
  /** El dueño DESCARTÓ la pregunta («Pedir cambios»): se pinta «cancelada»,
   *  asentada, como el `ASK_CANCELLED` de DeepSeek. Tampoco es «te toca». */
  dismissed?: true;
  /** La lista de progreso de `todo_write` (spec local 2026-10-15). */
  todos?: readonly TodoItem[];
  /** El visual de `show_widget` (spec local 2026-10-16-len-inline-visuals): se
   *  pinta en la respuesta de Len, no como paso. */
  widget?: VisualWidget;
  /** The files `present` delivered (spec local 2026-10-26-len-skills). */
  delivered?: readonly DeliveredFile[];
  /** Inline interactive map and places card (`search_places`, spec local 2026-12-02). */
  placesMap?: PlacesMapCardData;
  /** The pages `web_search` or `web_fetch` looked at. */
  sources?: readonly WebSource[];
  /** The run a `subagent` call started (spec local 2026-11-01-subagentes-de-len): its card, not a step. */
  subagent?: SubagentRef;
  /** Lo que vio Len: las URLs de las capturas del paso (`screenshotsFrom`), que la tarjeta de pasos enseña siempre. */
  screenshots?: readonly string[];
  /** `use_page record: true`: the visit's GIF (`recordingFrom`), for the owner. */
  recording?: string;
  /** En qué punto del texto de Len va ese visual (`StoredChatTurn`). */
  textOffset?: number;
  /** What a local agent's step left written: what a command said, or why it failed (Len Desktop). */
  output?: string;
  /** It launched a subagent of a local agent's: its card, not a step (Len Desktop). */
  helper?: { readonly id: string; readonly steps: readonly AgentAction[] };
  /** Cuántas ediciones aplicó esta llamada. */
  edits?: number;
  /**
   * QUÉ cambió esta llamada, resuelto por el servidor mientras los
   * `data-op-id` todavía valían — ver `lib/agent/ops-descritas.ts`.
   *
   * 🔴 VIVEN EN LA ACCIÓN Y NO EN EL TURNO, y no es orden: `actions` es una
   * columna JSON de `projectChatMessages`, mientras que el turno se guarda en
   * COLUMNAS EXPLÍCITAS (`appendChatMessage`). Un campo nuevo a nivel de turno
   * no tiene dónde caer sin una migración — se pintaba en vivo y desaparecía al
   * recargar. Y de paso es donde corresponde: las ops son de la llamada que las
   * ejecutó.
   */
  ops?: OpDescrita[];
}

// Tools the catalog exposes — only these have an i18n label (wsPage
// agent.tool.*, all 10 locales). Anything else (shouldn't happen) falls back
// to the raw tool name so a stray card never throws a missing-key at render.
// No se sincroniza a mano: `agent-action-card.test.ts` compara este conjunto
// contra el catálogo Y contra los mensajes. `conectar_datos_vivos` faltaba
// aquí desde que existe —su tarjeta enseñaba el nombre crudo de la función—
// y nadie lo vio, porque una lista escrita a mano no avisa de lo que falta.
export const KNOWN_TOOLS = new Set([
  "leer_estado",
  // Len 2.0 — el sitio como ficheros, con los nombres de Claude Code
  // (plans/len-2/ficheros-plan.md). Van en inglés al modelo; al dueño, su
  // etiqueta llana en su idioma.
  "Read",
  "Edit",
  "MultiEdit",
  "Write",
  "Grep",
  "Glob",
  // F1 (plans/len-agente-2026): la terminal, detrás de OPENLEN_TERMINAL=1. Faltó
  // aquí desde que existe y la tarjeta decía «bash» crudo: la guarda de la
  // prueba sólo miraba el catálogo SIN la palanca.
  "bash",
  // Code Mode (Odyssey `mode="dynamis"`): programmatic tool calling (`run_code`).
  "run_code",
  // ⚠️ RETIRADAS DEL CATÁLOGO con Len 2.0 y que SIGUEN AQUÍ a propósito: las
  // conversaciones guardadas (`projectChatMessages.actions`) las nombran, y sin
  // su etiqueta el historial de un dueño enseñaría el nombre crudo. Son
  // `editar_pagina` y sus cuatro puertas, `cambiar_tema`, `aplicar_tematica`,
  // `crear_pagina`, `trabajar_en_pagina`, `buscar_en_pagina` y
  // `redisenar_pagina`. Claude Code no cubre esto (no pinta
  // conversaciones viejas con otro catálogo): decisión nuestra. Por lo mismo
  // siguen `preparar_marketing`, `conectar_datos_vivos` y `ToolSearch`,
  // retiradas en Len 2.1.
  "editar_pagina",
  "editar_texto",
  "editar_atributos",
  "editar_html",
  "editar_runtime",
  // Las 11 que pasaron al inglés el 2026-10-06 (plans/crear-es-len/
  // plan-herramientas.md) van con su nombre de HOY: una fila guardada con el de
  // antes (`activar_modulo`…) se resuelve con `currentToolName` al pintarse, así
  // que el viejo no hace falta aquí ni en los mensajes.
  "toggle_module",
  "cambiar_tema",
  "aplicar_tematica",
  "preparar_marketing",
  "crear_pagina",
  "find_photo",
  // 2026-09-02 — el derecho a preguntar qué hay en la página. Sin esta línea la
  // tarjeta enseñaría «view_page» crudo, que es justo el defecto que este
  // conjunto y su prueba vinieron a cazar.
  "view_page",
  // H9 (2026-09-26): usar la página como un visitante.
  "use_page",
  "edit_image",
  "recordar_preferencia",
  "conectar_datos_vivos",
  "publish",
  "trabajar_en_pagina",
  "buscar_en_pagina",
  // Retirada en F2 (plans/len-agente-2026); se queda por el historial.
  "leer_de_internet",
  // F2: buscar y leer en internet, como DeepSeek.
  "web_search",
  "web_fetch",
  "image_search",
  "search_places",
  "declarar_tareas",
  // Se queda por lo guardado: pasó a llamarse ask_user_question (pieza 3).
  "preguntar",
  "ask_user_question",
  "request_secrets",
  // Pieza 7 de Len 2.5: el modo plan (pedir planear, presentar el plan).
  "enter_plan_mode",
  "exit_plan_mode",
  // Pieza 8 de Len 2.5: el encargo (mirarlo, crearlo, actualizarlo).
  "get_goal",
  "create_goal",
  "update_goal",
  // La lista de progreso (spec local 2026-10-15). Su tarjeta no se pinta entre
  // los pasos (`visibleSteps`), pero la barra de «qué hace Len» sí la nombra.
  "todo_write",
  // Los visuales (spec local 2026-10-16-len-inline-visuals): igual que
  // todo_write, no son pasos —el visual va en la respuesta—, pero la barra de
  // «qué hace Len» los nombra mientras corren.
  "read_me",
  // Skills (spec local 2026-10-26-len-skills): loading one of the catalog, and delivering files.
  "skill",
  "present",
  "show_widget",
  // What the visuals shared (spec local 2026-11-22-visuales-de-verdad): a step, like read_me.
  "read_widget_context",
  // Len's subagents (spec local 2026-11-01-subagentes-de-len): a launch is its card; a refused one stays a step.
  "subagent",
  // Phase 2: the fork launches like `subagent`; a message that wakes a child shows its card.
  "subagent_fork",
  "send_message",
  "interrupt_agent",
  "list_agents",
  // Pieza 5 de Len 2.5: buscar y leer en las charlas pasadas.
  "session_search",
  "session_event_search",
  "session_event_read",
  // H2 (2026-09-25): cargar una herramienta diferida. Retirada en Len 2.1;
  // se queda por el historial.
  "ToolSearch",
  // La lista de Claude Code, que sustituyó a declarar_tareas (H2). Retirada en
  // F4 (plans/len-agente-2026); se queda, como aquélla, por el historial.
  "TodoWrite",
  "undo_last_change",
  // F4 de las apps: una página que crece se convierte en app.
  "convert_to_app",
  "verificar_diseno",
  "redisenar_pagina",
  // Los almacenes de datos (2026-08-29). Sin estar AQUÍ, la tarjeta enseña el
  // nombre crudo de la herramienta —«guardar_dato»— en vez de la frase.
  "guardar_dato",
  "editar_dato",
  "quitar_dato",
  // Len sabe de tus resultados (plans/len-resultados/).
  "get_visits",
  "list_form_submissions",
  "list_messages",
  "draft_reply",
  // Shopify without a key (spec local 2026-10-22-shopify-storefront): the store by its domain.
  "connect_shopify_store",
  // Scheduled tasks (spec local 2026-10-29-tareas-programadas): Len's four schedule tools.
  "schedule_create",
  "schedule_list",
  "schedule_delete",
  "schedule_update",
  // The person's own assistant (spec local 2026-11-06-asistente-propio): Len creates her; she passes work to him.
  "create_assistant",
  "set_theme",
  "ask_len",
  // Len and the agent talk (spec local 2026-11-21-len-y-el-agente-conversan): the agent's message to Len, and Len's to it.
  "message_len",
  "message_agent",
  // Paso 2b (spec local 2026-12-09-paso-2b-chats-entre-sesiones): cross-session sibling chat listing and messaging.
  "list_chats",
  "message_chat",
  "start_chat",
  // Len's artifacts (spec local 2026-11-22-artifacts-de-len): publishes a folder of the project as a private tab, and reads
  // and writes the small database it keeps.
  "publish_artifact",
  "artifact_data",
  // The review card of the person's own skills (spec local 2026-11-19-agentes-para-todos, §6.6).
  "propose_skills",
]);

// F4-T8 i18n sweep: `summary` is otherwise an opaque identifier (a module
// id, slug, hex color, font/radius preset — none of those need translation,
// same as a filename). The exceptions send a stable English CODE precisely so
// it CAN be localized: trabajar_en_pagina sends "" for the home switch, and
// verificar_diseno sends ""/"ok"/"issues"/"no-mirado". Everything else falls through
// unchanged.
//
// Hubo un tercer caso —`activar_3d`/`poner_musica` mandaban "on"/"off"— y con
// él un guardia de colisión: `cambiar_motion` mandaba un "off" que era un
// valor REAL (un Motion Look llamado así), y traducirlo habría enseñado
// «Apagado» donde el usuario eligió un preset. Las tres herramientas se
// retiraron el 2026-08-26 con sus módulos, y la colisión se fue con ellas.
//
// Exported for unit testing (agent-action-card.test.ts).
export function summaryLabel(action: AgentAction, t: ReturnType<typeof useTranslations<"wsPage">>): string {
  // Pieza 3: la pregunta que el dueño contestó dentro del turno dice qué contestó.
  if (asksTheOwner(action.tool) && action.respuesta) return action.respuesta;
  // Its summary carries the figure Len suggested, for the card under his answer: nothing to read here.
  if (action.tool === "create_assistant") return "";
  // Its summary carries the proposals, for the review card under his answer.
  if (action.tool === "propose_skills") return "";
  if (action.tool === "trabajar_en_pagina" && action.summary === "") {
    return t("agent.action.home");
  }
  // Una página recién creada: el servidor escribe la marca en español desde
  // Len 2.0 (lib/agent/new-page-mark.ts) y aquí se dice en el idioma de quien
  // mira. Una fila de antes podía llevarla en un fichero que no es página (en
  // una app, `src/lib/dinero.js (página nueva)`): ésa enseña sólo la ruta.
  if ((action.tool === "Write" || action.tool === "bash") && action.summary.endsWith(NEW_PAGE_MARK)) {
    const ruta = action.summary.slice(0, -NEW_PAGE_MARK.length);
    return isPagePath(ruta) ? `${ruta} (${t("agent.action.newPage")})` : ruta;
  }
  // F5 — verificación visual: el loop manda códigos estables ("" mientras
  // corre, "ok"/"issues" al cerrar) para que la card se localice, nunca texto.
  if (action.tool === "verificar_diseno") {
    // EL RECUENTO VA DELANTE DEL VEREDICTO, NO EN SU LUGAR. «1 de 2 páginas ·
    // sin fallos medidos» dice las dos cosas, y la primera es justo la que
    // avisa de que la segunda sólo habla de una parte. Ver `paginasMiradas`.
    //
    // ⚠️ SÓLO CUANDO ENGAÑA (`tocadas > 1`). Claude Code imprime su `N of M`
    // siempre porque es un párrafo; ésta es la ÚNICA línea de una tarjeta con
    // `truncate` y en diez idiomas, y «1 de 1» no informa de nada. Así el
    // turno de una página sale byte-idéntico a como salía.
    const conCuenta = (base: string): string => {
      const miradas = action.paginasMiradas;
      const tocadas = action.paginasTocadas;
      if (typeof miradas !== "number" || typeof tocadas !== "number" || tocadas <= 1) {
        return base;
      }
      return `${t("agent.action.visualPaginas", { miradas, tocadas })} · ${base}`;
    };
    if (action.summary === "ok") return conCuenta(t("agent.action.visualOk"));
    // SE LEYÓ EL JAVASCRIPT, PERO EL MEDIDOR NO CONTESTÓ. Ni «sin problemas»
    // —que afirmaría un desborde y un contraste que nadie midió— ni «sin
    // comprobar», que negaría lo que sí se leyó. Hasta Len 2.1 decía «solo la
    // captura»: la miraba un modelo con visión, que ya no la mira nadie. Ver
    // `VerifyOutcome` en loop.ts.
    if (action.summary === "ok-sin-medida") return conCuenta(t("agent.action.visualOkSinMedida"));
    if (action.summary === "issues") return conCuenta(t("agent.action.visualIssues"));
    // NADIE MIRÓ. Los ojos fallan abiertos (Chrome caído, sin key, timeout), y
    // hasta hoy eso enseñaba el mismo visto bueno que una verificación de
    // verdad. La tarjeta es el único sitio donde el usuario puede enterarse.
    //
    // Y va SIN recuento a propósito: «sin comprobar» ya lo dice entero, y
    // «0 de 2 páginas · sin comprobar» es la misma frase dos veces.
    if (action.summary === "no-mirado") return t("agent.action.visualNoLook");
    return "";
  }
  return action.summary;
}

/**
 * EL PORQUÉ DE UNA TARJETA, en el idioma de quien mira — o `undefined`.
 *
 * 🔴 N41 (taller, 03/10). En ROJO, sólo el `ownerReason` que la herramienta
 * declaró, traducido: lo que leyó el modelo («you made that name up…») no se
 * pinta nunca, tampoco el `motivo` que traen las filas de antes. Sin
 * `ownerReason`, la línea dice «falló» y nada más. En ÁMBAR, el `motivo`, que
 * ahí sí está escrito para el dueño (lo que midieron los ojos). En verde, nada.
 *
 * Una sola regla para las dos tarjetas (ésta y `chat/steps-card.tsx`).
 */
export function reasonLine(action: AgentAction, t: ReturnType<typeof useTranslations<"wsPage">>): string | undefined {
  if (action.status === "error") {
    const r = action.ownerReason;
    return r ? t(`agent.ownerReason.${r.code}`, { address: r.address ?? "", limit: r.limit ?? 0 }) : undefined;
  }
  return action.status === "warning" ? action.motivo?.trim() || undefined : undefined;
}

/**
 * QUÉ CUBRE LA COMPROBACIÓN Y QUÉ NO — la frase que le faltaba al cierre.
 *
 * 🔴 Es lo que hace Claude Code en su informe de `preview`:
 * nunca dice «está bien» a secas: dice que las comprobaciones mecánicas no
 * encontraron nada, qué cubren (desbordes, recortes…) y que si la página se ve
 * bien no lo dicen ellas, sino las capturas. Aquí la tarjeta decía «sin problemas» y punto, que
 * un creador lee como «la página está bien».
 *
 * Va en el `title` y no en la línea: el `summary` lleva `truncate`, y se midió
 * (2026-08-30, los diez wsPage.json) que una etiqueta larga saca barra
 * horizontal en TODO el hilo en alemán, francés e italiano. La línea dice el
 * ALCANCE en corto; el título, la frase entera.
 *
 * Y son DOS frases porque son dos cosas distintas: cuando el medidor no
 * contestó, el desborde y el contraste no se comprobaron, y afirmarlos sería
 * exactamente el defecto que `no-mirado` ya arregló un render más abajo.
 */
export function coberturaTitle(
  action: AgentAction,
  t: ReturnType<typeof useTranslations<"wsPage">>,
): string | undefined {
  if (action.tool !== "verificar_diseno") return undefined;
  // LA OBSERVACIÓN, detrás de la cobertura y en el mismo sitio. Primero qué se
  // comprobó y qué no; después, lo que se vio. El orden importa: al revés, la
  // observación leída sola vuelve a sonar a veredicto.
  const visto = action.observacion?.trim() ? `\n\n${action.observacion.trim()}` : "";
  // CUÁLES quedaron sin comprobar. El recuento de la línea da el NÚMERO; esta
  // frase dice qué significa ese número. Claude Code lista cada captura que no
  // salió (`— not captured: <motivo>`) por la misma razón: un recuento sin el
  // «cuáles» se lee pero no se acciona.
  //
  // Va entre la cobertura y la observación, y el orden importa igual que abajo:
  // primero qué cubre la comprobación, después hasta dónde llegó, y al final lo
  // que se vio.
  const parcial =
    typeof action.paginasMiradas === "number" &&
    typeof action.paginasTocadas === "number" &&
    action.paginasTocadas > 1
      ? `\n\n${t("agent.action.visualPaginasParcial", {
          miradas: action.paginasMiradas,
          tocadas: action.paginasTocadas,
        })}`
      : "";
  if (action.summary === "ok" || action.summary === "issues") {
    return `${t("agent.action.visualCobertura")}${parcial}${visto}`;
  }
  if (action.summary === "ok-sin-medida") {
    return `${t("agent.action.visualCoberturaSinMedida")}${parcial}${visto}`;
  }
  // `""` (corriendo) y `no-mirado` no describen ninguna cobertura: no se
  // comprobó nada, y su propia etiqueta ya lo dice. Pero si hubo observación,
  // se enseña igual: no depender de la cobertura es lo que evita que un estado
  // nuevo la haga desaparecer en silencio.
  return visto ? visto.trim() : undefined;
}

export function AgentActionCard({
  action,
  terminal,
  onAbrirFichero,
  toolLabel,
}: {
  action: AgentAction;
  /** Sólo para las de `bash`: dónde está su salida, para desplegarla aquí. */
  terminal?: DondeEstaLaSalida;
  /** Con él, la tarjeta de un fichero (Read, Edit, Write) lo abre en el taller. */
  onAbrirFichero?: (ruta: string) => void;
  /** En lugar de la del nombre de la herramienta: el `send_message` de un subagente va a Len. */
  toolLabel?: string;
}) {
  const t = useTranslations("wsPage");
  const [abierta, setAbierta] = useState(false);
  // El nombre de hoy: una fila guardada antes del 2026-10-06 trae el de antes.
  const tool = currentToolName(action.tool);
  // A file that isn't a page (an agent's, a skill, notes) is «un fichero», as in the steps card (lib/workspace-v2/step-file.ts).
  const label =
    toolLabel ??
    (FILE_TOOLS.has(tool as FileTool) && isOtherFile(action.summary)
      ? t(`agent.toolFile.${tool as FileTool}`)
      : KNOWN_TOOLS.has(tool)
        ? t(`agent.tool.${tool}`)
        : action.tool);
  const summary = summaryLabel(action, t);
  const cobertura = coberturaTitle(action, t);
  // LA DE LA TERMINAL SE DESPLIEGA (la #5 de plans/len-agente-2026/notas/
  // fase-5-taller.md): plegada, el comando en una línea; abierta, el comando
  // entero y lo que imprimió, como Claude Code y DeepSeek. Mientras corre no hay
  // nada que desplegar: la salida llega al acabar.
  const esTerminal = action.tool === "bash";
  const desplegable = esTerminal && terminal !== undefined && action.status !== "running";
  // El motivo se trunca en la línea, así que el texto entero vive en el
  // `title`. Y ahí GANA a la cobertura: ésta describe un vistazo que salió
  // bien, y si la tarjeta es roja no hubo tal vistazo.
  // ROJO Y ÁMBAR, no sólo rojo. El ámbar es la prueba de comportamiento
  // descartada: la edición SÍ se guardó, pero nadie comprobó que hiciera lo que
  // promete, y hasta el 2026-09-18 eso no salía del servidor. Verde nunca: un
  // motivo colgado de una fila que fue bien es ruido en el 95% de los casos.
  // Qué porqué y en qué color: `reasonLine` (N41).
  const motivo = reasonLine(action, t);
  const titulo = motivo || cobertura;
  const fila = (
    <>
      {action.status === "running" ? (
        <Loader size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
      ) : action.status === "done" ? (
        <Check size={13} className="shrink-0 text-[var(--accent)]" />
      ) : action.status === "warning" ? (
        // Ámbar, no rojo: «encontré algo, míralo» no es «esto reventó». El
        // triángulo se comparte a propósito — lo que distingue los dos casos es
        // el color, y el usuario no tiene que aprender un icono nuevo.
        <AlertTriangle size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <AlertTriangle size={13} className="shrink-0 text-red-600 dark:text-red-400" />
      )}
      {/* `max-w-full break-words` y NO quitar el `shrink-0`: el orden importa.
          El `shrink-0` es lo que hace que el `summary` —que sí trunca, abajo—
          ceda primero; quitarlo invertiría la prioridad y se recortaría el
          nombre de la herramienta en vez de su detalle. Lo que faltaba era el
          TECHO: `shrink-0` con `flex-basis:auto` fija el ítem a su `max-content`
          (una línea) y le prohíbe encogerse, así que una etiqueta larga
          desborda la tarjeta y saca barra horizontal en TODO el hilo.

          MEDIDO sobre los wsPage.json de los 10 idiomas (2026-08-30 — el glob
          va escrito así porque un asterisco-barra cierra este comentario a
          media frase, y me lo cerró): la tarjeta da ~143px
          y en alemán 7 de 20 etiquetas pasan de 26 caracteres — «Notiz zum
          Unternehmen wird gespeichert» mide ~209px. En francés e italiano, 6 de
          20. O sea que no dependía de lo que escribiera el modelo: desbordaba
          SIEMPRE que se llamara a esa herramienta, y sólo en esos idiomas. */}
      <span className="font-medium fg shrink-0 max-w-full break-words">{label}</span>
      {summary ? (
        <span className={`fg-faint truncate min-w-0${esTerminal ? " font-mono" : ""}`}>{summary}</span>
      ) : null}
      {action.status === "error" ? (
        <span className="fg-faint shrink-0">{t("agent.failed")}</span>
      ) : null}
      {/* EL MOTIVO. `min-w-0 truncate` y NO `shrink-0`: es lo último que se
          lee, así que es lo primero que debe ceder cuando la tarjeta aprieta —
          antes que la etiqueta de la herramienta y que el «falló». El texto
          entero está en el `title` de la tarjeta. */}
      {motivo ? (
        <span className="fg-faint truncate min-w-0" data-motivo>
          {motivo}
        </span>
      ) : null}
    </>
  );
  // LA RUTA ABRE SU FICHERO (la #9): la tarjeta de Read, Edit y Write lleva al
  // fichero en el taller —en «Cambios» si cambió en ese turno, en «Código» si
  // no—, como una ruta del chat en el escritorio de Claude Code.
  const ruta = onAbrirFichero ? rutaDeLaTarjeta(action) : null;
  if (ruta && onAbrirFichero && action.status !== "running") {
    return (
      <button
        type="button"
        onClick={() => onAbrirFichero(ruta)}
        title={titulo || t("agent.abrirFichero")}
        className="group flex w-full items-center gap-2 rounded-lg border bd bg-app px-2.5 py-1.5 text-left text-[11px] hover:bg-hover"
      >
        {fila}
        <ExternalLink size={11} className="ml-auto shrink-0 fg-faint opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    );
  }
  if (!desplegable) {
    return (
      <div
        className="flex items-center gap-2 rounded-lg border bd bg-app px-2.5 py-1.5 text-[11px]"
        {...(titulo ? { title: titulo } : {})}
      >
        {fila}
      </div>
    );
  }
  return (
    <div className="rounded-lg border bd bg-app text-[11px]" {...(titulo ? { title: titulo } : {})}>
      <button
        type="button"
        aria-expanded={abierta}
        onClick={() => setAbierta((x) => !x)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-hover rounded-lg"
      >
        {fila}
        <span className="ml-auto shrink-0 fg-faint">{abierta ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>
      </button>
      {abierta && (
        <SalidaEnLaTarjeta
          donde={terminal}
          resumen={action.summary}
          fallo={action.status === "error"}
          {...(onAbrirFichero ? { onAbrirFichero } : {})}
        />
      )}
    </div>
  );
}
