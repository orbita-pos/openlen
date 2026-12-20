import { describe, expect, it, vi } from "vitest";

import { createFireworksStreamClient, type FireworksStreamEvent } from "./fireworks-stream-client";
import { NIVEL_POR_DEFECTO, presupuestoDeEsfuerzo } from "@/lib/agent/esfuerzo";
import { olvidarModelosSinEsfuerzo } from "./esfuerzo-no-admitido";

const REQUEST = {
  messages: [{ role: "system" as const, content: "eres un editor" }, { role: "user" as const, content: "haz el hero azul" }],
  maxOutputTokens: 4096,
  temperature: 0.8,
  requestId: "project-1",
  operation: "page_edit" as const,
};

const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`;
const usageChunk = (input: number, output: number, reasoning = 0) =>
  `data: ${JSON.stringify({
    choices: [],
    usage: {
      prompt_tokens: input, completion_tokens: output, total_tokens: input + output,
      completion_tokens_details: { reasoning_tokens: reasoning },
    },
  })}\n\n`;

function client(body: string, init: ResponseInit = {}) {
  const fetchImpl = vi.fn(async () => new Response(body, { status: 200, ...init }));
  return {
    fetchImpl,
    client: createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch }),
  };
}

async function drain(events: AsyncIterableIterator<FireworksStreamEvent>): Promise<FireworksStreamEvent[]> {
  const out: FireworksStreamEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe("transporte de texto en streaming", () => {
  it("cede cada trozo en vez de esperar el turno entero", async () => {
    const { client: c } = client(
      chunk({ content: "pensando…" }) + chunk({ content: "---HTML---" }) + chunk({ content: "<edits>" }, "stop")
      + usageChunk(100, 20) + "data: [DONE]\n\n",
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text))
      .toEqual(["pensando…", "---HTML---", "<edits>"]);
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "end_turn" } });
  });

  it("separa el pensamiento del modelo de su respuesta", async () => {
    const { client: c } = client(
      chunk({ reasoning_content: "el hero usa --accent" }) + chunk({ content: "<edits>" }, "stop") + "data: [DONE]\n\n",
    );
    const events = await drain(c.stream(REQUEST));
    expect(events[0]).toEqual({ type: "reasoning_delta", text: "el hero usa --accent" });
    expect(events[1]).toEqual({ type: "text_delta", text: "<edits>" });
  });

  it("reporta el gasto que el proveedor midió", async () => {
    const { client: c } = client(chunk({ content: "x" }, "stop") + usageChunk(1000, 300, 120) + "data: [DONE]\n\n");
    const events = await drain(c.stream(REQUEST));
    expect(events).toContainEqual({ type: "usage", inputTokens: 1000, outputTokens: 300, cachedTokens: 0, thinkingTokens: 120 });
  });

  it("distingue una respuesta truncada de una completa", async () => {
    const { client: c } = client(chunk({ content: "<!doctype html>" }, "length") + "data: [DONE]\n\n");
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "max_tokens" } });
  });

  it("un stream que nunca dijo por qué terminó NO terminó", async () => {
    // Decir que sí entrega media página como si estuviera completa.
    const { client: c } = client(chunk({ content: "<!doctype html><html>" }));
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error" } });
  });

  it("conserva la razón real cuando el proveedor rechaza la petición", async () => {
    const fetchImpl = vi.fn(async () => new Response("model not found", { status: 404 }));
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", error: expect.stringContaining("model not found") } });
  });

  it("sin clave no llama a nadie", async () => {
    const fetchImpl = vi.fn();
    const c = createFireworksStreamClient({ apiKey: "  ", env: {}, fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(events).toEqual([{ type: "done", stopReason: { kind: "error", error: "missing_key" } }]);
  });

  it("top_p va en el cable sólo cuando quien llama lo pide (si no, el del proveedor)", async () => {
    const con = client(chunk({ content: "x" }, "stop"));
    await drain(con.client.stream({ ...REQUEST, topP: 1 }));
    expect(JSON.parse((con.fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body).top_p).toBe(1);
    const sin = client(chunk({ content: "x" }, "stop"));
    await drain(sin.client.stream(REQUEST));
    expect("top_p" in JSON.parse((sin.fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toBe(false);
  });

  it("el modelo y el esfuerzo salen de la política, no de quien llama", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream(REQUEST));
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.model).toContain("deepseek");
    expect(body.reasoning_effort).toBe("none");
    expect(body.stream).toBe(true);
    expect(body.max_tokens).toBe(4096);
    // La petición no puede nombrar un modelo: si pudiera, la tabla dejaría de
    // ser el único sitio donde se cambia de proveedor.
    expect(Object.keys(REQUEST)).not.toContain("model");
  });

  it("arma las llamadas a herramienta partidas en trozos", async () => {
    // Llegan por índice, no por orden de llegada, y los argumentos de a pocos
    // caracteres: leerlos ingenuamente parte el JSON a la mitad.
    const { client: c } = client(
      chunk({ content: "Voy a activar reservas." })
      + chunk({ tool_calls: [{ index: 0, id: "call_1", function: { name: "toggle_module", arguments: '{"mod' } }] })
      + chunk({ tool_calls: [{ index: 0, function: { arguments: 'ulo":"bookings"}' } }] }, "tool_calls"),
    );
    const events = await drain(c.stream({ ...REQUEST, tools: [{ type: "function", function: { name: "toggle_module" } }] }));
    // El texto sale EN VIVO y la llamada al cerrar el turno: el Agente narra y
    // luego actúa, que es lo que lo hace sentir vivo.
    expect(events[0]).toEqual({ type: "text_delta", text: "Voy a activar reservas." });
    expect(events[1]).toEqual({ type: "function_call", name: "toggle_module", args: { modulo: "bookings" } });
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "end_turn" } });
  });

  it("conserva el orden de varias llamadas en un turno", async () => {
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 1, id: "b", function: { name: "publish", arguments: "{}" } }] })
      + chunk({ tool_calls: [{ index: 0, id: "a", function: { name: "leer_estado", arguments: "{}" } }] }, "tool_calls"),
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.filter((e) => e.type === "function_call").map((e) => (e as { name: string }).name))
      .toEqual(["leer_estado", "publish"]);
  });

  it("no ejecuta a medias una llamada cuyos argumentos no son JSON", async () => {
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 0, id: "a", function: { name: "editar_pagina", arguments: '{"edits":' } }] }, "tool_calls"),
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.some((e) => e.type === "function_call")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error" } });
  });

  it("manda las herramientas y los turnos de herramienta en el formato del cable", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({
      ...REQUEST,
      tools: [{ type: "function", function: { name: "leer_estado" } }],
      messages: [
        { role: "user", content: "activa reservas" },
        { role: "assistant", content: "", toolCalls: [{ id: "a", name: "leer_estado", argumentsJson: "{}" }] },
        { role: "tool", content: '{"ok":true}', toolCallId: "a" },
      ],
    }));
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.tool_choice).toBe("auto");
    expect(body.messages[1]).toMatchObject({ role: "assistant", tool_calls: [{ id: "a", type: "function", function: { name: "leer_estado", arguments: "{}" } }] });
    expect(body.messages[2]).toEqual({ role: "tool", tool_call_id: "a", content: '{"ok":true}' });
  });

  // A7 (25/10): el cierre del Agente manda las herramientas sin poder llamarlas, para compartir el prefijo.
  it("con toolChoice none, las herramientas viajan y no se puede llamar ninguna", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    const tools = [{ type: "function", function: { name: "leer_estado" } }];
    await drain(c.stream({ ...REQUEST, tools, toolChoice: "none" }));
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.tools).toEqual(tools);
    expect(body.tool_choice).toBe("none");
  });

  // 🔴 H15 (01/10): como el arnés de DeepSeek (`serializeAssistant`, nota
  // `2026-08-19-deepseek-reasoning-passback-every-turn`): el asistente que pensó
  // lleva su `reasoning_content`, haya llamado herramientas o no; el que no
  // pensó no lleva el campo. Sin él, Fireworks le pinta `<think></think>`.
  it("🔴 el asistente que pensó lleva su reasoning_content; el que no, ningún campo", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({
      ...REQUEST,
      tools: [{ type: "function", function: { name: "leer_estado" } }],
      messages: [
        { role: "user", content: "activa reservas" },
        { role: "assistant", content: "", reasoning: "leo primero", toolCalls: [{ id: "a", name: "leer_estado", argumentsJson: "{}" }] },
        { role: "tool", content: '{"ok":true}', toolCallId: "a" },
        { role: "assistant", content: "¿cuál?", reasoning: "falta saber cuál" },
        { role: "user", content: "la primera" },
        { role: "assistant", content: "hecho", reasoning: "" },
      ],
    }));
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.messages[1]).toMatchObject({ role: "assistant", reasoning_content: "leo primero" });
    expect(body.messages[3]).toEqual({ role: "assistant", content: "¿cuál?", reasoning_content: "falta saber cuál" });
    expect(body.messages[5]).toEqual({ role: "assistant", content: "hecho" });
    expect(body.messages[0]).not.toHaveProperty("reasoning_content");
    expect(body.messages[2]).not.toHaveProperty("reasoning_content");
  });

  // 🔴 H5 (2026-09-26): el defecto ya no ata. El 100 que viajaba aquí daba p50
  // 100 y máximo 113 en los 1.473 pasos del control de Len-Bench. Claude Code
  // manda `{type:"adaptive"}`: el modelo decide cuánto pensar.
  it("🔴 `auto` NO manda reasoning_effort: el modelo decide cuánto pensar", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "auto" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado).not.toHaveProperty("reasoning_effort");
    expect(presupuestoDeEsfuerzo(NIVEL_POR_DEFECTO, REQUEST.maxOutputTokens)).toBeUndefined();
  });

  it("un nivel explícito manda un NÚMERO, no el nombre", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "medium" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(typeof enviado.reasoning_effort).toBe("number");
    expect(enviado.reasoning_effort).toBe(60);
  });

  // 🔴 LA PUERTA DEL PAPEL QUE NO PIENSA. Caer a `auto` cuando
  // `esfuerzoDisponible` dice que no le dejaría pensar justo al modelo que
  // declaró no tenerlo. `null` es «sin postura», y tiene que salir `"none"` —
  // apagado A PROPÓSITO. Omitir el campo no valdría: sin él el proveedor piensa
  // por su cuenta (medido, 237). Es la diferencia con `auto` de arriba.
  it("`null` NO es `auto`: manda \"none\", ni número ni campo ausente", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: null }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado).toHaveProperty("reasoning_effort");
    expect(enviado.reasoning_effort).toBe("none");
  });

  // BRAZO DE CONTROL de la de `auto`: omitir el presupuesto del defecto no
  // puede volverse omitirlo SIEMPRE. `max`, elegido a mano, viaja como número:
  // el techo de salida menos uno, el presupuesto por defecto de Claude Code.
  it("`max` elegido a mano SÍ manda número: el techo de salida menos uno", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "max" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado.reasoning_effort).toBe(REQUEST.maxOutputTokens - 1);
  });

  // LEN DYNAMIS (`lib/agent/dynamis.ts`): la PALABRA, tal cual, que es lo que
  // la plantilla de V4.1 convierte en «Reasoning Effort: 100». La prueba de
  // arriba es su brazo de control: el `max` del mando sigue siendo un número.
  it("Len Dynamis manda la palabra \"max\", no un número, y gana sobre la postura", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "auto", reasoningEffortWord: "max" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado.reasoning_effort).toBe("max");
    expect(enviado).not.toHaveProperty("top_p");
  });

  // LEN MINI (P0): en Fireworks `low` como presupuesto es un tope de 25 tokens; mini manda la palabra.
  it("Len mini manda la palabra \"low\", no el presupuesto de 25", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "low", reasoningEffortWord: "low" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado.reasoning_effort).toBe("low");
  });

  // EL BRAZO DE CONTROL de las dos pruebas de arriba: sin él, un futuro
  // refactor que vuelva incondicional el reemplazo por operación (R5) pasaría
  // en verde. `REQUEST.operation` es "page_edit" SIN postura, así que debe
  // seguir leyendo la tabla y mandando la CADENA.
  //
  // ⚠️ Desde el 2026-09-12 lo que decide NO es la operación, es si el turno
  // TRAE postura. Esta prueba sigue siendo válida y sigue siendo el control —
  // lo que agarra ahora es que la AUSENCIA de postura no se confunda con una.
  it("`page_edit` SIN postura sigue mandando la cadena \"none\" — no un número", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream(REQUEST));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado.reasoning_effort).toBe("none");
    expect(typeof enviado.reasoning_effort).not.toBe("number");
  });

  // 🔴 EL ENSANCHE, Y SU RAZÓN DE SER. Antes de esto la postura sólo la miraba
  // `agent_turn`: a Crear se le podía pasar un esfuerzo y el cable lo IGNORABA,
  // mandando igualmente el `"none"` de la tabla. O sea que el experimento de
  // «¿le compra algo pensar a Crear?» no se podía ni plantear — y el que se
  // planteó en su día usó un NOMBRE (`high`), que sobre este modelo no ordena:
  // `high` da 22 tokens de razonamiento y `low` da 145.
  //
  // Es la forma de Claude Code: una sola postura, `nombre | entero`,
  // que cada ámbito puede anular. Aquí el nombre lo resuelve a número.
  it("`page_edit` CON postura manda el número — la postura no es sólo del Agente", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, esfuerzo: "medium" }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(typeof enviado.reasoning_effort).toBe("number");
    expect(enviado.reasoning_effort).toBe(
      presupuestoDeEsfuerzo("medium", REQUEST.maxOutputTokens),
    );
  });

  // Y `null` sigue significando lo mismo fuera del Agente: NO es `auto`, es
  // «este turno no piensa». Sin esta prueba, ensanchar la condición podría
  // haber hecho que una superficie nueva mandara el número del defecto.
  it("`page_edit` con postura `null` manda \"none\", no el número de `auto`", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream({ ...REQUEST, esfuerzo: null }));
    const enviado = JSON.parse(
      (fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body,
    );
    expect(enviado.reasoning_effort).toBe("none");
  });

  it("no inventa un final cuando el transporte se cae", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("socket hang up"); });
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST));
    // Con su código desde Len 2.5: una caída de red es reintentable (`lib/agent/retry-policy.ts`).
    expect(events).toEqual([{ type: "done", stopReason: { kind: "error", error: "socket hang up", code: "transport" } }]);
  });

  it("con streamToolArgs cede los trozos de los argumentos EN VIVO, y la llamada armada sale igual", async () => {
    // Los «live tool deltas» de DeepSeek: el lienzo pinta un Write mientras se
    // escribe. El trozo lleva el nombre de la llamada aunque el proveedor sólo
    // lo mande en el primero.
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 0, id: "call_1", function: { name: "Write", arguments: '{"file_path":"/index.html",' } }] })
      + chunk({ tool_calls: [{ index: 0, function: { arguments: '"content":"<h1>Hola' } }] })
      + chunk({ tool_calls: [{ index: 0, function: { arguments: '</h1>"}' } }] }, "tool_calls"),
    );
    const events = await drain(c.stream({ ...REQUEST, streamToolArgs: true, tools: [{ type: "function", function: { name: "Write" } }] }));
    expect(events.filter((e) => e.type === "function_call_delta")).toEqual([
      { type: "function_call_delta", index: 0, name: "Write", argsDelta: '{"file_path":"/index.html",' },
      { type: "function_call_delta", index: 0, name: "Write", argsDelta: '"content":"<h1>Hola' },
      { type: "function_call_delta", index: 0, name: "Write", argsDelta: '</h1>"}' },
    ]);
    expect(events.find((e) => e.type === "function_call")).toEqual({
      type: "function_call",
      name: "Write",
      args: { file_path: "/index.html", content: "<h1>Hola</h1>" },
    });
  });

  it("sin streamToolArgs no sale ni un trozo: el cable de siempre", async () => {
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 0, id: "call_1", function: { name: "Write", arguments: '{"file_path":"/index.html","content":"x"}' } }] }, "tool_calls"),
    );
    const events = await drain(c.stream({ ...REQUEST, tools: [{ type: "function", function: { name: "Write" } }] }));
    expect(events.some((e) => e.type === "function_call_delta")).toBe(false);
  });
});

describe("varias imágenes en un turno", () => {
  const IMG = (n: string) => ({ mimeType: "image/jpeg", dataBase64: n });
  const cuerpoDe = (fetchImpl: { mock: { calls: unknown[] } }) =>
    JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
  const bloques = (fetchImpl: { mock: { calls: unknown[] } }) => {
    const cuerpo = cuerpoDe(fetchImpl) as { messages: { role: string; content: unknown }[] };
    const ultimo = cuerpo.messages.filter((m) => m.role === "user").pop();
    return ultimo?.content as { type: string; text?: string }[];
  };

  it("etiqueta cada imagen cuando son varias — el patrón que documenta Anthropic", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({ ...REQUEST, images: [IMG("a"), IMG("b"), IMG("c")] }));

    // texto del usuario, «Image 1:», img, «Image 2:», img, «Image 3:», img
    expect(bloques(fetchImpl).map((b) => b.type)).toEqual([
      "text", "text", "image_url", "text", "image_url", "text", "image_url",
    ]);
    expect(bloques(fetchImpl).filter((b) => b.type === "text").map((b) => b.text)).toEqual([
      "haz el hero azul", "Image 1:", "Image 2:", "Image 3:",
    ]);
  });

  it("cada etiqueta va DELANTE de su imagen, no detrás", async () => {
    // El orden es lo único que convierte la etiqueta en un nombre. Detrás, el
    // modelo lee «imagen, Image 1:» y la etiqueta nombra a la SIGUIENTE.
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({ ...REQUEST, images: [IMG("primera"), IMG("segunda")] }));

    const lista = bloques(fetchImpl) as { type: string; text?: string; image_url?: { url: string } }[];
    const i = lista.findIndex((b) => b.text === "Image 2:");
    expect(lista[i + 1].image_url?.url).toContain("segunda");
  });

  it("con UNA sola imagen el cable no cambia: sin etiqueta", async () => {
    // El camino de una imagen es el único medido. Una etiqueta de más ahí sería
    // un cambio de comportamiento sin medir a cambio de nada.
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({ ...REQUEST, images: [IMG("sola")] }));

    expect(bloques(fetchImpl).map((b) => b.type)).toEqual(["text", "image_url"]);
  });

  it("sin imágenes el contenido sigue siendo una cadena, no una lista", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({ ...REQUEST }));

    const cuerpo = cuerpoDe(fetchImpl) as { messages: { role: string; content: unknown }[] };
    expect(cuerpo.messages.filter((m) => m.role === "user").pop()?.content).toBe("haz el hero azul");
  });

  it("una imagen pegada a SU mensaje viaja en él, aunque no sea el último", async () => {
    // La foto que el dueño mandó en un turno anterior sigue en la conversación,
    // como una imagen pegada en Claude Code (plan de A, Task 1).
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    await drain(c.stream({
      ...REQUEST,
      messages: [
        { role: "system", content: "eres Len" },
        { role: "user", content: "aquí tienes una foto", images: [IMG("foto")] },
        { role: "assistant", content: "¿dónde la pongo?" },
        { role: "user", content: "1" },
      ],
    }));
    const cuerpo = cuerpoDe(fetchImpl) as { messages: { role: string; content: unknown }[] };
    expect(cuerpo.messages[1]!.content).toEqual([
      { type: "text", text: "aquí tienes una foto" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,foto" } },
    ]);
    expect(cuerpo.messages[3]!.content).toBe("1");
  });
});

// ─── LA DEGRADACION SILENCIOSA ──────────────────────────────────────────────
//
// Claude Code, cuando el proveedor rechaza el campo de esfuerzo, marca el
// modelo y REPITE sin el campo — una degradacion silenciosa. Sin esto, un modelo que
// no acepte el parametro tumbaria TODOS los turnos del Agente hasta que alguien
// lo notara, y el papel ha cambiado de modelo dos veces en tres semanas.
//
// El cuerpo del 400 es el REAL de Fireworks, sondeado el 2026-09-13.
describe("cuando el proveedor rechaza el esfuerzo", () => {
  const RECHAZO =
    '{"error":{"message":"Extra inputs are not permitted, field: \'reasoning_effort\', value: 100"}}';

  /** Falla la primera vez con 400 y contesta bien la segunda. */
  function clienteQueRechazaUnaVez() {
    let n = 0;
    const fetchImpl = vi.fn(async () => {
      n += 1;
      if (n === 1) return new Response(RECHAZO, { status: 400 });
      return new Response(chunk({ content: "ok" }, "stop"), { status: 200 });
    });
    return {
      fetchImpl,
      client: createFireworksStreamClient({
        apiKey: "k",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    };
  }

  const cuerpoDe = (fetchImpl: { mock: { calls: unknown[] } }, i: number) =>
    JSON.parse((fetchImpl.mock.calls[i] as unknown as [string, { body: string }])[1].body);

  it("REPITE sin el campo en vez de tirarle el turno al usuario", async () => {
    olvidarModelosSinEsfuerzo();
    const { client: c, fetchImpl } = clienteQueRechazaUnaVez();
    const eventos = await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "medium" }));

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // La primera lo llevaba; la segunda NO.
    expect(cuerpoDe(fetchImpl, 0)).toHaveProperty("reasoning_effort");
    expect(cuerpoDe(fetchImpl, 1)).not.toHaveProperty("reasoning_effort");
    // Y el turno SOBREVIVE, que es el punto entero.
    expect(eventos.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "end_turn" } });
  });

  it("también con la palabra de Len Dynamis: se repite sin ella", async () => {
    olvidarModelosSinEsfuerzo();
    const { client: c, fetchImpl } = clienteQueRechazaUnaVez();
    const eventos = await drain(c.stream({ ...REQUEST, operation: "agent_turn", reasoningEffortWord: "max" }));
    expect(cuerpoDe(fetchImpl, 0).reasoning_effort).toBe("max");
    expect(cuerpoDe(fetchImpl, 1)).not.toHaveProperty("reasoning_effort");
    expect(eventos.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "end_turn" } });
    olvidarModelosSinEsfuerzo();
  });

  it("marca el modelo: el turno siguiente ya no paga el 400", async () => {
    olvidarModelosSinEsfuerzo();
    const primero = clienteQueRechazaUnaVez();
    await drain(primero.client.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "medium" }));

    // Un cliente nuevo, mismo modelo: no debe volver a mandar el campo.
    const fetchImpl = vi.fn(async () => new Response(chunk({ content: "ok" }, "stop"), { status: 200 }));
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "medium" }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(cuerpoDe(fetchImpl, 0)).not.toHaveProperty("reasoning_effort");
  });

  // 🔴 EL BRAZO DE CONTROL. Sin el, «repite ante un 400» pasaria por bueno, y
  // eso es otra cosa muy distinta: duplicaria CADA fallo del proveedor.
  it("un 400 que NO va del esfuerzo no se reintenta", async () => {
    olvidarModelosSinEsfuerzo();
    const fetchImpl = vi.fn(async () => new Response('{"error":{"message":"Model not found"}}', { status: 404 }));
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const eventos = await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "medium" }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(eventos.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error" } });
  });
});

describe("el código del fallo, para que el bucle sepa reintentar", () => {
  it("un 503 sale con code «server»", async () => {
    const { client: c } = client("", { status: 503 });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "server" } });
  });

  it("un 429 sale con code «rate_limit»", async () => {
    const { client: c } = client("too many", { status: 429 });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "rate_limit" } });
  });

  it("la red caída (fetch lanza) sale con code «transport»", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "transport" } });
  });

  it("un corte a media lectura sale con code «transport»", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(chunk({ content: "hola" })));
        controller.error(new Error("socket hang up"));
      },
    });
    const fetchImpl = vi.fn(async () => new Response(body, { status: 200 }));
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "transport" } });
  });

  it("un 400 de contexto demasiado largo sale con code «context_window_exceeded»", async () => {
    const { client: c } = client(JSON.stringify({ error: { message: "This model's maximum context length is 1048576 tokens" } }), { status: 400 });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "context_window_exceeded" } });
  });

  it("el 400 de DeepInfra por demasiadas imágenes dice cuántas sobran", async () => {
    const { client: c } = client(JSON.stringify({ error: { message: "Too many images in request: 32 > 30", type: "invalid_request_error" } }), { status: 400 });
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "image_offload_required", offloadImages: 2 } });
  });

  it("BRAZO DE CONTROL: un 400 sale SIN code", async () => {
    const { client: c } = client("bad request", { status: 400 });
    const events = await drain(c.stream(REQUEST));
    const last = events.at(-1) as { type: "done"; stopReason: { kind: string; code?: string } };
    expect(last.stopReason.kind).toBe("error");
    expect(last.stopReason.code).toBeUndefined();
  });

  it("BRAZO DE CONTROL: el ■ (señal abortada) sigue saliendo como cancelado, sin code", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const fetchImpl = vi.fn(async () => {
      throw new DOMException("aborted", "AbortError");
    });
    const c = createFireworksStreamClient({ apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const events = await drain(c.stream(REQUEST, { signal: ctrl.signal }));
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "cancelled" } });
  });
});

describe("el ■ a mitad de una llamada (ensayo de caja de crear-es-len, 06/10)", () => {
  // Cortar mientras llegaban los argumentos de un Write salía como «tool
  // arguments were not JSON: Write» —un error del modelo— y el chat decía «El
  // modelo tuvo un problema». Como DeepSeek (`assistant/message` con
  // `interrupted: true`): lo dicho se queda, la llamada sin despachar no existe.
  it("🔴 sale como cancelado, con el texto ya cedido y SIN la llamada a medias", async () => {
    const ctrl = new AbortController();
    const body =
      chunk({ content: "La escribo entera." }) +
      chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "Write", arguments: '{"content":"<!doctype html><ht' } }] });
    const { client: c } = client(body);
    const events: FireworksStreamEvent[] = [];
    for await (const e of c.stream({ ...REQUEST, streamToolArgs: true, tools: [{ type: "function", function: { name: "Write" } }] }, { signal: ctrl.signal })) {
      events.push(e);
      if (e.type === "function_call_delta") ctrl.abort();
    }
    expect(events.some((e) => e.type === "text_delta")).toBe(true);
    expect(events.some((e) => e.type === "function_call")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "cancelled" } });
  });
});

describe("el stream que se corta a mitad de una llamada (ensayo de caja, 06/10)", () => {
  // Un turno real murió con «tool arguments were not JSON: Write» (16.738
  // caracteres de una página, cortados dentro de un <path>): se armaba la
  // llamada ANTES de mirar cómo terminó el stream, y lo que era un corte salía
  // como un error del modelo.
  const writeAMedias = chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "Write", arguments: '{"file_path":"/index.html","content":"<!doctype html><ht' } }] });

  it("🔴 sin finish_reason es un corte de transporte (reintentable), no «not JSON»", async () => {
    const { client: c } = client(writeAMedias);
    const events = await drain(c.stream(REQUEST));
    expect(events.some((e) => e.type === "function_call")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "transport" } });
  });

  it("🔴 con finish_reason «length» es max_tokens, y la llamada a medias no existe", async () => {
    const { client: c } = client(writeAMedias + chunk({}, "length"));
    const events = await drain(c.stream(REQUEST));
    expect(events.some((e) => e.type === "function_call")).toBe(false);
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "max_tokens" } });
  });

  // 2026-10-15: la llamada a medias no se ejecuta, pero el bucle tiene que
  // poder decirle a Len CUÁL fue — sin esto, una tanda con sólo esa llamada
  // parecía una respuesta que se quedó pensando.
  it("🔴 con «length», la llamada a medias sale como function_call_cut, con su nombre y su principio", async () => {
    const { client: c } = client(writeAMedias + chunk({}, "length"));
    const events = await drain(c.stream(REQUEST));
    expect(events.find((e) => e.type === "function_call_cut")).toEqual({
      type: "function_call_cut",
      name: "Write",
      argsHead: '{"file_path":"/index.html","content":"<!doctype html><ht',
    });
  });

  it("y la completa de ANTES de la cortada se arma igual; el principio va acotado", async () => {
    const largo = "x".repeat(5000);
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "Write", arguments: '{"file_path":"/a.html","content":"<p>a</p>"}' } }] }) +
        chunk({ tool_calls: [{ index: 1, id: "c2", function: { name: "Write", arguments: `{"file_path":"/b.html","content":"${largo}` } }] }) +
        chunk({}, "length"),
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.filter((e) => e.type === "function_call")).toEqual([
      { type: "function_call", name: "Write", args: { file_path: "/a.html", content: "<p>a</p>" } },
    ]);
    const cut = events.find((e) => e.type === "function_call_cut") as { argsHead: string };
    expect(cut.argsHead.startsWith('{"file_path":"/b.html"')).toBe(true);
    expect(cut.argsHead.length).toBeLessThan(500);
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "max_tokens" } });
  });

  it("BRAZO DE CONTROL: una llamada entera con «tool_calls» se arma como siempre", async () => {
    const { client: c } = client(
      chunk({ tool_calls: [{ index: 0, id: "c1", function: { name: "Write", arguments: '{"file_path":"/index.html","content":"<p>x</p>"}' } }] }, "tool_calls"),
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.find((e) => e.type === "function_call")).toEqual({
      type: "function_call",
      name: "Write",
      args: { file_path: "/index.html", content: "<p>x</p>" },
    });
  });
});

describe("cortes a mitad del stream (revisión de la pieza 1)", () => {
  it("si la conexión se cierra a media respuesta (sin finish_reason), sale con code «transport» y lo escrito llega", async () => {
    const { client: c } = client(chunk({ content: "Voy a cambi" }));
    const events = await drain(c.stream(REQUEST));
    expect(events.some((e) => e.type === "text_delta")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "transport" } });
  });

  it("si no llega NADA (un 200 vacío), sale con code «empty_response»", async () => {
    const { client: c } = client("");
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "empty_response" } });
  });

  it("un error del proveedor DENTRO del stream sale con su mensaje y su código, sin seguir leyendo", async () => {
    const { client: c } = client(
      chunk({ content: "Hola" }) + `data: ${JSON.stringify({ error: { message: "server overloaded", type: "internal_server_error" } })}\n\n` + chunk({ content: "no debe llegar" }, "stop"),
    );
    const events = await drain(c.stream(REQUEST));
    expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text)).toEqual(["Hola"]);
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", code: "server", error: expect.stringContaining("server overloaded") } });
  });

  it("BRAZO DE CONTROL: un final limpio sigue siendo end_turn", async () => {
    const { client: c } = client(chunk({ content: "Listo." }, "stop") + "data: [DONE]\n\n");
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toEqual({ type: "done", stopReason: { kind: "end_turn" } });
  });
});

// EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider): el mismo cliente
// habla con DeepInfra por opciones, sin tocar a quien llama.
describe("provider dialect", () => {
  const DEEPINFRA = {
    endpoint: "https://api.deepinfra.com/v1/openai/chat/completions",
    modelId: "deepseek-ai/DeepSeek-V4.1-Flash-1017",
    affinityField: "prompt_cache_key" as const,
  };

  it("a DeepInfra dialect sends its URL, its model and prompt_cache_key", async () => {
    const fetchImpl = vi.fn(async () => new Response(chunk({ content: "x" }, "stop"), { status: 200 }));
    const c = createFireworksStreamClient({ apiKey: "di", fetchImpl: fetchImpl as unknown as typeof fetch, ...DEEPINFRA });
    await drain(c.stream(REQUEST));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string; headers: Record<string, string> }];
    const body = JSON.parse(init.body);
    expect(url).toBe(DEEPINFRA.endpoint);
    expect(body.model).toBe("deepseek-ai/DeepSeek-V4.1-Flash-1017");
    expect(body.prompt_cache_key).toBe("project-1");
    expect(body).not.toHaveProperty("user");
    expect(init.headers.authorization).toBe("Bearer di");
  });

  it("the default is still Fireworks with user", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
    await drain(c.stream(REQUEST));
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }];
    const body = JSON.parse(init.body);
    expect(url).toBe("https://api.fireworks.ai/inference/v1/chat/completions");
    expect(body.user).toBe("project-1");
    expect(body).not.toHaveProperty("prompt_cache_key");
  });

  // Measured 2026-10-16 (plan task 3): DeepInfra answers a number with 422,
  // and WITHOUT the field V4.1 Flash does not think at all.
  it("a word dialect sends the level as a word: auto → high, low → low, null → none", async () => {
    const sent: unknown[] = [];
    for (const esfuerzo of ["auto", "low", null] as const) {
      const fetchImpl = vi.fn(async () => new Response(chunk({ content: "x" }, "stop"), { status: 200 }));
      const c = createFireworksStreamClient({
        apiKey: "di",
        fetchImpl: fetchImpl as unknown as typeof fetch,
        ...DEEPINFRA,
        effortStyle: "word",
      });
      await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo }));
      const [, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }];
      sent.push(JSON.parse(init.body).reasoning_effort);
    }
    expect(sent).toEqual(["high", "low", "none"]);
  });

  it("the budget dialect is still the default: auto omits the field, low sends 25", async () => {
    const sent: unknown[] = [];
    for (const esfuerzo of ["auto", "low"] as const) {
      const { client: c, fetchImpl } = client(chunk({ content: "x" }, "stop"));
      await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo }));
      const [, init] = fetchImpl.mock.calls[0] as unknown as [string, { body: string }];
      sent.push(JSON.parse(init.body).reasoning_effort ?? "omitted");
    }
    expect(sent).toEqual(["omitted", 25]);
  });

  // Without the field DeepInfra does not think: re-sending without it would
  // leave Len thinking-less for the whole process. The error goes back to the
  // brain, which moves the turn to Fireworks.
  it("a word dialect never drops the effort: a rejection is an error with its status", async () => {
    olvidarModelosSinEsfuerzo();
    const rejection = '{"error":{"message":"Extra inputs are not permitted, field: \'reasoning_effort\', value: \'high\'"}}';
    const fetchImpl = vi.fn(async () => new Response(rejection, { status: 422 }));
    const c = createFireworksStreamClient({
      apiKey: "di",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      ...DEEPINFRA,
      effortStyle: "word",
    });
    const events = await drain(c.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "auto" }));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "error", httpStatus: 422 } });

    // And the model is not marked: the next call still sends the word.
    const ok = vi.fn(async () => new Response(chunk({ content: "x" }, "stop"), { status: 200 }));
    const again = createFireworksStreamClient({ apiKey: "di", fetchImpl: ok as unknown as typeof fetch, ...DEEPINFRA, effortStyle: "word" });
    await drain(again.stream({ ...REQUEST, operation: "agent_turn", esfuerzo: "auto" }));
    const [, init] = ok.mock.calls[0] as unknown as [string, { body: string }];
    expect(JSON.parse(init.body).reasoning_effort).toBe("high");
    olvidarModelosSinEsfuerzo();
  });

  it("an HTTP error carries its status", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"message":"You need positive balance"}', { status: 402 }));
    const c = createFireworksStreamClient({ apiKey: "di", fetchImpl: fetchImpl as unknown as typeof fetch, ...DEEPINFRA });
    const events = await drain(c.stream(REQUEST));
    const done = events.at(-1) as { stopReason: { kind: string; httpStatus?: number; code?: string } };
    expect(done.stopReason).toMatchObject({ kind: "error", httpStatus: 402 });
    expect(done.stopReason.code).toBeUndefined();
  });
});

// LAYER 0 (spec local 2026-10-24-len-3-1-layers-0-1, §4.1): the telemetry hashes
// what is POSTed, never the app's own messages — and must not change one byte of it.
describe("onWireBody", () => {
  const tools = [{ type: "function", function: { name: "Read", parameters: { type: "object" } } }];

  it("receives exactly what is POSTed", async () => {
    const { client: c, fetchImpl } = client(chunk({ content: "ok" }, "stop"));
    const seen: { messages: unknown; tools: unknown; model: string }[] = [];
    await drain(c.stream({ ...REQUEST, tools }, { onWireBody: (b) => seen.push({ messages: b.messages, tools: b.tools, model: b.model }) }));
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(seen).toHaveLength(1);
    expect(body.messages).toEqual(seen[0]!.messages);
    expect(body.tools).toEqual(seen[0]!.tools);
    expect(body.model).toBe(seen[0]!.model);
  });

  it("the POSTed bytes are identical with and without onWireBody", async () => {
    const a = client(chunk({ content: "ok" }, "stop"));
    const b = client(chunk({ content: "ok" }, "stop"));
    await drain(a.client.stream({ ...REQUEST, tools }));
    await drain(b.client.stream({ ...REQUEST, tools }, { onWireBody: () => {} }));
    const bodyOf = (f: typeof a.fetchImpl) => (f.mock.calls[0] as unknown as [string, { body: string }])[1].body;
    expect(bodyOf(b.fetchImpl)).toBe(bodyOf(a.fetchImpl));
  });

  it("a sink that throws does not break the call", async () => {
    const { client: c } = client(chunk({ content: "ok" }, "stop"));
    const events = await drain(c.stream(REQUEST, { onWireBody: () => { throw new Error("boom"); } }));
    expect(events.at(-1)).toMatchObject({ type: "done", stopReason: { kind: "end_turn" } });
  });
});

describe("servedModel", () => {
  it("the final done carries the model the provider says served the call", async () => {
    const body = `data: ${JSON.stringify({ model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}

`;
    const { client: c } = client(body);
    const events = await drain(c.stream(REQUEST));
    expect(events.at(-1)).toMatchObject({ type: "done", servedModel: "deepseek-ai/DeepSeek-V4.1-Flash-1017" });
  });
  it("without a model field there is no servedModel", async () => {
    const { client: c } = client(chunk({ content: "ok" }, "stop"));
    const events = await drain(c.stream(REQUEST));
    expect("servedModel" in (events.at(-1) as object)).toBe(false);
  });
});

