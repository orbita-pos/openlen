// TypeScript shim over the Rust `@openlen/ai-gateway` napi-rs binding.
//
// Why this file exists: the napi crate emits a JS-friendly but
// "flat-tagged" shape for `StreamEvent` — every field optional, a
// `type` string discriminating which fields are populated. The shape
// is mechanical (one field per Rust enum variant payload) and not
// what JS callers actually want to write. This wrapper narrows that
// raw shape into a proper TypeScript discriminated union so callers
// pattern-match cleanly:
//
//   for await (const event of provider.stream(req, { signal })) {
//     if (event.type === "text_delta") process.stdout.write(event.text)
//     if (event.type === "usage")      console.log("tokens:", event)
//     if (event.type === "done")       console.log("reason:", event.stopReason)
//   }
//
// Build prerequisite: `cd crates/ai-gateway && npm run build` must have
// produced `index.js` + `index.d.ts` for this module to type-check.
//
// Thinking-budget gotcha (Gemini 2.5 Flash, observed F3 S1 post-fix):
// Flash applies an internal "thinking budget" before emitting the
// first user-visible token. For trivial prompts (e.g. `"hi"`) and a
// stingy `maxOutputTokens` (≤ 128), the model can spend the entire
// budget thinking and emit zero output tokens — the stream ends with
// `usage` + `done { kind: 'max_tokens' }` but no `text_delta` events.
// Pass `maxOutputTokens >= 256` for prompts of any length to ensure
// at least a few output tokens land in the budget. See
// docs/rust-f3-session1-handoff.md for the original incident.


// ─── Public types ──────────────────────────────────────────────────────────

import type { ProviderErrorCode } from "@/lib/ai/provider-error-code";
import type { ProviderId } from "@/lib/ai/providers";

export type Role = "system" | "user" | "assistant";

export interface FunctionCall {
  name: string;
  args: Record<string, unknown>;
  // ⚰️ Aquí vivía `thoughtSignature`, la firma de pensamiento de Gemini 3 que
  // había que devolver tal cual (`27d88e0f`). Sin emisor desde el paso a
  // DeepSeek (`942bf678`, 28/08); lo pensado vuelve ahora por `Message.reasoning`
  // (H15, 01/10).
}

export interface FunctionResponse {
  name: string;
  response: Record<string, unknown>;
}

export interface Message {
  role: Role;
  content: string;
  /** Assistant turn: tool calls que el modelo emitió (protocolo FC). */
  functionCalls?: FunctionCall[];
  /** User turn: resultados de herramientas de vuelta al modelo. */
  functionResponses?: FunctionResponse[];
  /** Las imágenes pegadas a ESTE mensaje (sólo de usuario) — la foto que el
   *  dueño adjuntó. Viajan con él en cada llamada, como una imagen pegada en
   *  Claude Code. Nunca se guardan: la transcripción sólo guarda texto. */
  images?: readonly InlineImage[];
  /** Tool-result screenshots (lib/agent/screenshots-in-context.ts): the stored addresses of `images`, in order.
   *  What a turn's row keeps of them — never the pixels —, so a later turn can send the same pictures again. */
  screenshots?: readonly string[];
  /** How many screenshots this message had before they were dropped from the conversation; they never come back. */
  screenshotsDropped?: number;
  /** An in-history system prompt as it is SAVED with a turn's row (lib/agent/plan-mode.ts): which prompt it
   *  was, never its text — the text is rebuilt from the turn's own message 0 when the history is. Only on a
   *  `role: "system"` message that is not the first. */
  systemUpdate?: "plan" | "default";
  /** A user message that announced custom agent types (lib/agent/subagents/agent-listing.ts, as in
   *  Claude Code): which ones it added and removed. Saved with the row and folded from the conversation,
   *  never sent: the model reads `content`. */
  agentListing?: { readonly added: readonly string[]; readonly removed: readonly string[] };
  /** A user message that announced the tools of the person's connectors (lib/mcp-connectors/tools-delta.ts): which
   *  ones it added and removed. Saved with the row and folded from the conversation, never sent: the model reads
   *  `content`. */
  connectorTools?: { readonly added: readonly string[]; readonly removed: readonly string[] };
  /** Asistente: lo que el modelo PENSÓ en ese paso, entero y tal cual llegó.
   *  Vuelve al modelo en los pasos siguientes del turno (H15, como el arnés de
   *  DeepSeek); al dueño no se le enseña, y no se guarda en la base. */
  reasoning?: string;
}

/** A reference image attached to a request. Rendered as a native Gemini
 *  `inlineData` part on the last user content (Quality S2). The native API
 *  can't fetch remote URLs, so callers pass base64 bytes (no `data:`
 *  prefix). */
export interface InlineImage {
  mimeType: string;
  dataBase64: string;
}

export interface StreamRequest {
  model: string;
  messages: Message[];
  /** Gemini 2.5 Flash: keep `>= 256` for any prompt to avoid empty
   *  output due to thinking-budget consumption (see file header). */
  maxOutputTokens?: number;
  /** Range 0.0–2.0; passed verbatim to Gemini. */
  temperature?: number;
  /** Reference images attached to the LAST user message. Empty/omitted for
   *  the text-only path. */
  images?: readonly InlineImage[];
  // ⚰️ AQUI VIVIAN `responseMimeType` y `responseSchema`, y se van por la misma
  // razon que se borro el crate: no los lee nadie.
  //
  // Eran los controles nativos de Gemini —«sent verbatim as
  // generationConfig.responseSchema», decia su propia documentacion— y el
  // transporte que los estrenó se fue el 2026-08-28. El adaptador de Fireworks
  // (`lib/ai/fireworks-as-stream-provider.ts`) NO los reenvia, y su cabecera
  // dice por que, medido: «el modo estricto de Fireworks rechaza esquemas
  // validos». En el lado Rust tampoco existen: ni un `.rs` del repo los nombra.
  //
  // 🔴 EL TIPO ERA EL QUE LOS MANTENIA VIVOS. Mientras los ofreciera, cada
  // superficie nueva los ponia de buena fe y se quedaba creyendo que su salida
  // estaba sujeta por un esquema. Llego a pasar en cuatro sitios a la vez —los
  // ojos del Agente, el traductor de publicacion, el asistente del sitio y un
  // import huerfano en un eval—, y en el traductor costo caro: el contrato de
  // salida se perdio con el esquema, nadie lo puso en el prompt, y esa funcion
  // NO tradujo nunca una pagina en produccion.
  //
  // COMO SE PIDE JSON HOY: `jsonObject` en la construccion del proveedor, que
  // es lo unico que el adaptador lee y lo unico que llega al cable
  // (`response_format: { type: "json_object" }`). La FORMA de la respuesta se
  // declara en el prompt y la hace cumplir el parser de cada llamador.
  //
  // Si algun dia vuelve un transporte con esquema estricto, esto son dos
  // lineas — pero que vuelvan con un adaptador que de verdad las lea.
  //
  // ⚰️ Y AQUI VIVIAN `thinkingBudget`, `tools` y `toolMode`, de la misma
  // herencia y retirados el 2026-09-10 por la misma razon. MEDIDO antes de
  // tocar nada: los dos unicos llamadores del tipo —`lib/agent/verify.ts`, dos
  // llamadas, y `lib/agent/redesign.ts`, una— no pasaban ninguno de los tres, y
  // el adaptador (`lib/ai/fireworks-as-stream-provider.ts`) construye
  // exactamente `messages`, `images`, `jsonObject`, `maxOutputTokens`,
  // `temperature`, `requestId` y `operation`: ninguno de los tres llegaba al
  // cable. En el lado Rust tampoco existen.
  //
  // 🔴 LA TRAMPA, por si vuelve la tentacion de «reponerlos para el Agente»: el
  // tool-calling del Agente es REAL, pero va por OTRO tipo —
  // `FireworksStreamRequest.tools`, en `lib/ai/fireworks-stream-client.ts`, en
  // formato OpenAI—, no por estos, que eran el subconjunto de Gemini con los
  // `type` en MAYUSCULAS. Y «apagar las herramientas» no se pide con un modo:
  // `brain.ts` OMITE la clave (`withTools ? { tools: wireTools } : {}`), que es
  // exactamente lo que hace `closeOut`.
}

export type StreamEvent =
  | { type: "start"; id: string }
  | { type: "text_delta"; text: string }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      /** Gemini 2.5+ implicit caching (on by default): the subset of
       *  `inputTokens` that hit the cache this turn, billed at a 90%
       *  discount automatically on Google's invoice. `0` when the turn
       *  had no cache hit. */
      cachedTokens: number;
      /** Provider-reported internal reasoning tokens; `0` when absent. */
      thinkingTokens: number;
      /** Who served the call and the model id there, when the client chose the provider
       *  (`lib/ai/role-stream-client.ts`); absent = Fireworks. The spend ledger prices a row by it. */
      provider?: ProviderId;
      model?: string;
    }
  | { type: "done"; stopReason: StopReason }
  /** Lo que el modelo pensó en esta respuesta, ENTERO y en un solo evento
   *  (`asAgentStream` junta los trozos). El loop lo devuelve al modelo con el
   *  mensaje del asistente (H15) y nunca se lo emite al dueño. */
  | { type: "reasoning"; text: string }
  /** Un trozo de los argumentos de una llamada, en vivo (`streamToolArgs`).
   *  Sólo se ENSEÑA (`lib/agent/write-preview.ts`); se ejecuta la armada. */
  | { type: "function_call_delta"; index: number; name?: string; argsDelta: string }
  | {
      type: "function_call";
      name: string;
      args: Record<string, unknown>;
    }
  /** Una llamada que el tope de salida cortó a mitad de sus argumentos
   *  (`finish_reason: "length"`). No es una llamada —nunca se ejecuta—: va
   *  para que el bucle le diga al modelo CUÁL no corrió (`argsHead`, su
   *  principio, acotado) y siga en piezas más pequeñas. */
  | { type: "function_call_cut"; name: string; argsHead: string };

export type StopReason =
  | { kind: "end_turn" }
  | { kind: "max_tokens" }
  | { kind: "cancelled" }
  // `code`: lo pone el cliente de Fireworks; el bucle del agente reintenta los
  // que sabe (`lib/agent/retry-policy.ts`). Ver `lib/ai/provider-error-code.ts`.
  // `switchedProvider`: el cerebro pasó al proveedor de respaldo y el bucle
  // repite el paso allí, con sus reintentos completos (spec local
  // 2026-10-16-second-provider). `httpStatus`: el del proveedor, si lo hubo.
  // `offloadImages`: con `image_offload_required`, cuántas imágenes viejas sobran.
  | { kind: "error"; error: string; code?: ProviderErrorCode; httpStatus?: number; retryAfterMs?: number; switchedProvider?: true; offloadImages?: number };

export type GatewayErrorKind =
  | "api"
  | "network"
  | "cancelled"
  | "invalid_response"
  | "rate_limited"
  | "auth";

export class GatewayError extends Error {
  constructor(
    public readonly kind: GatewayErrorKind,
    public readonly retryable: boolean,
    message: string,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

export interface StreamOptions {
  /** Abort the stream from JS. The signal is wired to the inner
   *  Rust `CancellationToken`; aborting it tears down the upstream
   *  socket inside the documented < 500 ms SLA. Mid-stream cancel
   *  yields a terminal `{ type: 'done', stopReason: { kind: 'cancelled' }}`
   *  event; pre-flight cancel yields the same shape (the binding
   *  synthesises it). */
  signal?: AbortSignal;
}

// ─── AQUI VIVIA EL PUENTE A RUST ───────────────────────────────────────────
//
// Este fichero era la envoltura TypeScript del binding napi-rs
// `@openlen/ai-gateway`: una clase `GeminiProvider` de ~200 lineas sobre el
// transporte SSE de Gemini escrito en Rust, mas `estimateTokens`.
//
// El 2026-08-28 salio Gemini del repo y con el la clase. Lo unico que quedaba
// bajando al crate era `estimateTokens`, y resulto que NO LO LLAMABA NADIE —
// se exportaba y nada mas. O sea que 3.497 lineas de Rust, un binding napi y
// un `.node` que el despliegue reconstruye en la caja existian para servir
// `Math.ceil(chars / 4)`, muerto.
//
// El crate entero se borro. Este fichero se queda como lo que de verdad es
// hoy: los TIPOS del protocolo de streaming —`Message`, `InlineImage`,
// `StreamEvent`, `StreamRequest`— y `GatewayError`. Los adaptadores de
// Fireworks los hablan, asi que el contrato sigue vivo aunque el transporte
// que lo estreno ya no este.
//
// Si vuelve a hacer falta estimar tokens antes de llamar: eran cuatro lineas,
// y `[...texto].length` (escalares Unicode) en vez de `.length` (unidades
// UTF-16) era la unica sutileza — un emoji contaba doble.
