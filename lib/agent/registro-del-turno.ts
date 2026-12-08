// lib/agent/registro-del-turno.ts — la fila del turno que escribe el SERVIDOR.
//
// La ruta (`app/api/agent/route.ts`) va recogiendo lo que el bucle emite —el
// texto de Len, las tarjetas, si cambió el documento— y en su `finally` lo
// guarda con `registrarTurnoDelServidor`, pase lo que pase. Vivía en línea
// dentro de la ruta.
//
// Sale aquí para que el arnés de evals componga LA MISMA fila (X3 de
// `plans/auditoria-len-vs-claude-code-2026-09-22.md`): un turno cortado —la
// pestaña cerrada, el plazo— sólo se puede juzgar por lo que queda guardado, y
// hasta hoy ningún caso podía leerlo. Una segunda composición en el arnés
// mediría una fila que la ruta no escribe.
//
// Puro: tipos del bucle y del proyecto, y la regla pura `laPaginaNoCambio`.

import { laPaginaNoCambio } from "@/components/workspace-v2/panels/turno-cerrado";
import type { AgentErrorCode, AgentStreamEvent, TopeCode } from "@/lib/agent/loop";
import type { StoredChatTurn } from "@/lib/projects/types";

type Tarjetas = NonNullable<StoredChatTurn["actions"]>;

/**
 * ¿SE CORTÓ el turno después de haber cambiado algo? El plazo de la ruta, la
 * pestaña cerrada o el proveedor caído dejan el bucle en error terminal; si para
 * entonces ya escribió, la página cambió y el turno quedó A MEDIAS.
 *
 * 🔴 H05 de `plans/auditoria-len-vs-claude-code-2026-09-22.md`: esos turnos se
 * guardaban como `applied`, y el primero de producción (14/09) con 0 bytes de
 * texto — el dueño veía un turno limpio y el siguiente «¿ya quedó?» lo contestaba
 * un Len que creía haber terminado. Un tope NO es un corte: `finishOnCap`
 * redacta un cierre con los hechos delante.
 *
 * Una sola decisión para la ruta y el arnés: el arnés compone la misma fila
 * para juzgar el turno cortado.
 */
export function corteDelTurno(r: {
  readonly terminalError: boolean;
  readonly topeAlcanzado: TopeCode | null;
  readonly errorCode: AgentErrorCode | null;
  readonly mutoDurable: boolean;
}): AgentErrorCode | null {
  if (!r.terminalError || r.topeAlcanzado || !r.mutoDurable) return null;
  return r.errorCode ?? "cancelled";
}

/** El estado con el que se guarda un turno que se cortó a medias. Es texto en
 *  la base (no hace falta migración), y al leerlo vuelve como `applied` con la
 *  marca `cortado` — ver `rowToTurn` en `lib/projects/chat.ts`. */
export const ESTADO_CORTADO = "cortado";

export interface RegistroDelTurno {
  /** Deja pasar el evento y se queda con lo que hace falta para la fila. No
   *  cambia el orden, ni el contenido, ni el momento en que llega al cliente. */
  observar(ev: AgentStreamEvent): void;
  /** Todo el texto que Len emitió en el turno. */
  readonly texto: string;
  /** Len's last message: what it said after its last step (a turn that ended on a step keeps the
   *  last thing it said). Claude Code hands a run's final message back as its result, not the notes
   *  between steps. */
  readonly finalText: string;
  /** What Len wrote AFTER its last tool call — its closing — and "" when the turn ended on a tool call. Unlike
   *  `finalText`, the words before a step never count: what a turn Len's message woke tells its person is only this
   *  (ruling R6-1 of «Len y el agente conversan»; narration before a `message_len` call is not a note to anyone). */
  readonly afterLastStep: string;
  readonly tarjetas: Tarjetas;
  readonly cambioDocumento: boolean;
  /** ¿Merece fila? Un turno que no produjo nada —sin créditos, un rechazo
   *  temprano— no la merece. */
  hayAlgo(mutoDurable: boolean): boolean;
  fila(o: {
    readonly id: string;
    readonly userText: string;
    readonly page: string | null;
    readonly toolResults: { tool: string; ok?: boolean; respuesta: Record<string, unknown> }[] | null;
    /** Lo que devuelve `corteDelTurno`: con código, la fila se guarda como
     *  cortada. */
    readonly corte?: AgentErrorCode | null;
    /** Some tool wrote something durable: an app's files change without an `html` event. */
    readonly mutoDurable: boolean;
  }): Omit<StoredChatTurn, "status"> & {
    status: StoredChatTurn["status"] | typeof ESTADO_CORTADO;
    toolResults: { tool: string; ok?: boolean; respuesta: Record<string, unknown> }[] | null;
  };
}

export function crearRegistroDelTurno(): RegistroDelTurno {
  let texto = "";
  // What Len has said since its last step, the last stretch before that, and whether a step came
  // after the last text: that's all `finalText` needs.
  let sinceStep = "";
  let beforeStep = "";
  let stepSinceText = false;
  const discard = (n: number) => {
    texto = texto.slice(0, Math.max(0, texto.length - n));
    sinceStep = sinceStep.slice(0, Math.max(0, sinceStep.length - n));
  };
  const tarjetas: Tarjetas = [];
  let cambioDocumento = false;
  return {
    observar(ev) {
      if (ev.type === "action") stepSinceText = true;
      if (ev.type === "text") {
        if (stepSinceText) {
          if (sinceStep.trim()) beforeStep = sinceStep;
          sinceStep = "";
          stepSinceText = false;
        }
        texto += ev.text;
        sinceStep += ev.text;
      }
      // El intento fallido no existió (`lib/agent/loop.ts`, reintentos).
      else if (ev.type === "retry") discard(ev.discardChars);
      // Ni lo de un intento que desbordó y se repitió tras compactar.
      else if (ev.type === "compaction" && ev.discardChars > 0) discard(ev.discardChars);
      else if (ev.type === "action" && ev.status !== "running") {
        tarjetas.push({
          tool: ev.tool,
          status: ev.status,
          summary: ev.summary,
          // Se PERSISTE. Sin esto la observación se vería en vivo y no al
          // recargar — que es media avería, y la peor mitad porque sólo se nota
          // tarde.
          ...(ev.observacion ? { observacion: ev.observacion } : {}),
          // Y EL MOTIVO CON ELLA. El navegador no es el único que escribe la
          // transcripción: cuando el socket muere, la escribe la ruta. Sin esta
          // línea el turno que peor acabó sería justo el que perdiera el porqué
          // al recargar.
          ...(ev.motivo ? { motivo: ev.motivo } : {}),
          // N41: el motivo del DUEÑO de una roja, por la misma razón.
          ...(ev.ownerReason ? { ownerReason: ev.ownerReason } : {}),
          // Y LOS VALORES, que sólo lee el historial: sin ellos el turno
          // siguiente pierde el color exacto que se aplicó (H08-b).
          ...(ev.valores ? { valores: ev.valores } : {}),
          // Y LA PREGUNTA de `preguntar`: la tarjeta destacada del chat nuevo
          // tiene que seguir ahí al recargar (plans/new-chat/).
          ...(ev.pregunta ? { pregunta: ev.pregunta } : {}),
          // Y sus opciones y lo que contestó el dueño dentro del turno (pieza 3
          // de Len 2.5): sin nombrarlos aquí, se ven en vivo y se pierden al recargar.
          ...(ev.preguntas?.length ? { preguntas: ev.preguntas } : {}),
          ...(ev.respuesta ? { respuesta: ev.respuesta } : {}),
          // Y la marca de «cancelada» (alinear con DeepSeek), por lo mismo.
          ...(ev.dismissed ? { dismissed: true as const } : {}),
          // Y LA LISTA DE PROGRESO (spec local 2026-10-15): la tarjeta es su
          // única copia, así que sin esta línea se vería en vivo y no al recargar.
          ...(ev.todos ? { todos: ev.todos.map((t) => ({ content: t.content, status: t.status })) } : {}),
          // Y LO QUE ENTREGÓ `present` (spec local 2026-10-26-len-skills): la tarjeta es su único enlace.
          ...(ev.delivered?.length ? { delivered: ev.delivered.map((f) => ({ ...f })) } : {}),
          // Inline map and places card (`search_places`, spec local 2026-12-02).
          ...(ev.placesMap ? { placesMap: { ...ev.placesMap, places: ev.placesMap.places.map((p) => ({ ...p })) } } : {}),
          // And the pages he looked at, so the chat still shows them after a reload.
          ...(ev.sources?.length ? { sources: ev.sources.map((s) => ({ ...s })) } : {}),
          // Y EL SUBAGENTE que lanzó (spec local 2026-11-01-subagentes-de-len): su tarjeta lo vuelve a encontrar al recargar.
          ...(ev.subagent ? { subagent: { id: ev.subagent.id, preset: ev.subagent.preset } } : {}),
          // And her `ask_len`'s request to Len (spec local 2026-11-16-movil-es-tu-asistente): the phone's card finds it after a reload.
          ...(ev.lenRequest ? { lenRequest: { filaId: ev.lenRequest.filaId, projectId: ev.lenRequest.projectId } } : {}),
          // Y LO QUE VIO LEN: las capturas del paso, que sólo el modelo veía.
          ...(ev.screenshots?.length ? { screenshots: [...ev.screenshots] } : {}),
          // Y EL VISUAL de `show_widget` (spec local 2026-10-16-len-inline-visuals),
          // con el punto del texto donde lo puso Len: lo que lleva escrito AHORA,
          // ya sin lo que descartó un reintento. Su única copia, como la lista.
          ...(ev.widget
            ? {
                widget: { title: ev.widget.title, loadingMessages: [...ev.widget.loadingMessages], code: ev.widget.code },
                textOffset: texto.length,
              }
            : {}),
          // Y EL RECUENTO DE COBERTURA, por la misma razón que los dos de
          // arriba: esta lista es BLANCA, así que un campo que no se nombre aquí
          // se ve en vivo y desaparece al recargar.
          ...(typeof ev.paginasMiradas === "number" && typeof ev.paginasTocadas === "number"
            ? { paginasMiradas: ev.paginasMiradas, paginasTocadas: ev.paginasTocadas }
            : {}),
        });
      } else if (ev.type === "html") cambioDocumento = true;
    },
    get texto() {
      return texto;
    },
    get finalText() {
      return sinceStep.trim() ? sinceStep : beforeStep;
    },
    get afterLastStep() {
      // A step after the last text: nothing was said after it (`sinceStep` still holds the words before it).
      return stepSinceText ? "" : sinceStep;
    },
    tarjetas,
    get cambioDocumento() {
      return cambioDocumento;
    },
    hayAlgo(mutoDurable) {
      return mutoDurable || tarjetas.length > 0 || texto.trim().length > 0;
    },
    fila(o) {
      return {
        id: o.id,
        userText: o.userText,
        assistantReasoning: texto,
        // CORTADO cuando el turno se quedó a medias habiendo cambiado algo: al
        // recargar, el panel lo avisa en el idioma del dueño, y el turno
        // siguiente lo lleva marcado en el historial. Lo que sí se hizo son las
        // tarjetas de `actions`; el porqué, el diario (`toolResults`).
        status: o.corte ? ESTADO_CORTADO : "applied",
        page: o.page,
        actions: tarjetas,
        // The browser's one definition (`laPaginaNoCambio`); the server doesn't track `cambio`.
        noDocChange: laPaginaNoCambio({ huboCambioReal: null, hayDocumentoNuevo: cambioDocumento, mutoDurable: o.mutoDurable }),
        toolResults: o.toolResults,
      };
    },
  };
}
