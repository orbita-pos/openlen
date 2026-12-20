// Transporte de texto en streaming contra Fireworks.
//
// El cliente JSON valida una respuesta completa contra un esquema y el cliente
// de herramientas arma el turno entero antes de devolverlo: ninguno de los dos
// deja ver los tokens según llegan. El Chat SÍ los necesita —el usuario ve la
// página armarse— así que este módulo hace lo único que faltaba: leer el mismo
// SSE compatible con OpenAI y CEDER cada trozo.
//
// Los eventos tienen a propósito la forma que ya consume la ruta del Chat
// (`text_delta` / `usage` / `done`), para que cambiar de proveedor no obligue a
// reescribir cómo se sirve el stream al navegador. Lo único nuevo es
// `reasoning_delta`: DeepSeek manda su pensamiento por un canal aparte
// (`delta.reasoning_content`) en vez de mezclarlo con la respuesta.

// Efecto en la caché: manda los mensajes y las herramientas tal cual se los dan, en su orden; `tool_choice` no entra en el prefijo (la plantilla no lo pinta).

import {
  modelIdForRole,
  reasoningEffortFor,
  roleForOperation,
  type ModelOperation,
} from "../generation/model-policy";
import { providerUsage } from "./fireworks-client";
import { captureRequest } from "./request-capture";
import { admiteEsfuerzo, marcarSinEsfuerzo, rechazoDeEsfuerzo } from "./esfuerzo-no-admitido";
import { codeForInBandError, codeForProviderError, imagesToOffload, retryAfterMs, type ProviderErrorCode } from "./provider-error-code";
import type { InlineImage } from "@/lib/ai-gateway";
import type { ProviderId } from "./providers";
import { presupuestoDeEsfuerzo, resolverEsfuerzo, type EsfuerzoAgente } from "@/lib/agent/esfuerzo";

const FIREWORKS_ENDPOINT = "https://api.fireworks.ai/inference/v1/chat/completions";

export type FireworksStreamEvent =
  | { readonly type: "reasoning_delta"; readonly text: string }
  | { readonly type: "text_delta"; readonly text: string }
  | {
      readonly type: "usage";
      readonly inputTokens: number;
      readonly outputTokens: number;
      readonly cachedTokens: number;
      readonly thinkingTokens: number;
      /** Tokens written to the prompt cache, a subset of `inputTokens`: only Anthropic bills them apart (at 1.25x the
       *  input price). Only the Len-Bench Opus arm sets it (lib/ai/anthropic-stream-client.ts). */
      readonly cacheWriteTokens?: number;
      /** QUIÉN SIRVIÓ la llamada y con qué id de modelo, cuando lo sabe quien eligió el proveedor
       *  (`createRoleStreamClient`). El libro de gasto lo necesita: el coste de una fila se busca por
       *  `proveedor/modelo` (`lib/ai/cost-rates.ts`). Ausente = este cliente a solas, o sea Fireworks. */
      readonly provider?: ProviderId;
      readonly model?: string;
    }
  // Las llamadas a herramienta llegan partidas —el id y el nombre una vez, los
  // argumentos de a pocos caracteres, y ordenadas por índice, nunca por orden de
  // llegada—, así que se ceden ARMADAS al cerrar el turno. El texto sigue
  // saliendo en vivo: el modelo narra primero y actúa después, que es justo lo
  // que hace sentir vivo al Agente.
  // LOS TROZOS DE LOS ARGUMENTOS, en vivo y SÓLO si se piden
  // (`streamToolArgs`): son los «live tool deltas» de DeepSeek, con los que el
  // lienzo pinta un Write mientras se escribe. La llamada armada de abajo sigue
  // saliendo igual: el trozo sólo se enseña, nunca se ejecuta.
  | { readonly type: "function_call_delta"; readonly index: number; readonly name?: string; readonly argsDelta: string }
  | { readonly type: "function_call"; readonly name: string; readonly args: Record<string, unknown> }
  // LA LLAMADA QUE EL TOPE CORTÓ (`length`): no se arma ni se ejecuta, pero se
  // nombra, con el principio de sus argumentos, para que el bucle le diga a
  // Len cuál no corrió. Ver `CUT_ARGS_HEAD_CHARS`.
  | { readonly type: "function_call_cut"; readonly name: string; readonly argsHead: string }
  // Misma forma discriminada que el transporte de Gemini, para que el consumidor
  // los lea con el mismo `switch` y ninguno de los dos necesite un adaptador.
  | { readonly type: "done"; readonly stopReason: FireworksStopReason; readonly servedModel?: string };

export type FireworksStopReason =
  | { readonly kind: "end_turn" }
  | { readonly kind: "max_tokens" }
  | { readonly kind: "cancelled" }
  // `code`: los fallos que el BUCLE del agente sabe reintentar
  // (`lib/agent/retry-policy.ts`, como DeepSeek). Sin código = defecto nuestro.
  | {
      readonly kind: "error";
      readonly error: string;
      readonly code?: ProviderErrorCode;
      /** El estado HTTP cuando el proveedor rechazó la petición (p. ej. 402 = sin
       *  saldo en DeepInfra). Lo lee el cerebro para decidir el respaldo. */
      readonly httpStatus?: number;
      /** El `Retry-After` del proveedor, en ms (`retryAfterMs`). Lo respeta el
       *  bucle, y uno más largo que el techo de espera no se reintenta antes. */
      readonly retryAfterMs?: number;
      /** El cerebro cambió de proveedor: el bucle reintenta el paso con todos sus
       *  reintentos (spec local 2026-10-16-second-provider §3.4). */
      readonly switchedProvider?: true;
      /** With `image_offload_required`: how many more of the oldest images must go (DeepSeek's
       *  `LlmFailure.offloadImages`). The loop drops them for good and repeats the step. */
      readonly offloadImages?: number;
    };

export interface FireworksStreamToolCall {
  readonly id: string;
  readonly name: string;
  readonly argumentsJson: string;
}

export interface FireworksStreamMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
  /** Turno de herramienta: a qué llamada responde. */
  readonly toolCallId?: string;
  /** Turno del asistente: las llamadas que emitió, para poder repetirlo. */
  readonly toolCalls?: readonly FireworksStreamToolCall[];
  /** Turno de usuario: las imágenes que van pegadas a ESTE mensaje. */
  readonly images?: readonly InlineImage[];
  /** Turno del asistente: su razonamiento, que vuelve como `reasoning_content`. */
  readonly reasoning?: string;
}

export interface FireworksStreamRequest {
  readonly messages: readonly FireworksStreamMessage[];
  readonly maxOutputTokens: number;
  readonly temperature: number;
  /** Ausente = el del proveedor. Len lo manda (`lib/agent/brain.ts`). */
  readonly topP?: number;
  readonly requestId: string;
  /** El TRABAJO, no el modelo: la política elige ambos. */
  readonly operation: ModelOperation;
  /** La POSTURA del turno (`lib/agent/esfuerzo.ts`), elegida por el usuario.
   *
   *  `null` NO significa `auto`: significa que este turno NO TIENE postura — el
   *  papel no piensa y la puerta lo dijo. AUSENTE es otra cosa: significa que
   *  esta superficie no pregunta la postura, y entonces manda la TABLA.
   *
   *  🔴 LA MIRA CUALQUIER OPERACIÓN, desde el 2026-09-12. Antes sólo
   *  `agent_turn`, y eso hacía que Crear no pudiera recibir una cantidad
   *  calibrada de pensamiento AUNQUE se la pasaran: su esfuerzo salía siempre
   *  de la tabla, que habla en NOMBRES —y los nombres de Fireworks NO ORDENAN
   *  sobre este modelo (medido: `high` da 22 tokens de razonamiento y `low`
   *  da 145)—. Un experimento que variara el nombre estaría midiendo ruido.
   *
   *  Es la forma que tiene Claude Code, que resuelve la misma
   *  pregunta: su campo `effort` admite un NOMBRE o un ENTERO —la misma
   *  unión—, y una sola postura por sesión que cada ámbito
   *  puede anular. Aquí el nombre lo resuelve a número `presupuestoDeEsfuerzo`.
   *
   *  ⚠️ ES ADITIVO: `agent_turn` se comporta EXACTAMENTE igual que antes, con
   *  postura o sin ella. Lo único nuevo es que una operación distinta que SÍ
   *  traiga postura deja de ser ignorada. */
  readonly esfuerzo?: EsfuerzoAgente | null;
  /** LEN DYNAMIS (`lib/agent/dynamis.ts`) y LEN MINI (`lib/agent/len-mini.ts`):
   *  el esfuerzo como PALABRA de Fireworks, tal cual, en vez del presupuesto que
   *  saca `esfuerzo` (en mini, `low` como presupuesto sería un tope de 25
   *  tokens). Gana sobre `esfuerzo` cuando viene. Si el proveedor rechaza el
   *  campo, la petición se repite sin él como siempre (`esfuerzo-no-admitido.ts`). */
  readonly reasoningEffortWord?: "max" | "low";
  /** Declaraciones en formato OpenAI. Sin herramientas el turno es sólo texto. */
  readonly tools?: readonly Record<string, unknown>[];
  /** `"none"`: las herramientas viajan (el prefijo de la caché es el mismo)
   *  pero no se puede llamar ninguna — el cierre del Agente (A7). Por defecto
   *  `"auto"`. */
  readonly toolChoice?: "auto" | "none";
  /** Ceder `function_call_delta` mientras llegan los argumentos. Sin él, el
   *  cable sale como siempre. */
  readonly streamToolArgs?: boolean;
  /** Píxeles para el ÚLTIMO mensaje de usuario. Sólo los papeles con visión. */
  readonly images?: readonly InlineImage[];
  /** Pide un objeto JSON sin imponer un esquema: el modo estricto de Fireworks
   *  rechaza esquemas válidos —medido—, y quien llama ya valida lo que llega. */
  readonly jsonObject?: boolean;
  /** LA VÍA DE SERVICIO de Fireworks. `standard` (por defecto) o `priority`.
   *
   *  ⚠️ NADIE LO PONE EN PRODUCCION, y es a proposito. Su unico llamador es
   *  `scripts/medir-service-tier.ts`. Aqui va lo que costo averiguar, para que
   *  nadie lo vuelva a averiguar:
   *
   *  1. PRIORITY NO ES VELOCIDAD. Suena a que si, y su propia pagina de precios
   *     invita a leerlo asi. Pero Fireworks lo dice al reves que OpenAI: "On
   *     OpenAI, Priority targets latency; on Fireworks, it reduces overload
   *     rejections during shared-fleet congestion". Es control de ADMISION.
   *  2. MEDIDO el 2026-08-28, 10 pares alternados: +3.9% de ritmo (ruido) y
   *     3 picos de arranque >2s en standard contra 0 en priority. Consistente
   *     con admision, no con velocidad.
   *  3. LO QUE COMPRA, con el numero de Fireworks (0% de 503 contra 0.082%):
   *     a 1.000 usuarios son ~16 rechazos al mes. Los de ESTE cliente los
   *     reintenta el BUCLE del agente (`lib/agent/retry-policy.ts`, como
   *     DeepSeek); `fireworks-client.ts` reintenta los suyos aparte.
   *  4. NO SE PUEDE VERIFICAR. El `usage` de Fireworks no devuelve que via
   *     sirvio — sondeado. Vercel si lo hace a proposito ("a missing value is
   *     an honest signal that you weren't billed at the fast rate"). Cobrar el
   *     25% extra sin esa confirmacion seria cobrar a ciegas.
   *  5. `flex` y `auto` NO EXISTEN en Fireworks aunque el API los acepte: es
   *     compatibilidad con el esquema de OpenAI. Y no hay variante "fast" de
   *     DeepSeek — esa via existe solo para GLM y Kimi.
   *
   *  Se conserva el cable, no la decision: son dos lineas y el dia que Fireworks
   *  lo convierta en latencia de verdad, ya esta puesto. */
  readonly serviceTier?: "standard" | "priority";
}

export interface FireworksStreamClientOptions {
  readonly apiKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchImpl?: typeof fetch;
  readonly endpoint?: string;
  /** EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider): el modelo con
   *  el id de ESE proveedor. Sin él, el de la política para el papel (Fireworks). */
  readonly modelId?: string;
  /** El campo que pega una charla a su caché: `user` en Fireworks,
   *  `prompt_cache_key` en DeepInfra. Por defecto `user`. */
  readonly affinityField?: "user" | "prompt_cache_key";
  /** Cómo viaja la postura. `budget` (Fireworks, por defecto): un número, o
   *  nada en `high`. `word` (DeepInfra): el nivel como palabra — un número le
   *  da 422 y SIN el campo V4.1 Flash no piensa nada (medido el 2026-10-16). */
  readonly effortStyle?: "budget" | "word";
}

/** The objects of one POSTed body (layer 0 of Len 3.1, spec local
 *  2026-10-24-len-3-1-layers-0-1): the telemetry fingerprints WHAT IS SENT, never
 *  the app's own messages — that re-serialization is exactly what breaks a cache. */
export interface WireBody {
  readonly model: string;
  readonly messages: readonly Record<string, unknown>[];
  readonly tools?: readonly Record<string, unknown>[];
  /** No entra en el prefijo (la plantilla no lo pinta): sólo decide si se puede llamar. */
  readonly toolChoice?: "auto" | "none";
  readonly reasoningEffort?: unknown;
}

export interface FireworksStreamClient {
  readonly modelId: string;
  stream(
    request: FireworksStreamRequest,
    opts?: { signal?: AbortSignal; onWireBody?: (body: WireBody) => void },
  ): AsyncIterableIterator<FireworksStreamEvent>;
}

/** Mete las imágenes en el mensaje, ETIQUETADAS cuando son varias.
 *
 *  ─── por qué la etiqueta ──────────────────────────────────────────────────
 *
 *  Con UNA imagen no hace falta nada: es LA imagen, y el texto que la acompaña
 *  ya habla de ella. Con VARIAS, un bloque de texto seguido de N imágenes mudas
 *  no le dice al modelo que son cosas distintas, y lo razonable ante N imágenes
 *  mudas es promediarlas — sacar una dirección visual que no se parece a
 *  ninguna de las que subió el usuario. Ese fallo es la razón por la que este
 *  producto sólo aceptaba una foto.
 *
 *  La solución no la inventamos aquí: es la que documenta Anthropic para su
 *  propia API de visión — «cuando mandes varias imágenes, presenta cada una con
 *  una etiqueta de texto corta (`Image 1:`, `Image 2:`…) para poder referirte a
 *  ellas por su nombre». Intercalar texto e imagen en el array de contenido es
 *  el patrón estándar, y funciona igual en el formato de OpenAI que es el que
 *  habla Fireworks: `content` es una lista de bloques y el ORDEN importa.
 *
 *  Con etiqueta, «la 1 es el logo y la 3 el ambiente» es una frase que el
 *  modelo puede pensar. Sin ella, sólo puede mezclar.
 *
 *  ─── el caso de una sola no cambia ────────────────────────────────────────
 *
 *  Se deja EXACTAMENTE la forma de antes: texto y luego la imagen, sin
 *  etiqueta. No es pereza — es que el camino de una sola imagen es el único que
 *  está medido, y una etiqueta de más ahí sería un cambio de comportamiento sin
 *  medir a cambio de nada. */
function withImages(message: Record<string, unknown>, images: readonly InlineImage[]): Record<string, unknown> {
  const bloque = (image: InlineImage) => ({
    type: "image_url",
    image_url: { url: `data:${image.mimeType};base64,${image.dataBase64}` },
  });
  return {
    ...message,
    content: [
      // Un mensaje que ya lleva sus imágenes llega como lista: se le suman.
      ...(Array.isArray(message.content) ? message.content : [{ type: "text", text: String(message.content ?? "") }]),
      ...(images.length === 1
        ? [bloque(images[0])]
        : images.flatMap((image, i) => [
            // En inglés desde el 2026-10-03, con el resto de lo que lee el
            // modelo. El bloque que las nombra vive en el contexto de Len
            // (`attachedImagesBlock`, lib/agent/context.ts); hasta el
            // 2026-10-06, también en la ruta de Crear.
            { type: "text", text: `Image ${i + 1}:` },
            bloque(image),
          ])),
    ],
  };
}

function wireMessage(message: FireworksStreamMessage): Record<string, unknown> {
  if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  if (message.role !== "assistant") {
    const base = { role: message.role, content: message.content };
    return message.role === "user" && message.images?.length ? withImages(base, message.images) : base;
  }
  return {
    role: "assistant",
    content: message.content,
    // H15 (01/10). DeepSeek lo exige con herramientas y Fireworks avisa de que,
    // sin él, el modelo pierde su razonamiento anterior: la plantilla de V4.1
    // pinta el paso como `<think></think>`. Medido con la sonda del 01/10:
    // Fireworks lo renderiza entero (+57 tokens). Como el arnés de DeepSeek, va
    // en todo asistente que pensó, con llamadas o sin ellas, y si no pensó no
    // hay campo.
    ...(message.reasoning ? { reasoning_content: message.reasoning } : {}),
    ...(message.toolCalls?.length
      ? {
          tool_calls: message.toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.argumentsJson },
          })),
        }
      : {}),
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** `length` es truncamiento, y la ruta ya sabe distinguirlo de un final limpio.
 *  Un stream que terminó sin nombrar jamás su razón NO terminó: decir que sí
 *  entrega media página como si estuviera completa. */
/** Con `finish_reason`. Sin él, el stream se cerró antes de tiempo y lo decide
 *  quien llama (corte a medias o respuesta vacía, ver el final de `stream`). */
function stopReasonFor(finishReason: string): FireworksStopReason {
  if (finishReason === "length") return { kind: "max_tokens" };
  // `tool_calls` es un final limpio: el modelo cerró el turno para que alguien
  // ejecute algo. Tratarlo como error mataría el Agente en su primera acción.
  return { kind: "end_turn" };
}

/** Cuánto del principio de una llamada cortada se le enseña al modelo: lo
 *  justo para la ruta y el arranque del contenido (`{"file_path":…,"content":…`).
 *  El resto ya lo escribió y no corrió; devolvérselo entero le llenaría el
 *  contexto con decenas de miles de tokens que no se van a usar. */
const CUT_ARGS_HEAD_CHARS = 200;

export function createFireworksStreamClient(options: FireworksStreamClientOptions = {}): FireworksStreamClient {
  const env = options.env ?? process.env;
  const apiKey = (options.apiKey ?? env.FIREWORKS_API_KEY)?.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = options.endpoint ?? FIREWORKS_ENDPOINT;
  const affinityField = options.affinityField ?? "user";
  const effortStyle = options.effortStyle ?? "budget";

  return {
    modelId: modelIdForRole("reasoner"),

    async *stream(request, opts = {}) {
      if (!apiKey) {
        yield { type: "done", stopReason: { kind: "error", error: "missing_key" } };
        return;
      }
      const role = roleForOperation(request.operation);

      const modelId = options.modelId ?? modelIdForRole(role);
      // El cuerpo se construye en una funcion porque puede mandarse DOS VECES:
      // si el proveedor rechaza `reasoning_effort`, se repite sin el en vez de
      // tirarle el turno al usuario. Ver `esfuerzo-no-admitido.ts`.
      const cuerpo = (conEsfuerzo: boolean) => {
        const body = {
            model: modelId,
            messages: (() => {
              const wire = request.messages.map(wireMessage);
              if (!request.images?.length) return wire;
              // Al ÚLTIMO mensaje de usuario, que es el que hace la pregunta.
              const at = wire.map((message, index) => (message.role === "user" ? index : -1)).filter((index) => index >= 0).pop();
              if (at === undefined) return wire;
              wire[at] = withImages(wire[at], request.images);
              return wire;
            })(),
            ...(request.jsonObject ? { response_format: { type: "json_object" } } : {}),
            ...(request.tools?.length ? { tools: request.tools, tool_choice: request.toolChoice ?? "auto" } : {}),
            // MANDA LA POSTURA DONDE LA HAY; DONDE NO, LA TABLA. Este cliente
            // es COMPARTIDO —sirve también `page_edit` y
            // `page_write_with_reference`— y una operación que no pregunta la
            // postura sigue leyendo la TABLA de política (`reasoningEffortFor`),
            // que hoy siempre manda `"none"`: quitarles el campo dejaría que el
            // proveedor cayera a su propio defecto por ACCIDENTE — medido en 164
            // tokens de pensamiento donde hoy son 0.
            //
            // 🔴 LA CONDICIÓN ERA `operation === "agent_turn"` y eso era el
            // techo del selector: la postura del usuario no podía llegar a
            // ninguna otra superficie ni pasándosela. `agent_turn` sigue
            // nombrado explícitamente porque NO TIENE FILA en la tabla (a
            // propósito), así que sin él un turno del Agente sin postura pasaría
            // a lanzar donde hoy manda `"none"` — un cambio de comportamiento
            // que este ensanche no quiere. Aditivo, no reescrito.
            ...(!conEsfuerzo
              ? {}
              : // Len Dynamis: la palabra, tal cual (ver `reasoningEffortWord`).
                request.reasoningEffortWord
              ? { reasoning_effort: request.reasoningEffortWord }
              : request.esfuerzo !== undefined || request.operation === "agent_turn" || request.operation === "odyssey_turn"
              ? (() => {
                  // CON POSTURA va lo que diga `presupuestoDeEsfuerzo`: un
                  // número, o NADA en el nivel por defecto —el
                  // `{type:"adaptive"}` de Claude Code: el modelo decide cuánto
                  // piensa (H5, 2026-09-26; el porqué, en `esfuerzo.ts`)—.
                  //
                  // 🔴 Y `null` NO cae a `auto`. `null` es la puerta de
                  // `esfuerzoDisponible` diciendo que este papel NO PIENSA, y
                  // ahí `auto` le dejaría pensar justo al modelo que declaró no
                  // tenerlo. Tampoco se omite: sin campo el proveedor piensa por
                  // su cuenta. Se manda `"none"`, que es apagarlo A PROPÓSITO.
                  if (request.esfuerzo == null) return { reasoning_effort: "none" };
                  // En DeepInfra el nivel va como PALABRA (un número da 422). Sí
                  // recorta: medido el 17/10 con un encargo que pide pensar,
                  // `low` ~2.900 tokens frente a ~4.900 de `high` (lo del 16/10,
                  // una llamada por nivel, era ruido).
                  if (effortStyle === "word") return { reasoning_effort: resolverEsfuerzo(request.esfuerzo) };
                  const presupuesto = presupuestoDeEsfuerzo(request.esfuerzo, request.maxOutputTokens);
                  return presupuesto === undefined ? {} : { reasoning_effort: presupuesto };
                })()
              : { reasoning_effort: reasoningEffortFor(role, request.operation) }),
            temperature: request.temperature,
            ...(request.topP !== undefined ? { top_p: request.topP } : {}),
            max_tokens: request.maxOutputTokens,
            // Sólo se manda cuando NO es el defecto: un `service_tier:
            // "standard"` explícito es ruido en el cable y una diferencia más
            // que puede desviar la caché de prompt.
            ...(request.serviceTier === "priority" ? { service_tier: "priority" } : {}),
            [affinityField]: request.requestId,
            stream: true,
            stream_options: { include_usage: true },
        };
        // La capa 0: los MISMOS objetos que se serializan abajo. Un receptor que
        // falla nunca toca la llamada.
        if (opts.onWireBody) {
          try {
            opts.onWireBody({
              model: body.model,
              messages: body.messages,
              ...(request.tools?.length ? { tools: request.tools, toolChoice: request.toolChoice ?? "auto" } : {}),
              ...("reasoning_effort" in body ? { reasoningEffort: (body as { reasoning_effort?: unknown }).reasoning_effort } : {}),
            });
          } catch {
            // El cuerpo sale igual.
          }
        }
        // Y la captura entera, sólo en desarrollo (`request-capture.ts`).
        captureRequest(request.requestId, body);
        return JSON.stringify(body);
      };

      const pedir = (conEsfuerzo: boolean) =>
        fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: cuerpo(conEsfuerzo),
          ...(opts.signal ? { signal: opts.signal } : {}),
        });

      let response: Response;
      try {
        // Un modelo que YA dijo que no admite el campo no vuelve a recibirlo:
        // es la mitad de la red que evita pagar un 400 por turno.
        response = await pedir(admiteEsfuerzo(modelId));
      } catch (error) {
        const aborted = opts.signal?.aborted === true;
        yield {
          type: "done",
          stopReason: aborted
            ? { kind: "cancelled" }
            : { kind: "error", error: String(error instanceof Error ? error.message : error), code: "transport" },
        };
        return;
      }

      if (!response.ok || !response.body) {
        // El cuerpo del error trae la razón real (clave inválida, modelo
        // desconocido, límite). Tirarlo deja "algo falló" y una hora perdida.
        let crudo = "";
        try { crudo = await response.text(); } catch { /* sin cuerpo */ }

        // 🔴 LA DEGRADACIÓN SILENCIOSA, que es lo que hace Claude Code. Si el
        // rechazo es por `reasoning_effort`, se repite la petición SIN el campo
        // antes de darse por vencido: el turno del usuario no puede morir
        // porque un modelo no acepte un parámetro de afinado.
        //
        // 🔴 SALVO EN EL DIALECTO DE LA PALABRA (DeepInfra): sin el campo, ese
        // modelo NO PIENSA (medido el 2026-10-16), y marcarlo dejaría a Len sin
        // pensar el resto del proceso. El rechazo sale como error, con su
        // estado, y el cerebro pasa el turno al respaldo.
        const clase = effortStyle === "word" ? null : rechazoDeEsfuerzo(crudo);
        if (clase && admiteEsfuerzo(modelId)) {
          // Sólo se marca el modelo cuando el rechazo es de CAPACIDAD. Si el
          // valor era inválido el defecto es NUESTRO, y marcarlo lo escondería
          // dejando al papel sin pensamiento para el resto del proceso.
          if (clase === "capacidad") marcarSinEsfuerzo(modelId);
          else {
            // eslint-disable-next-line no-console
            console.error(`[esfuerzo] ${modelId} rechazó el VALOR — esto es un defecto nuestro: ${crudo.slice(0, 200)}`);
          }
          try {
            response = await pedir(false);
          } catch (error) {
            yield { type: "done", stopReason: { kind: "error", error: String(error instanceof Error ? error.message : error), code: "transport" } };
            return;
          }
          if (!response.ok || !response.body) {
            let cuerpo = "";
            try { cuerpo = await response.text(); } catch { /* sin cuerpo */ }
            const reintento = `http_${response.status}${cuerpo ? `: ${cuerpo.slice(0, 300)}` : ""}`;
            const code = codeForProviderError(response.status, cuerpo);
            const espera = retryAfterMs(response.headers.get("retry-after"));
            const sobran = code === "image_offload_required" ? imagesToOffload(cuerpo) : undefined;
            yield { type: "done", stopReason: { kind: "error", error: reintento, httpStatus: response.status, ...(code ? { code } : {}), ...(espera ? { retryAfterMs: espera } : {}), ...(sobran ? { offloadImages: sobran } : {}) } };
            return;
          }
        } else {
          const code = codeForProviderError(response.status, crudo);
          const espera = retryAfterMs(response.headers.get("retry-after"));
          yield {
            type: "done",
            stopReason: {
              kind: "error",
              error: `http_${response.status}${crudo ? `: ${crudo.slice(0, 300)}` : ""}`,
              httpStatus: response.status,
              ...(code ? { code } : {}),
              ...(espera ? { retryAfterMs: espera } : {}),
              ...(code === "image_offload_required" ? { offloadImages: imagesToOffload(crudo) } : {}),
            },
          };
          return;
        }
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let finishReason: string | null = null;
      let usageEnvelope: unknown = null;
      const pendingCalls = new Map<number, { id?: string; name?: string; args: string }>();
      let buffer = "";
      let cancelled = false;
      /** Llegó ALGO de la respuesta (texto, pensamiento o una llamada). Decide,
       *  si el stream se cierra sin `finish_reason`, entre un corte a medias
       *  («transport») y una respuesta vacía («empty_response»), como DeepSeek. */
      let algoLlego = false;

      // Un generador puede abandonarse a media lectura (el consumidor hace
      // `break`): sin esto el socket de arriba se queda abierto.
      let servedModel: string | undefined;
      try {
        outer: for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          for (let newline = buffer.indexOf("\n"); newline !== -1; newline = buffer.indexOf("\n")) {
            const line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice("data:".length).trim();
            if (data === "" || data === "[DONE]") continue;
            let parsed: unknown;
            try { parsed = JSON.parse(data); } catch { continue; }
            // El modelo que de verdad respondió, si el proveedor lo dice (capa 0).
            const servido = record(parsed)?.model;
            if (typeof servido === "string" && servido) servedModel = servido;
            const root = record(parsed);
            if (!root) continue;
            // UN ERROR DENTRO DEL STREAM (`data: {"error": …}`): el proveedor
            // falló a media respuesta. Se corta aquí, con su mensaje real y su
            // código, para que el bucle lo reintente (antes se ignoraba y salía
            // como «stream ended without a finish reason», sin código).
            const inBandError = record(root.error);
            if (inBandError) {
              const message = typeof inBandError.message === "string" ? inBandError.message : JSON.stringify(inBandError);
              const code = codeForInBandError(inBandError);
              const sobran = code === "image_offload_required" ? imagesToOffload(message) : undefined;
              yield { type: "done", stopReason: { kind: "error", error: `in_stream_error: ${message.slice(0, 300)}`, ...(code ? { code } : {}), ...(sobran ? { offloadImages: sobran } : {}) } };
              return;
            }
            if (record(root.usage)) usageEnvelope = root;
            const choice = record((root.choices as unknown[] | undefined)?.[0]);
            if (!choice) continue;
            if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
            const delta = record(choice.delta);
            if (!delta) continue;
            if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
              algoLlego = true;
              yield { type: "reasoning_delta", text: delta.reasoning_content };
            }
            if (typeof delta.content === "string" && delta.content.length > 0) {
              algoLlego = true;
              yield { type: "text_delta", text: delta.content };
            }
            for (const entry of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
              const call = record(entry);
              if (!call) continue;
              algoLlego = true;
              const index = typeof call.index === "number" && Number.isInteger(call.index) ? call.index : pendingCalls.size;
              const previous = pendingCalls.get(index) ?? { args: "" };
              const fn = record(call.function);
              pendingCalls.set(index, {
                ...(typeof call.id === "string" && call.id ? { id: call.id } : previous.id ? { id: previous.id } : {}),
                ...(typeof fn?.name === "string" && fn.name ? { name: fn.name } : previous.name ? { name: previous.name } : {}),
                args: previous.args + (typeof fn?.arguments === "string" ? fn.arguments : ""),
              });
              const trozo = typeof fn?.arguments === "string" ? fn.arguments : "";
              if (request.streamToolArgs && trozo.length > 0) {
                const nombre = pendingCalls.get(index)?.name;
                yield { type: "function_call_delta", index, ...(nombre ? { name: nombre } : {}), argsDelta: trozo };
              }
            }
            if (opts.signal?.aborted) { cancelled = true; break outer; }
          }
        }
      } catch (error) {
        if (opts.signal?.aborted) cancelled = true;
        else {
          yield { type: "done", stopReason: { kind: "error", error: String(error instanceof Error ? error.message : error), code: "transport" } };
          return;
        }
      } finally {
        void reader.cancel().catch(() => undefined);
      }

      // EL ■ NO ARMA NADA, como DeepSeek: un turno cancelado a mitad del stream
      // conserva lo dicho y sus llamadas sin despachar no existen
      // (`assistant/message` con `interrupted: true`). Armar aquí los
      // argumentos a medias de un Write daba «tool arguments were not JSON» —un
      // error del modelo— y el chat decía «El modelo tuvo un problema».
      // Y LO MISMO SI EL STREAM NO TERMINÓ: sin `finish_reason` (la red lo
      // cortó) no se arma nada y sale como corte de transporte, que el bucle
      // reintenta; con `length` (el tope de salida) la llamada que quedó a
      // medias no existe y sale como `max_tokens`. Armarla antes de mirar cómo
      // terminó convertía un corte en «tool arguments were not JSON» —un
      // turno real murió así con 16.738 caracteres de página cortados dentro de
      // un <path> (ensayo de caja, 06/10)—.
      // Argumentos que no son JSON no son una llamada: ejecutarlos a medias es
      // peor que no ejecutarlos.
      const armar = !cancelled && finishReason !== null;
      for (const [, call] of armar ? [...pendingCalls.entries()].sort(([left], [right]) => left - right) : []) {
        if (!call.name) continue;
        let args: unknown;
        try { args = call.args.trim() === "" ? {} : JSON.parse(call.args); } catch {
          if (finishReason === "length") {
            yield { type: "function_call_cut", name: call.name, argsHead: call.args.slice(0, CUT_ARGS_HEAD_CHARS) };
            continue;
          }
          yield { type: "done", stopReason: { kind: "error", error: `tool arguments were not JSON: ${call.name}` } };
          return;
        }
        const parsed = record(args);
        if (!parsed) {
          yield { type: "done", stopReason: { kind: "error", error: `tool arguments were not an object: ${call.name}` } };
          return;
        }
        yield { type: "function_call", name: call.name, args: parsed };
      }

      const usage = providerUsage(usageEnvelope);
      if (usage) {
        yield {
          type: "usage",
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          cachedTokens: usage.cachedTokens,
          thinkingTokens: usage.thinkingTokens,
        };
      }
      yield {
        type: "done",
        ...(servedModel ? { servedModel } : {}),
        stopReason: cancelled
          ? { kind: "cancelled" }
          : finishReason === null
            // Sin `finish_reason` el stream se cerró antes de tiempo: a medias
            // si algo llegó, vacío si no. Los dos son reintentables (DeepSeek:
            // TRANSPORT / EMPTY_RESPONSE); lo del intento lo retira el bucle.
            ? { kind: "error", error: "stream ended without a finish reason", code: algoLlego ? "transport" : "empty_response" }
            : stopReasonFor(finishReason),
      };
    },
  };
}
