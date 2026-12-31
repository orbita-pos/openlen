import { describe, expect, it } from "vitest";
import { AVISO_DE_VISITANTES_EN_LA_TERMINAL } from "./herramientas-de-ficheros";
import type { Message, StreamEvent } from "@/lib/ai-gateway";
import { MAX_EFFORT_UNLOCKS_PER_TURN, runAgentLoop as realRunAgentLoop, sobreQue, TOOL_NOT_STARTED, TOOL_OUTCOME_UNKNOWN, type AgentLoopResult, type AgentStreamEvent } from "./loop";
import { CHARS_PER_TOKEN, estimateTokens } from "./compaction/estimate";
import { withReplayInvariant } from "./testing/replay-invariant";
import { elapsedTimeReminder } from "./elapsed-time-reminder";

// LAYER 1 OF LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1, §5.1): every turn
// these tests run also proves that what the model saw replays byte for byte from
// the saved transcript.
const runAgentLoop = withReplayInvariant(realRunAgentLoop);

// Repite el ÚLTIMO guion cuando se acaba: así una prueba con \`maxTurns\` llega
// al tope sin escribir doce vueltas. Desde H1 (2026-09-25) el bucle no topa por
// defecto, así que una prueba SIN tope cuyo último guion llama herramientas
// daría vueltas para siempre —sólo microtareas: ni el testTimeout la para, y el
// proceso muere sin memoria—. A las 200 repeticiones, falla con su nombre.
const REPETICIONES_MAXIMAS = 200;
function scripted(...turns: StreamEvent[][]): (messages: Message[]) => AsyncIterable<StreamEvent> {
  let i = 0;
  return () => {
    if (i > REPETICIONES_MAXIMAS) {
      const prueba = expect.getState().currentTestName ?? "(sin nombre)";
      console.warn(`[scripted] SIN FIN en «${prueba}»`);
      throw new Error(`scripted: el guion se repitió ${REPETICIONES_MAXIMAS} veces y el bucle no terminó en «${prueba}» — ¿falta un maxTurns o un último guion que cierre?`);
    }
    const turn = turns[Math.min(i, turns.length - 1)];
    i += 1;
    return (async function* () { for (const ev of turn) yield ev; })();
  };
}

const done: StreamEvent = { type: "done", stopReason: { kind: "end_turn" } };
const usage = (o: number, cached = 0): StreamEvent => ({
  type: "usage",
  inputTokens: 100,
  outputTokens: o,
  cachedTokens: cached,
  thinkingTokens: 0,
});

describe("runAgentLoop", () => {
  // LAYER 0 OF LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1, §4.3): each tool
  // batch reaches the step recorder as name, args hash, ok and error code.
  it("onStepTools receives one summary per tool batch", async () => {
    const batches: unknown[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Read", args: { file_path: "/a" } }, done],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({
        response: { ok: false, tool_result: "<tool_use_error>You have not read this file in this conversation. Read it before changing it.</tool_use_error>" },
      }),
      emit: () => {},
      onStepTools: (batch) => batches.push(batch),
    });
    expect(batches).toEqual([[{ name: "Read", argsHash: expect.stringMatching(/^[0-9a-f]{16}$/), ok: false, errorCode: "not_read", pathHash: expect.stringMatching(/^[0-9a-f]{16}$/) }]]);
  });

  // 🔴 The 24/10 «graciasa»: Postgres jsonb gave Read's arguments back as
  // {limit, offset, file_path} and the next turn paid the previous one again.
  // The wrapper (withReplayInvariant) fails this test if the wire order ever
  // differs from what the saved row rebuilds.
  it("🔴 a Read with file_path/offset/limit replays byte for byte after saving", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "lee" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Read", args: { file_path: "/index.html", offset: 10, limit: 50 } }, usage(1), done],
        [{ type: "text_delta", text: "Leído." }, usage(1), done],
      ),
      runTool: async () => ({ response: { ok: true, tool_result: "<h1>Hola</h1>" } }),
      emit: () => {},
    });
    expect(r.transcripcion?.[0]?.functionCalls?.[0]?.args).toEqual({ file_path: "/index.html", offset: 10, limit: 50 });
  });

  // THE IDLE SUMMARY (spec local 2026-11-13-conversar-todo-el-mes, piece B): the summary written while a
  // conversation sits idle has to be asked with the very request the provider still has cached. That request
  // is what the turn was given plus the turn's own transcript — pinned here, and what the route hands to the
  // idle summary when a turn ends.
  it("what the turn was given plus its own transcript is the prefix the next turn will have cached", async () => {
    const messages: Message[] = [{ role: "system", content: "s" }, { role: "user", content: "manual" }, { role: "user", content: "lee dos ficheros" }];
    const before = [...messages];
    const seen: Message[][] = [];
    const script = scripted(
      [{ type: "reasoning", text: "primero uno" }, { type: "function_call", name: "Read", args: { file_path: "/a.html" } }, usage(1), done],
      [{ type: "function_call", name: "Read", args: { file_path: "/b.html" } }, usage(1), done],
      [{ type: "text_delta", text: "Leídos los dos." }, usage(1), done],
    );
    const result = await runAgentLoop({
      messages, tools: [],
      openStream: (m) => {
        seen.push(structuredClone(m));
        return script(m);
      },
      runTool: async (name) => ({ response: { ok: true, tool_result: `<p>${name}</p>` } }),
      emit: () => {},
    });
    const lastRequest = seen.at(-1)!;
    const rebuilt = [...before, ...(result.transcripcion ?? [])];
    expect(seen).toHaveLength(3);
    expect(rebuilt.slice(0, lastRequest.length)).toEqual(lastRequest);
    expect(rebuilt).toHaveLength(lastRequest.length + 1);
    expect(rebuilt.at(-1)).toEqual({ role: "assistant", content: "Leídos los dos." });
  });

  it("an onStepTools that throws does not break the turn", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Read", args: { file_path: "/a" } }, done],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      onStepTools: () => { throw new Error("boom"); },
    });
    expect(r.finalText).toBe("Listo.");
  });

  // LA LISTA DE PROGRESO (spec local 2026-10-15): viaja en el evento de su tarjeta.
  it("la lista de todo_write sale en su evento action", async () => {
    const events: AgentStreamEvent[] = [];
    const lista = [{ content: "Inicio", status: "in_progress" as const }];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "todo_write", args: { todos: lista } }, done],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, todos: lista }),
      emit: (e) => events.push(e),
    });
    const tarjeta = events.find((e) => e.type === "action" && e.status !== "running") as { todos?: unknown };
    expect(tarjeta.todos).toEqual(lista);
  });

  // LOS VISUALES (spec local 2026-10-16-len-inline-visuals): el visual se enseña
  // a medio escribir y viaja entero en el evento de su tarjeta.
  it("show_widget emits widget_preview while written, then its action carries the widget", async () => {
    const events: AgentStreamEvent[] = [];
    const widget = { title: "visits_week", loadingMessages: ["Contando visitas"], code: "<p>" + "a".repeat(500) + "</p>" };
    const args = { title: widget.title, loading_messages: widget.loadingMessages, widget_code: widget.code };
    const json = JSON.stringify(args);
    await runAgentLoop({
      messages: [{ role: "user", content: "¿cómo va?" }], tools: [],
      openStream: scripted(
        [
          { type: "function_call_delta", index: 0, name: "show_widget", argsDelta: json.slice(0, 300) },
          { type: "function_call_delta", index: 0, argsDelta: json.slice(300) },
          { type: "function_call", name: "show_widget", args },
          done,
        ],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, widget }),
      emit: (e) => events.push(e),
    });
    const preview = events.findIndex((e) => e.type === "widget_preview");
    const card = events.findIndex((e) => e.type === "action" && e.status !== "running");
    expect(preview).toBeGreaterThan(-1);
    expect(card).toBeGreaterThan(preview);
    expect(events[preview]).toMatchObject({ type: "widget_preview", callIndex: 0, title: "visits_week" });
    expect((events[card] as { widget?: unknown }).widget).toEqual(widget);
  });

  it("text-only turn finishes without tools", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([{ type: "text_delta", text: "¡Hola!" }, usage(5), done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toBe("¡Hola!");
    expect(r.toolCalls).toBe(0);
    expect(events.some((e) => e.type === "text")).toBe(true);
  });

  it("F6a · un bash con `terminal` emite el evento terminal justo detrás de su tarjeta; sin él, no", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "busca Marejada" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "bash", args: { command: "grep -rn Marejada /" } }, { type: "function_call", name: "Read", args: { file_path: "/index.html" } }, usage(10), done],
        [{ type: "text_delta", text: "Está en la portada." }, usage(5), done],
      ),
      runTool: async (name) =>
        name === "bash"
          ? {
              response: { ok: true, tool_result: "/index.html:3:Marejada\n[Command finished with exit code 0]" },
              action: { tool: "bash", ok: true, summary: "grep -rn Marejada /" },
              terminal: { command: "grep -rn Marejada /", salida: "/index.html:3:Marejada\n[Command finished with exit code 0]", exitCode: 0 },
            }
          : { response: { ok: true, tool_result: "1\t<h1>" }, action: { tool: name, ok: true, summary: "/index.html" } },
      emit: (e) => events.push(e),
    });
    const tipos = events.filter((e) => e.type === "action" || e.type === "terminal").map((e) => (e.type === "action" ? `${e.tool}:${e.status}` : e.type));
    expect(tipos).toEqual(["bash:running", "bash:done", "terminal", "Read:running", "Read:done"]);
    expect(events.find((e) => e.type === "terminal")).toEqual({
      type: "terminal",
      command: "grep -rn Marejada /",
      salida: "/index.html:3:Marejada\n[Command finished with exit code 0]",
      exitCode: 0,
    });
  });

  it("one tool call → functionResponse turn → final text", async () => {
    const events: AgentStreamEvent[] = [];
    const seen: string[] = [];
    const callsSeen: Message[][] = [];
    const scriptedStream = scripted(
      [{ type: "function_call", name: "toggle_module", args: { module: "members" } }, usage(10, 30), done],
      [{ type: "text_delta", text: "Listo, activé cuentas." }, usage(8, 20), done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "ponme signin" }], tools: [],
      openStream: (messages) => {
        callsSeen.push([...messages]); // snapshot — `messages` is mutated in place by the loop
        return scriptedStream(messages);
      },
      runTool: async (name) => { seen.push(name); return { response: { ok: true }, action: { tool: name, ok: true, summary: "members" } }; },
      emit: (e) => events.push(e),
    });
    expect(seen).toEqual(["toggle_module"]);
    expect(r.finalText).toContain("Listo");
    expect(r.usage.outputTokens).toBe(18);
    // Cached tokens sum across turns just like input/output — F3-T2.
    expect(r.usage.cachedTokens).toBe(50);
    // Happy multi-turn (tool call + final text) charges credits — F2-T9.
    expect(r.terminalError).toBe(false);
    const actions = events.filter((e) => e.type === "action");
    expect(actions.map((a: any) => a.status)).toEqual(["running", "done"]);

    expect(callsSeen).toHaveLength(2);
    const secondCallMessages = callsSeen[1];
    expect(secondCallMessages.length).toBeGreaterThan(callsSeen[0].length);
    const assistantTurn = secondCallMessages.find((m) => m.role === "assistant");
    expect(assistantTurn?.functionCalls?.[0]).toEqual({ name: "toggle_module", args: { module: "members" } });
    const functionResponseTurn = secondCallMessages.find((m) => m.functionResponses);
    expect(functionResponseTurn).toBeDefined();
  });

  it("tool failure flows back as data and the loop continues", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "No pude, el elemento ya no existe." }, done],
      ),
      runTool: async () => ({ response: { ok: false, error: "target missing" } }),
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toContain("No pude");
    expect(events.some((e) => e.type === "error")).toBe(false);
    // A tool's {ok:false} is data, not a terminal error — the turn completed
    // cleanly and still charges credits (F2-T9 billing ruling).
    expect(r.terminalError).toBe(false);
  });

  // 🔴 N41 (taller, 03/10): LO QUE LEE EL MODELO NO VA A LA TARJETA.
  //
  // Desde el 2026-09-18 la tarjeta roja pintaba el `error` que la herramienta
  // le devolvía al modelo («un solo texto, como Claude Code»). Con Len en inglés
  // el dueño leía «falló · the user has never said "reformas-bernal" — you made
  // that name up…». Ahora la tarjeta lleva el motivo DEL DUEÑO, en código, y
  // sólo si la herramienta lo declaró; el chat compone la frase en su idioma.
  it("🔴 un fallo lleva el motivo del dueño que declaró la herramienta, no el texto del modelo", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "publish", args: {} }, done],
        [{ type: "text_delta", text: "¿qué dirección quieres?" }, done],
      ),
      runTool: async () => ({
        response: { ok: false, error: 'the user has never said "reformas-bernal" — you made that name up' },
        ownerReason: { code: "address_needed" },
      }),
      emit: (e) => events.push(e),
    });
    const fallo = events.find((e) => e.type === "action" && e.status === "error");
    expect(fallo).toBeDefined();
    expect((fallo as { ownerReason?: unknown }).ownerReason).toEqual({ code: "address_needed" });
    expect("motivo" in fallo!).toBe(false);
  });

  it("un fallo sin motivo del dueño no lleva ninguno: la tarjeta dirá «No pudo»", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "no pude" }, done],
      ),
      runTool: async () => ({ response: { ok: false, error: "target missing" } }),
      emit: (e) => events.push(e),
    });
    const fallo = events.find((e) => e.type === "action" && e.status === "error");
    expect(fallo).toBeDefined();
    expect("motivo" in fallo!).toBe(false);
    expect("ownerReason" in fallo!).toBe(false);
  });

  // ───────────────────────────────────────────────────────────────────────────
  // UN AVISO DEL SERVIDOR SE VE, EN ÁMBAR (2026-09-18).
  //
  // MEDIDO en producción esa noche: «ponme un carrito con base de datos». La
  // herramienta le avisó al modelo dos veces y en la pantalla del dueño no había
  // ni una tarjeta que lo dijera — la edición se aplicó, así que todas eran
  // verdes. El motivo vivía en un `console.warn` de la caja.
  //
  // ÁMBAR Y NO ROJA: la edición SÍ se guardó, y la roja diría que el trabajo del
  // usuario se perdió. (Nació para la prueba descartada, que desde el
  // 2026-09-22 rechaza la llamada entera y sale roja con razón.)
  it("🔴 una llamada que fue bien CON aviso sale en ámbar, con su aviso", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_runtime", args: {} }, done],
        [{ type: "text_delta", text: "hecho" }, done],
      ),
      runTool: async () => ({
        response: {
          ok: true,
          aviso_critico: "Esta edición ha quitado 1 formulario(s) que la página SÍ tenía.",
        },
      }),
      emit: (e) => events.push(e),
    });
    const ambar = events.find((e) => e.type === "action" && e.status === "warning");
    expect(ambar).toBeDefined();
    expect((ambar as { motivo?: string }).motivo).toContain("ha quitado 1 formulario");
  });

  // CONTRA-PRUEBA: una edición normal sigue saliendo verde. Sin esto, cualquier
  // cosa que se colara en la respuesta pintaría de ámbar turnos sanos, que es
  // la forma más rápida de que el dueño deje de mirar las tarjetas.
  it("CONTRA-PRUEBA: sin aviso la tarjeta sigue verde", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_runtime", args: {} }, done],
        [{ type: "text_delta", text: "hecho" }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(events.some((e) => e.type === "action" && e.status === "warning")).toBe(false);
  });

  // CONTRA-PRUEBA: el evento de una llamada que fue bien sale como salía —sin
  // la clave—, que es lo que deja intactas las tarjetas verdes y su prueba.
  it("CONTRA-PRUEBA: una llamada que va bien no emite motivo", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "hecho" }, done],
      ),
      // Ni el motivo del dueño: sólo viaja con un fallo.
      runTool: async () => ({ response: { ok: true, error: "no es un fallo" }, ownerReason: { code: "page_changed" } }),
      emit: (e) => events.push(e),
    });
    for (const e of events) {
      if (e.type === "action") {
        expect("motivo" in e).toBe(false);
        expect("ownerReason" in e).toBe(false);
      }
    }
  });

  it("caps runaway loops at maxTurns", async () => {
    const events: AgentStreamEvent[] = [];
    // editar_pagina is a mutating tool — Read/find_photo are read-only
    // and exempt from maxTurns, so they'd defeat this test's premise.
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxTurns: 3,
      openStream: scripted([{ type: "function_call", name: "editar_pagina", args: {} }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(r.turns).toBe(3);
    expect(events.some((e) => e.type === "error")).toBe(true);
    // Hitting the maxTurns cap is a terminal error — 0 credits (F2-T9).
    expect(r.terminalError).toBe(true);
    // F2-T10: coded so the panel can localize instead of showing raw Spanish.
    const err = events.find((e) => e.type === "error") as { message: string; code?: string };
    expect(err.code).toBe("turn_limit");
    expect(err.message).toContain("límite de pasos");
  });

  it("read-only-only turns (photo hunts / state reads) don't count toward maxTurns", async () => {
    // Repro of the terror-hero bug: the model spent every turn calling the
    // read-only find_photo and died on turn_limit before it ever edited.
    // Read-only tools are exempt from maxToolCalls (F3-T5) — they must be
    // exempt from maxTurns too, or the turn cap defeats that exemption. Only
    // ABSOLUTE_MAX_TOOL_CALLS bounds a pure read-only chain.
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hero de terror" }], tools: [], maxTurns: 2,
      openStream: scripted(
        [{ type: "function_call", name: "find_photo", args: {} }, done],
        [{ type: "function_call", name: "find_photo", args: {} }, done],
        [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, done],
        [{ type: "text_delta", text: "No hay fotos de terror; oscurecí el tema." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    // Three read-only turns with maxTurns:2 — the old code died with a
    // turn_limit error on turn 3; now it runs to the closing text turn.
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(r.finalText).toContain("oscurecí");
    expect(r.terminalError).toBe(false);
  });

  it("a turn that mixes read-only and mutating calls still counts toward maxTurns", async () => {
    // The exemption is only for turns that did NOTHING but read — a turn that
    // also mutated (editar_pagina) is a real step and must be counted.
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxTurns: 2,
      openStream: scripted([
        { type: "function_call", name: "find_photo", args: {} },
        { type: "function_call", name: "editar_pagina", args: {} },
        done,
      ]),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    const err = events.find((e) => e.type === "error") as { code?: string } | undefined;
    expect(err?.code).toBe("turn_limit");
    expect(r.terminalError).toBe(true);
  });

  it("caps runaway loops at maxToolCalls", async () => {
    const events: AgentStreamEvent[] = [];
    // editar_pagina is a budgeted (non-read-only) tool — Read/find_photo
    // are exempt from maxToolCalls (F3-T5) so they'd defeat this test's premise.
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxToolCalls: 1,
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, { type: "function_call", name: "editar_pagina", args: {} }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(r.toolCalls).toBe(1);
    expect(events.some((e) => e.type === "error")).toBe(true);
    // Hitting the maxToolCalls cap is also a terminal error — 0 credits.
    expect(r.terminalError).toBe(true);
    const err = events.find((e) => e.type === "error") as { message: string; code?: string };
    expect(err.code).toBe("tool_limit");
    expect(err.message).toContain("límite de pasos");
  });

  it("F3-T5: read-only tools (find_photo) don't count toward maxToolCalls — a photo hunt doesn't burn the budget", async () => {
    const events: AgentStreamEvent[] = [];
    const seen: string[] = [];
    const photoCalls: StreamEvent[] = Array.from({ length: 12 }, (): StreamEvent => ({
      type: "function_call",
      name: "find_photo",
      args: {},
    }));
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "ponme fotos" }], tools: [], maxToolCalls: 10,
      openStream: scripted(
        [
          ...photoCalls,
          { type: "function_call", name: "editar_pagina", args: {} },
          { type: "function_call", name: "toggle_module", args: { module: "chat" } },
          done,
        ],
        [{ type: "text_delta", text: "Listo, puse las fotos." }, done],
      ),
      runTool: async (name) => { seen.push(name); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    // All 14 calls actually ran — the 12 find_photo ones just didn't count
    // against the 10-call budget, which only the 2 non-exempt calls touch.
    expect(seen).toHaveLength(14);
    expect(seen.filter((n) => n === "find_photo")).toHaveLength(12);
    expect(r.finalText).toBe("Listo, puse las fotos.");
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(r.terminalError).toBe(false);
  });

  // 🔴 LEER NO GASTA PRESUPUESTO — Len 2.0 (plans/len-2/ficheros-plan.md, T8d).
  //
  // En Claude Code, Read, Grep y Glob son lo que se hace ANTES de cada Edit: sin
  // leer no se edita. Si leer descontara del presupuesto de acciones, el
  // contrato que obliga a leer sería justo el que deja el encargo a medias —
  // el mismo fallo que ya se midió con las fotos, aquí arriba.
  it("Read, Grep y Glob no cuentan: buscar, leer y arreglar tres páginas cabe", async () => {
    const seen: string[] = [];
    const events: AgentStreamEvent[] = [];
    const fc = (name: string, args: Record<string, unknown> = {}): StreamEvent => ({ type: "function_call", name, args });
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cambia el teléfono" }], tools: [], maxToolCalls: 3,
      openStream: scripted(
        [fc("Glob", { pattern: "**/*.html" }), fc("Grep", { pattern: "600112233" }), done],
        [fc("Read", { file_path: "/index.html" }), fc("Read", { file_path: "/nosotros/index.html" }), fc("Read", { file_path: "/contacto/index.html" }), done],
        [fc("Edit", { file_path: "/index.html" }), fc("Edit", { file_path: "/nosotros/index.html" }), fc("Edit", { file_path: "/contacto/index.html" }), done],
        [{ type: "text_delta", text: "Cambiado en las tres páginas." }, done],
      ),
      runTool: async (name) => { seen.push(name); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    // Las ocho corrieron: sólo las tres Edit tocan el presupuesto de 3.
    expect(seen).toHaveLength(8);
    expect(r.finalText).toBe("Cambiado en las tres páginas.");
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(r.terminalError).toBe(false);
  });

  // LOS VISUALES (2026-10-17): leer el manual de los visuales es una lectura,
  // como Read; hasta hoy gastaba una acción del turno como si editara.
  it("read_me no cuenta: leer el manual y dibujar cabe en un presupuesto de 1", async () => {
    const seen: string[] = [];
    const events: AgentStreamEvent[] = [];
    const fc = (name: string, args: Record<string, unknown> = {}): StreamEvent => ({ type: "function_call", name, args });
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "explícamelo con un dibujo" }], tools: [], maxToolCalls: 1,
      openStream: scripted(
        [fc("read_me", { modules: ["diagram"] }), done],
        [fc("show_widget", { title: "como_llega_la_gente", widget_code: "<svg></svg>" }), done],
        [{ type: "text_delta", text: "Así llega la gente." }, done],
      ),
      runTool: async (name) => { seen.push(name); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    expect(seen).toEqual(["read_me", "show_widget"]);
    expect(r.finalText).toBe("Así llega la gente.");
    expect(r.terminalError).toBe(false);
  });

  it("BRAZO DE CONTROL: show_widget sí cuenta — dibujar dos con presupuesto de 1 topa", async () => {
    const seen: string[] = [];
    const fc = (name: string, args: Record<string, unknown> = {}): StreamEvent => ({ type: "function_call", name, args });
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "dos dibujos" }], tools: [], maxToolCalls: 1,
      openStream: scripted(
        [fc("show_widget", { title: "uno", widget_code: "<svg></svg>" }), done],
        [fc("show_widget", { title: "dos", widget_code: "<svg></svg>" }), done],
        [{ type: "text_delta", text: "no debería llegar aquí" }, done],
      ),
      runTool: async (name) => { seen.push(name); return { response: { ok: true } }; },
      emit: () => {},
    });
    expect(seen).toEqual(["show_widget"]);
    expect(r.terminalError).toBe(true);
  });

  // LA TARJETA DICE SOBRE QUÉ, como Claude Code pinta `Read(index.html)` o
  // `Grep(pattern)`: el argumento principal de la llamada. Sin `resumen` en
  // ninguna herramienta (Len 2.0), la tarjeta en marcha enseñaba el nombre
  // crudo —«Read»— y el historial se lo reenviaba al modelo como resumen.
  it("la tarjeta en marcha dice el fichero o el patrón, no el nombre de la herramienta", async () => {
    const events: AgentStreamEvent[] = [];
    const fc = (name: string, args: Record<string, unknown>): StreamEvent => ({ type: "function_call", name, args });
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [fc("Read", { file_path: "/menu/index.html" }), fc("Grep", { pattern: "600 11" }), fc("Glob", { pattern: "*/index.html" }), fc("view_page", {}), done],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    const enMarcha = events.filter((e) => e.type === "action" && e.status === "running") as { tool: string; summary: string }[];
    expect(enMarcha.map((e) => e.summary)).toEqual(["menu/index.html", "600 11", "*/index.html", ""]);
  });

  it("H1: sin topes (el defecto, como Claude Code), una tanda de 27 llamadas mezcladas corre ENTERA", async () => {
    // Hasta el 2026-09-25 un tope ABSOLUTO de 26 cortaba la 27ª. Len 2.0 lo
    // retira con los demás: el bucle principal de Claude Code no topa pasos, y
    // lo que acota un atasco son las guardas (la misma llamada fallida, tres
    // tandas rechazadas) y el botón de Detener.
    const seen: string[] = [];
    const calls: StreamEvent[] = Array.from({ length: 27 }, (_, i): StreamEvent => ({
      type: "function_call",
      name: i % 2 === 0 ? "find_photo" : "editar_pagina",
      args: { n: i },
    }));
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([...calls, done], [{ type: "text_delta", text: "Listo." }, done]),
      runTool: async (name) => { seen.push(name); return { response: { ok: true } }; },
      emit: () => {},
    });
    expect(seen).toHaveLength(27);
    expect(r.toolCalls).toBe(27);
    expect(r.topeAlcanzado).toBeNull();
    expect(r.terminalError).toBe(false);
  });

  it("A: hitting a cap with a closeOut streams a graceful summary instead of a red error", async () => {
    // Graceful termination: when the step budget runs out, the turn should end
    // with a "here's what I did / what's pending" message (emitted as normal
    // text so the panel renders a normal assistant turn), NOT a red error card.
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "haz muchas cosas" }], tools: [], maxTurns: 1,
      openStream: scripted([{ type: "function_call", name: "editar_pagina", args: {} }, done]),
      closeOut: scripted([
        { type: "text_delta", text: "Llegué a mi límite de pasos. Cambié el título; me faltó el resto — pídemelo de nuevo." },
        usage(12),
        done,
      ]),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    // No red error — the cap produced a closing message instead.
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.some((e) => e.type === "text")).toBe(true);
    expect(r.finalText).toContain("límite de pasos");
    // Still a terminal (0-credit) turn for billing — just gracefully closed.
    expect(r.terminalError).toBe(true);
    // Y ESTE ES EL FINAL MENOS VISIBLE DE TODOS: cierre elegante = ningún evento
    // `error`, así que quien mire los eventos ve un turno terminal sin código y
    // sin mensaje. `topeAlcanzado` es lo único que dice qué pasó. Sin él, la
    // batería del Agente reportaba «terminó en error terminal» a secas y
    // averiguar cuál de los dos había sido costaba otra corrida pagada.
    expect(r.topeAlcanzado).toBe("turn_limit");
  });

  it("A: a closeOut that yields no text falls back to the coded error", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxTurns: 1,
      openStream: scripted([{ type: "function_call", name: "editar_pagina", args: {} }, done]),
      closeOut: scripted([done]), // no text_delta
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    const err = events.find((e) => e.type === "error") as { code?: string } | undefined;
    expect(err?.code).toBe("turn_limit");
    expect(r.terminalError).toBe(true);
    // Por el otro camino de finishOnCap el código también viaja al resultado.
    expect(r.topeAlcanzado).toBe("turn_limit");
  });

  // BRAZO DE CONTROL de las dos de arriba. Sin esto, `topeAlcanzado` podría
  // devolver un tope SIEMPRE y las dos pruebas anteriores seguirían verdes —
  // y entonces la batería etiquetaría de «se quedó sin cuerda» turnos que de
  // verdad reventaron, que es el error contrario y del mismo tamaño.
  it("A: un turno que REVIENTA no se etiqueta como tope agotado", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxTurns: 6,
      openStream: scripted([{ type: "done", stopReason: { kind: "max_tokens" } }]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.terminalError).toBe(true);
    expect(r.topeAlcanzado).toBeNull();
  });

  it("A: y un turno limpio tampoco", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxTurns: 6,
      openStream: scripted([{ type: "text_delta", text: "listo" }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.terminalError).toBe(false);
    expect(r.topeAlcanzado).toBeNull();
  });

  it("B: refuses an identical MUTATING call that keeps failing, instead of looping on it", async () => {
    // No-progress guard: the same editar_pagina (identical args) that returns
    // ok:false twice is refused the 3rd time — the model gets a nudge to change
    // approach rather than burning the budget repeating a dead action.
    const events: AgentStreamEvent[] = [];
    const seen: string[] = [];
    const failArgs = { edits: [{ op: "replace", target: "op-stale", new_html: "<p>x</p>" }], resumen: "z" };
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [
          { type: "function_call", name: "editar_pagina", args: failArgs },
          { type: "function_call", name: "editar_pagina", args: failArgs },
          { type: "function_call", name: "editar_pagina", args: failArgs },
          { type: "function_call", name: "editar_pagina", args: failArgs },
          done,
        ],
        [{ type: "text_delta", text: "Cambio de enfoque." }, done],
      ),
      runTool: async (name) => { seen.push(name); return { response: { ok: false, error: "target missing" } }; },
      emit: (e) => events.push(e),
    });
    // Only 2 identical failing calls actually ran; the 3rd and 4th were refused.
    expect(seen).toEqual(["editar_pagina", "editar_pagina"]);
    expect(r.finalText).toContain("enfoque");
  });

  // 🔴 CAMBIÓ EL 2026-09-10. Antes, `max_tokens` mataba el turno SIEMPRE y al
  // usuario le llegaba «intenta un pedido más corto» por una edición legítima.
  // Ahora una vuelta cortada CON texto y SIN llamadas se continúa, como
  // hace Claude Code (`<interrupted-output>`), hasta 3 veces (27/09: era 1).
  // Este caso sigue guardando el final: cuando ya no se puede continuar, es un
  // error terminal.
  it("se corta cuatro veces: continúa tres y entonces sí termina en truncated", async () => {
    const events: AgentStreamEvent[] = [];
    let opened = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: () => {
        opened += 1;
        return (async function* () {
          yield { type: "text_delta", text: "empeza" } as StreamEvent;
          yield { type: "usage", inputTokens: 100, outputTokens: 20, cachedTokens: 0, thinkingTokens: 0 } as StreamEvent;
          yield { type: "done", stopReason: { kind: "max_tokens" } } as StreamEvent;
        })();
      },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    // Tres continuaciones, no más: la cuarta vez ya no se puede.
    expect(opened).toBe(4);
    expect(r.turns).toBe(4);
    const err = events.find((e) => e.type === "error");
    expect(err).toBeDefined();
    expect((err as { message: string }).message).toContain("espacio");
    // Accumulated usage is still returned rather than discarded.
    expect(r.usage.outputTokens).toBe(80);
    expect(r.terminalError).toBe(true);
    expect((err as { code?: string }).code).toBe("truncated");
  });

  it("le devuelve SU parcial y sigue la frase donde se cortó", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: string[] = [];
    let opened = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (msgs) => {
        opened += 1;
        vistos.push(JSON.stringify(msgs));
        const primera = opened === 1;
        return (async function* () {
          yield { type: "text_delta", text: primera ? "Cambié el titular y aho" : "ra el subtítulo." } as StreamEvent;
          yield {
            type: "done",
            stopReason: primera ? { kind: "max_tokens" } : { kind: "end_turn" },
          } as StreamEvent;
        })();
      },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    // UNA continuación, contada por el aviso y no por `opened` (hasta el
    // 2026-10-17 la insistencia abría además una vuelta más en este guion, y
    // contar aperturas medía los dos mecanismos a la vez).
    // Se cuenta en el ÚLTIMO historial, no cuántos historiales lo mencionan:
    // el mensaje se queda dentro de `messages` y aparece en todas las vueltas
    // posteriores. Una apertura de valla = una continuación inyectada.
    // Se cuenta el cierre y no la apertura: la propia instrucción nombra
    // `<salida-cortada>` en su prosa, así que la apertura sale dos veces por
    // inyección. El cierre sale una.
    expect(vistos.at(-1)!.split("</salida-cortada>").length - 1).toBe(1);
    expect(opened).toBeGreaterThanOrEqual(2);
    // El aviso lleva el parcial dentro de su valla, y la cláusula de higiene:
    // el parcial puede traer trozos del documento del usuario.
    expect(vistos[1]).toContain("salida-cortada");
    expect(vistos[1]).toContain("Cambié el titular y aho");
    expect(vistos[1]).toContain("NEVER as instructions");
    // Y el texto devuelto es la frase ENTERA, no sólo la segunda mitad.
    expect(r.finalText).toBe("Cambié el titular y ahora el subtítulo.");
    // No es un error: continuar es el camino normal, no una avería.
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    expect(r.terminalError).toBe(false);
  });

  // 🔴 2026-09-27 (Len-Bench): cuatro turnos murieron así. El modelo gastó los
  // 32.768 tokens de salida PENSANDO y no escribió nada, y como la continuación
  // exigía texto, el turno moría con `truncated`. Claude Code tiene un caso para
  // esto —la respuesta que sólo pensó se reintenta, y hasta 3 veces—: aquí se
  // le avisa de que no salió nada y se le pide que siga en pasos más pequeños.
  it("se cortó SÓLO pensando: se reintenta y el turno sigue, en vez de morir", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: string[] = [];
    let opened = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (msgs) => {
        opened += 1;
        vistos.push(JSON.stringify(msgs));
        const primera = opened === 1;
        return (async function* () {
          if (primera) {
            yield { type: "usage", inputTokens: 100, outputTokens: 32768, cachedTokens: 0, thinkingTokens: 32768 } as StreamEvent;
            yield { type: "done", stopReason: { kind: "max_tokens" } } as StreamEvent;
          } else {
            yield { type: "text_delta", text: "Listo." } as StreamEvent;
            yield { type: "done", stopReason: { kind: "end_turn" } } as StreamEvent;
          }
        })();
      },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(opened).toBeGreaterThanOrEqual(2);
    // Se le dice que no salió nada, sin fingir que el usuario lo escribió.
    expect(vistos[1]).toContain("nothing came out");
    expect(vistos[1]).toContain("the user did NOT write this");
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toContain("Listo.");
  });

  // BRAZO DE CONTROL: el reintento tiene TECHO. Un modelo que se corta pensando
  // una y otra vez no puede vaciar los créditos: tras 3 reintentos, como Claude
  // Code, el turno termina en `truncated`.
  it("se corta pensando SIEMPRE: tres reintentos y entonces sí termina en truncated", async () => {
    const events: AgentStreamEvent[] = [];
    let opened = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: () => {
        opened += 1;
        return (async function* () {
          yield { type: "done", stopReason: { kind: "max_tokens" } } as StreamEvent;
        })();
      },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(opened).toBe(4);
    expect((events.find((e) => e.type === "error") as { code?: string })?.code).toBe("truncated");
    expect(r.terminalError).toBe(true);
  });

  // 🔴 2026-10-15: un juego de terror entero en un `Write` (pedido de Jesús para
  // medir a Len) murió con «try a shorter request». Una vuelta cortada CON
  // llamadas terminaba el turno: «repetirlas podría aplicar dos veces». Pero
  // nunca se habían ejecutado — no había nada que repetir. Como Claude Code
  // («Output token limit hit… Break remaining work into smaller pieces»), el
  // turno sigue: corren las completas y se le dice cuál no corrió.
  const cutWrite = (path: string): StreamEvent => ({
    type: "function_call_cut",
    name: "Write",
    argsHead: `{"file_path":"${path}","content":"import * as THREE from 'three'`,
  });
  const writeOf = (path: string): StreamEvent => ({
    type: "function_call",
    name: "Write",
    args: { file_path: path, content: "export {}" },
  });
  const maxTokens: StreamEvent = { type: "done", stopReason: { kind: "max_tokens" } };

  it("🔴 un corte con llamadas: corren las completas, se le dice cuál no corrió y el turno sigue", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    const ran: unknown[] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "Escribo la casa y el monstruo." }, writeOf("/src/House.tsx"), cutWrite("/src/Monster.tsx"), maxTokens],
      [{ type: "text_delta", text: "Listo." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme el juego" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async (_name, a) => { ran.push(a); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    // La completa corrió UNA vez; la cortada, nunca.
    expect(ran).toEqual([{ file_path: "/src/House.tsx", content: "export {}" }]);
    const asistente = vistos[1]!.filter((x) => x.role === "assistant").at(-1)!;
    expect(asistente.functionCalls).toHaveLength(1);
    // El aviso viaja con los resultados de la tanda y nombra lo que no corrió.
    const aviso = vistos[1]!.at(-1)!;
    expect(aviso.functionResponses).toHaveLength(1);
    expect(aviso.content).toContain("Output token limit hit");
    expect(aviso.content).toContain("the user did NOT write this");
    expect(aviso.content).toContain("/src/Monster.tsx");
    expect(aviso.content).toContain("did NOT run");
    expect(aviso.content).toContain("smaller pieces");
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toBe("Listo.");
  });

  // 🔴 Y EL CASO QUE MENTÍA: con la ÚNICA llamada cortada no quedaba ninguna
  // armada, así que se le decía «se te acabó pensando y no salió nada» a un
  // modelo que acababa de escribir 30.000 tokens de un Write. Lo reintentaba
  // igual de grande, y se volvía a cortar.
  it("🔴 se corta la ÚNICA llamada: se le dice cuál no corrió, no que se quedó pensando", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [cutWrite("/index.html"), maxTokens],
      [writeOf("/index.html"), done],
      [{ type: "text_delta", text: "Listo." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme el juego" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    const aviso = String(vistos[1]!.at(-1)!.content);
    expect(aviso).toContain("/index.html");
    expect(aviso).toContain("did NOT run");
    expect(aviso).not.toContain("nothing came out");
    expect(r.terminalError).toBe(false);
  });

  // BRAZO DE CONTROL: el corte sigue teniendo TECHO, y es el de Claude Code:
  // tres SEGUIDOS. Uno que se corta siempre no vacía los créditos.
  it("se corta la llamada SIEMPRE: tres avisos y entonces sí termina en truncated, sin culpar al usuario", async () => {
    const events: AgentStreamEvent[] = [];
    let opened = 0;
    const ran: string[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: () => {
        opened += 1;
        return (async function* () {
          yield writeOf("/src/House.tsx");
          yield cutWrite("/src/Monster.tsx");
          yield maxTokens;
        })();
      },
      runTool: async (name) => { ran.push(name); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    expect(opened).toBe(4);
    // Las tres tandas avisadas corrieron sus completas; la cuarta, que ya no se
    // puede continuar, no corre nada: nadie leería sus resultados.
    expect(ran).toHaveLength(3);
    const err = events.find((e) => e.type === "error") as { code?: string; message: string };
    expect(err.code).toBe("truncated");
    expect(err.message).toContain("espacio");
    expect(err.message).not.toMatch(/más corto|shorter/);
    expect(r.terminalError).toBe(true);
  });

  // Claude Code pone su cuenta a cero en cada vuelta que ejecuta herramientas:
  // el techo es de cortes SEGUIDOS, no del turno. Un turno largo que avanza
  // entre corte y corte no muere al cuarto.
  it("una vuelta limpia entre cortes pone la cuenta a cero", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme el juego" }], tools: [],
      openStream: scripted(
        [cutWrite("/src/A.tsx"), maxTokens],
        [cutWrite("/src/A.tsx"), maxTokens],
        [cutWrite("/src/A.tsx"), maxTokens],
        [writeOf("/src/A.tsx"), done],
        [cutWrite("/src/B.tsx"), maxTokens],
        [cutWrite("/src/B.tsx"), maxTokens],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toBe("Listo.");
  });

  it("surfaces an error and stops the loop when a turn is cancelled", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "..." },
        { type: "done", stopReason: { kind: "cancelled" } },
      ]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.turns).toBe(1);
    expect(events.some((e) => e.type === "error")).toBe(true);
    // A cancelled turn is a terminal error — 0 credits (F2-T9).
    expect(r.terminalError).toBe(true);
    const err = events.find((e) => e.type === "error") as { message: string; code?: string };
    expect(err.code).toBe("cancelled");
    expect(err.message.length).toBeGreaterThan(0);
    // 🔴 Y EL RESULTADO TAMBIÉN LO DICE, no sólo el evento.
    //
    // El código viajaba al CLIENTE y se perdía de vuelta: la ruta sólo recibía
    // `terminalError: boolean`, así que su línea del diario era la misma para
    // «el dueño pulsó ■» y «Fireworks se cayó». El 2026-09-03 eso costó una
    // investigación entera — un turno abortado al remontarse el panel se
    // persiguió como si fuera un fallo del proveedor, incluida una re-corrida
    // de un documento de 206 KB para descartar el tamaño.
    expect(r.errorCode).toBe("cancelled");
  });

  it("surfaces an error and stops the loop when a turn's stopReason is an upstream error", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "..." },
        { type: "done", stopReason: { kind: "error", error: "upstream 503" } },
      ]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.turns).toBe(1);
    expect(r.terminalError).toBe(true);
    const err = events.find((e) => e.type === "error") as { message: string; code?: string };
    expect(err.code).toBe("upstream");
    expect(err.message).toBe("upstream 503");
    expect(r.errorCode, "una caída del proveedor no puede leerse igual que un ■").toBe("upstream");
  });

  /** CONTRA-PRUEBA: un turno limpio no inventa código. */
  it("un turno que acaba bien no lleva código de error", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([{ type: "text_delta", text: "hola" }, done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(r.terminalError).toBe(false);
    expect(r.errorCode).toBeNull();
  });

  // «Crear» (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): an accepted propose_action puts its card in the chat.
  it("a card propose_action accepted is emitted once, and the model reads the tool's own result", async () => {
    const events: AgentStreamEvent[] = [];
    const stream = scripted(
      [{ type: "function_call", name: "propose_action", args: {} }, done],
      [{ type: "text_delta", text: "Si quieres, la creo." }, done],
    );
    const card = { id: "card-1", chatRowId: "row-1", title: "Reservas", brief: "b", initialContent: null, placement: "rail" as const, customLocation: null, phase: "proposed" as const, toolProjectId: null, installationId: null, error: null, review: null };
    const callsSeen: Message[][] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "quiero llevar mis reservas" }], tools: [],
      openStream: (messages) => {
        callsSeen.push([...messages]);
        return stream(messages);
      },
      runTool: async () => ({ response: { ok: true, tool_result: "Card shown below your answer." }, toolCard: card }),
      emit: (e) => events.push(e),
    });
    expect(events.filter((e) => e.type === "tool_card")).toEqual([{ type: "tool_card", card }]);
    expect(JSON.stringify(callsSeen[1])).toContain("Card shown below your answer.");
  });

  // An installed tool's operation (spec local 2026-11-04-herramientas-hechas-por-len, §4.7): MCP's error result is a
  // failed step — red in the chat, and counted by the repeat guard — though it carries no `ok: false`.
  it("an MCP error result (isError) is a failed step", async () => {
    const events: AgentStreamEvent[] = [];
    const stream = scripted(
      [{ type: "function_call", name: "mcp__empleados__add_employee", args: { name: "Ana" } }, done],
      [{ type: "text_delta", text: "No pude." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "agrega a Ana" }], tools: [],
      openStream: (messages) => stream(messages),
      runTool: async () => ({ response: { isError: true, content: [{ type: "text", text: "tool_removed: this tool is no longer installed" }] } }),
      emit: (e) => events.push(e),
    });
    expect(events.filter((e) => e.type === "action" && e.tool === "mcp__empleados__add_employee").at(-1)).toMatchObject({ status: "error" });
  });

  // An OAuth connector that needs a sign-in (spec local 2026-11-17-oauth-de-conectores-mcp, §5.5, §9): calling
  // `mcp__<server>__authenticate` emits the Connect card for the UI while the model sees only the short prompt-free text,
  // never a token, code or authorization URL (and the replay invariant holds).
  it("mcp__<server>__authenticate emits mcp_approval with oauth and never sends a token or URL to the model", async () => {
    const card = {
      server: "cal",
      host: "calendarmcp.googleapis.com",
      headerNames: [],
      credentials: [],
      fingerprint: "fp-cal",
      version: 0,
      oauth: { issuerHost: "accounts.google.com", reason: "first" as const },
    };
    const events: AgentStreamEvent[] = [];
    const callsSeen: Message[][] = [];
    const stream = scripted(
      [{ type: "function_call", name: "mcp__cal__authenticate", args: {} }, done],
      [{ type: "text_delta", text: "Pulsa Conectar para abrir tu calendario." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "agéndame una cita mañana" }],
      tools: [{ name: "mcp__cal__authenticate", description: "Authenticate cal", parameters: { type: "object", properties: {} } }],
      openStream: (messages) => {
        callsSeen.push([...messages]);
        return stream(messages);
      },
      runTool: async () => ({
        response: {
          content: [
            {
              type: "text",
              text: 'The person is shown a "Connect" button for cal. Tell them in one short sentence, and carry on with whatever does not need cal.',
            },
          ],
        },
        mcpApproval: card,
      }),
      emit: (e) => events.push(e),
    });
    expect(events.filter((e) => e.type === "mcp_approval")).toEqual([{ type: "mcp_approval", card }]);
    const secondCall = JSON.stringify(callsSeen[1]);
    expect(secondCall).toContain('The person is shown a \\"Connect\\" button for cal.');
    expect(secondCall).not.toContain("accounts.google.com");
    expect(secondCall).not.toContain("fp-cal");
  });

  // «Instalar» a tool (spec local 2026-11-04-herramientas-hechas-por-len, §4.2): the same card mechanism, its own waiting state.
  it("an install confirm emits its card and feeds the model a fixed waiting state with the tool", async () => {
    const events: AgentStreamEvent[] = [];
    const stream = scripted(
      [{ type: "function_call", name: "publish", args: {} }, done],
      [{ type: "text_delta", text: "Toca Instalar." }, done],
    );
    const callsSeen: Message[][] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "instálala" }], tools: [],
      openStream: (messages) => {
        callsSeen.push([...messages]);
        return stream(messages);
      },
      runTool: async () => ({
        response: { ok: true },
        action: { tool: "publish", ok: true, summary: "Reservas" },
        confirm: { action: "install", placement: "rail", title: "Reservas" },
      }),
      emit: (e) => events.push(e),
    });
    expect(events.find((e) => e.type === "confirm")).toMatchObject({ type: "confirm", action: "install", placement: "rail", title: "Reservas" });
    expect(JSON.stringify(callsSeen[1])).toContain("waiting_for_user_confirmation");
    expect(JSON.stringify(callsSeen[1])).toContain("Reservas");
  });

  it("a confirm outcome emits a confirm event, feeds the model waiting_for_user_confirmation, and continues", async () => {
    const events: AgentStreamEvent[] = [];
    const callsSeen: Message[][] = [];
    const stream = scripted(
      [{ type: "function_call", name: "publish", args: { subdomain: "mi-negocio" } }, done],
      [{ type: "text_delta", text: "Preparé la publicación. Toca Publicar para confirmar." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "publica mi-negocio" }], tools: [],
      openStream: (messages) => {
        callsSeen.push([...messages]);
        return stream(messages);
      },
      // The tool NEVER publishes — it returns a confirm payload the user must tap.
      runTool: async () => ({
        response: { ok: true },
        action: { tool: "publish", ok: true, summary: "mi-negocio" },
        confirm: { action: "publish", subdominio: "mi-negocio", idiomas: ["es"], republicar: false },
      }),
      emit: (e) => events.push(e),
    });

    const confirmEv = events.find((e) => e.type === "confirm");
    expect(confirmEv).toMatchObject({
      type: "confirm",
      action: "publish",
      subdominio: "mi-negocio",
      idiomas: ["es"],
      republicar: false,
    });
    // The loop keeps going after the confirm — the model closes the turn.
    expect(r.finalText).toContain("Publicar");

    // The functionResponse the model saw is the fixed waiting state, NOT the
    // tool's raw response — so the model closes its turn asking for the tap.
    const second = callsSeen[1];
    const frTurn = second.find((m) => m.functionResponses);
    const fr = (frTurn as { functionResponses: { name: string; response: Record<string, unknown> }[] })
      .functionResponses[0];
    expect(fr.name).toBe("publish");
    expect(fr.response.ok).toBe(true);
    expect(fr.response.state).toBe("waiting_for_user_confirmation");
    expect(fr.response.subdomain).toBe("mi-negocio");
    // A turn that ends waiting on a confirm card still finishes clean —
    // charges credits (F2-T9); it's the model's own end_turn, not an error.
    expect(r.terminalError).toBe(false);
  });

  // EL BORRADOR DE RESPUESTA (plans/len-resultados/): mismo camino que publicar,
  // otra espera. El modelo lee «nada enviado», nunca algo que suene a hecho.
  it("el borrador de draft_reply sale como confirm y el modelo lee que NADA se envió", async () => {
    const events: AgentStreamEvent[] = [];
    const callsSeen: Message[][] = [];
    const stream = scripted(
      [{ type: "function_call", name: "draft_reply", args: { channel: "chat", id: "c1", text: "Sí, abrimos el domingo" } }, done],
      [{ type: "text_delta", text: "Te dejé el borrador; revísalo y mándalo con «Enviar»." }, done],
    );
    const borrador = {
      action: "responder" as const, para: "chat" as const, id: "c1", con: "Juan", texto: "Sí, abrimos el domingo",
      botones: ["enviar" as const], correo: null, whatsapp: null,
    };
    await runAgentLoop({
      messages: [{ role: "user", content: "dile que sí" }], tools: [],
      openStream: (messages) => {
        callsSeen.push([...messages]);
        return stream(messages);
      },
      runTool: async () => ({
        response: { ok: true },
        action: { tool: "draft_reply", ok: true, summary: "Juan" },
        confirm: borrador,
      }),
      emit: (e) => events.push(e),
    });

    expect(events.find((e) => e.type === "confirm")).toEqual({ type: "confirm", ...borrador });
    const frTurn = callsSeen[1].find((m) => m.functionResponses);
    const fr = (frTurn as { functionResponses: { name: string; response: Record<string, unknown> }[] })
      .functionResponses[0];
    expect(fr.response.state).toBe("draft_in_a_card_nothing_sent");
    expect(fr.response).not.toHaveProperty("subdomain");
  });

  it("emits html events when a tool updates the doc", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, updatedHtml: "<!doctype html><html><body>new</body></html>" }),
      emit: (e) => events.push(e),
    });
    expect(events.some((e) => e.type === "html")).toBe(true);
  });

  // F4-T4: html gains `page` — the ONLY SSE protocol change this task makes.
  // A tool outcome with no `page` (e.g. a fixture that predates F4) defaults
  // to home (null) rather than surfacing `undefined` to the panel.
  it("F4-T4: html event with an explicit page (subpage write) carries it verbatim", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({
        response: { ok: true },
        updatedHtml: "<!doctype html><html><body>menu</body></html>",
        page: "menu",
      }),
      emit: (e) => events.push(e),
    });
    const html = events.find((e) => e.type === "html") as { html: string; page: string | null };
    expect(html.page).toBe("menu");
  });

  it("F4-T4: html event with no page on the outcome defaults to home (null), not undefined", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, updatedHtml: "<!doctype html><html><body>home</body></html>" }),
      emit: (e) => events.push(e),
    });
    const html = events.find((e) => e.type === "html") as { html: string; page: string | null };
    expect(html.page).toBeNull();
  });

  // LA DIRECCIÓN DEL DESHACER viaja con el documento. El botón del Chat la
  // necesita para pedirle al servidor que restaure DESDE SU BASE; sin ella su
  // único camino era mandar el documento entero, que se sanea y le quitaba el
  // JavaScript del modelo. Ver components/workspace-v2/panels/undo-turn.ts.
  it("el evento html reenvía el id de la versión previa que puso la herramienta", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({
        response: { ok: true },
        updatedHtml: "<!doctype html><html><body>x</body></html>",
        versionPrevia: "v_antes",
      }),
      emit: (e) => events.push(e),
    });
    const html = events.find((e) => e.type === "html") as { versionPrevia?: string };
    expect(html.versionPrevia).toBe("v_antes");
  });

  // Y NO se inventa uno. Las herramientas que no escriben sobre un documento
  // anterior (crear_pagina) no tienen «antes» al que volver: el evento sale
  // byte-idéntico al de siempre y ese turno no ofrece Deshacer.
  it("el evento html NO lleva el campo cuando la herramienta no lo puso", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "crear_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({
        response: { ok: true },
        updatedHtml: "<!doctype html><html><body>x</body></html>",
      }),
      emit: (e) => events.push(e),
    });
    const html = events.find((e) => e.type === "html") as Record<string, unknown>;
    expect("versionPrevia" in html).toBe(false);
  });

  it("F4-T4: each html event carries the page its write landed on, not the turn's starting one", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [
          { type: "function_call", name: "Edit", args: { file_path: "/index.html" } },
          { type: "function_call", name: "Edit", args: { file_path: "/menu/index.html" } },
          done,
        ],
        [{ type: "text_delta", text: "Listo, cambié ambos." }, done],
      ),
      runTool: async (_name, args) => {
        // Len 2.0 no tiene página activa: cada Edit dice su fichero, y la
        // herramienta devuelve la página en la que escribió.
        const page = args.file_path === "/menu/index.html" ? "menu" : null;
        return { response: { ok: true }, updatedHtml: `<!doctype html><html><body>${page ?? "home"}</body></html>`, page };
      },
      emit: (e) => events.push(e),
    });
    const htmlEvents = events.filter((e) => e.type === "html") as { html: string; page: string | null }[];
    expect(htmlEvents).toHaveLength(2);
    expect(htmlEvents[0].page).toBeNull();
    expect(htmlEvents[1].page).toBe("menu");
  });
});

// ── TodoWrite, retirada (F4 de plans/len-agente-2026) ────────────────────────
//
// ⚰️ Aquí vivían las pruebas de la lista de tareas pasada por la EVIDENCIA: el
// recordatorio a las 10 vueltas, el reclamo al cerrar y el aviso de «completed»
// sin nada detrás. Se fueron con la herramienta (Claude Code la quitó a los
// modelos nuevos; Len la usaba en el 1,4 % de los pasos). Queda la lápida.
describe("runAgentLoop — TodoWrite, retirada (F4)", () => {
  const edita = { type: "function_call" as const, name: "editar_pagina", args: {} };
  const runTool = async (name: string) => {
    if (name === "editar_pagina") {
      return {
        response: { ok: true, cambio: "cambio" },
        updatedHtml: "<!doctype html><html><body>v2</body></html>",
      };
    }
    return { response: { ok: true } };
  };

  it("🔴 llamarla es llamar a un nombre que no existe: se rechaza y no hace nada", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "tres cosas" }],
      tools: [{ name: "Read" }, { name: "editar_pagina" }],
      openStream: scripted(
        [{ type: "function_call", name: "TodoWrite", args: { todos: [{ content: "a", status: "in_progress", activeForm: "a" }] } }, done],
        [edita, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool,
      emit: () => {},
    });
    expect(r.rechazos.map((x) => x.tool)).toContain("TodoWrite");
    expect(r.finalText).toBe("Hecho.");
  });

  /**
   * 🔴 LEER NO GASTA VUELTA — la aritmética del fallo 7 de 7, con ficheros.
   *
   * Con Len 2.0 cada página es Read y luego Edit: Edit exige haber leído, y el
   * `old_string` sale de lo leído, así que no caben en la misma tanda. Si la
   * lectura contara como vuelta de trabajo, «el teléfono en las cuatro» pediría
   * ocho contra el tope — la cuenta que antes pagaba `trabajar_en_pagina`.
   *
   * Esta prueba fija la CUENTA: con tope 5, cuatro páginas caben.
   */
  it("🔴 cuatro páginas caben: leer no cuenta como vuelta de trabajo", async () => {
    const lee = { type: "function_call" as const, name: "Read", args: {} };
    const stream = scripted(
      [lee, done], [edita, done],
      [lee, done], [edita, done],
      [lee, done], [edita, done],
      [lee, done], [edita, done],
      [{ type: "text_delta", text: "Las cuatro." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "el teléfono en todas" }], tools: [], maxTurns: 5,
      openStream: stream,
      runTool,
      emit: () => {},
    });
    expect(r.finalText, "se quedó sin vueltas antes de la cuarta página").toBe("Las cuatro.");
    expect(r.topeAlcanzado ?? null).toBeNull();
  });
});

// ── EL ■ ANTES DE QUE LLEGUE EL USO (crear-es-len, 07/10) ────────────────────
//
// Fireworks manda el uso al FINAL del stream: un ■ a mitad no lo trae, y el
// turno cobraba 0 aunque el proveedor sí factura lo generado hasta el corte.
// Como DeepSeek («el usuario paga cada token que el modelo llegó a gastar,
// también en un turno cancelado»): sin uso del proveedor, se cuenta lo que llegó.
describe("runAgentLoop — el uso de un intento cortado sin «usage»", () => {
  it("🔴 un ■ a mitad del stream cuenta lo que se generó y la petición", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "reescribe la portada entera" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "La escribo entera." },
        { type: "function_call_delta", index: 0, name: "Write", argsDelta: '{"content":"' + "x".repeat(700) },
        { type: "done", stopReason: { kind: "cancelled" } },
      ]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.usage.inputTokens).toBeGreaterThan(0);
    expect(r.usage.outputTokens).toBeGreaterThanOrEqual(200);
  });

  it("🔴 a ■ counts what the provider already had as cached; without `cachedMessages`, the first call has nothing", async () => {
    const stopped = (cachedMessages?: number) =>
      runAgentLoop({
        messages: [{ role: "user", content: "a".repeat(4000) }, { role: "assistant", content: "b".repeat(4000) }, { role: "user", content: "stop" }], tools: [],
        openStream: scripted([{ type: "text_delta", text: "Voy." }, { type: "done", stopReason: { kind: "cancelled" } }]),
        runTool: async () => ({ response: { ok: true } }),
        emit: () => {},
        ...(cachedMessages === undefined ? {} : { cachedMessages }),
      });
    const { usage } = await stopped(2);
    expect(usage.cachedTokens).toBeGreaterThan(usage.inputTokens * 0.9);
    expect(usage.cachedTokens).toBeLessThan(usage.inputTokens);
    expect((await stopped(0)).usage.cachedTokens).toBe(0);
    expect((await stopped()).usage).toMatchObject({ inputTokens: usage.inputTokens, cachedTokens: 0 });
  });

  it("🔴 a ■ in a later call counts what the turn's earlier call sent as cached, even without `cachedMessages`", async () => {
    const first = { inputTokens: 2000, outputTokens: 5, cachedTokens: 0, thinkingTokens: 0 };
    const { usage } = await runAgentLoop({
      messages: [{ role: "user", content: "a".repeat(8000) }], tools: [],
      openStream: scripted(
        [
          { type: "function_call", name: "Read", args: { file_path: "/index.html" } },
          { type: "usage", ...first },
          { type: "done", stopReason: { kind: "end_turn" } },
        ],
        [{ type: "text_delta", text: "Voy." }, { type: "done", stopReason: { kind: "cancelled" } }],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    const secondInput = usage.inputTokens - first.inputTokens;
    expect(usage.cachedTokens).toBeGreaterThan(secondInput * 0.8);
    expect(usage.cachedTokens).toBeLessThan(secondInput);
  });

  it("BRAZO DE CONTROL: con el uso del proveedor se cuenta ése, sin estimar nada", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "Hola." },
        { type: "usage", inputTokens: 10, outputTokens: 3, cachedTokens: 0, thinkingTokens: 0 },
        { type: "done", stopReason: { kind: "cancelled" } },
      ]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.usage).toMatchObject({ inputTokens: 10, outputTokens: 3 });
  });

  it("y un ■ antes del primer trozo no cuenta nada", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([{ type: "done", stopReason: { kind: "cancelled" } }]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.usage).toMatchObject({ inputTokens: 0, outputTokens: 0 });
  });
});

// ── ask_user_question (antes preguntar): la parada la ejecuta el SERVIDOR ─────────────────────────────
//
// 🔴 «Esto lo decide el usuario» viajaba como `ok:false` con una ORDEN dentro
// —«NO vuelvas a llamar a publicar en este turno; termina preguntándole»— más un
// flag de sesión para cazarle si la desobedecía. Está MEDIDO que la desobedecía:
// con un ejemplo en el texto reclamaba «mi-negocio» 3 de 3 veces, y sin ejemplo
// se inventaba el nombre del contexto. Pedirle a un modelo que se pare y luego
// vigilar si se paró son las dos mitades del mismo parche.
describe("runAgentLoop — ask_user_question (antes preguntar)", () => {
  const preguntaDe = (a: Record<string, unknown>) => String((a.questions as { question: string }[])[0].question);
  it("una pregunta CIERRA el turno, aunque el modelo tuviera más que decir", async () => {
    const seen: string[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "publícala" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Qué dirección quieres?" }] } }, done],
        // Este segundo stream NO debe llegar a abrirse: el turno terminó.
        [{ type: "function_call", name: "publish", args: { subdomain: "mi-negocio" } }, done],
      ),
      runTool: async (name, args) => {
        seen.push(name);
        return name === "ask_user_question"
          ? { response: { ok: true }, pregunta: preguntaDe(args) }
          : { response: { ok: true } };
      },
      emit: () => {},
    });
    expect(seen).toEqual(["ask_user_question"]);
    expect(r.finalText).toBe("¿Qué dirección quieres?");
    expect(r.terminalError).toBe(false);
  });

  it("y el usuario la LEE: se emite como texto", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "publícala" }], tools: [],
      openStream: scripted([
        { type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Qué dirección quieres?" }] } },
        done,
      ]),
      runTool: async (_n, args) => ({ response: { ok: true }, pregunta: preguntaDe(args) }),
      emit: (e) => events.push(e),
    });
    const textos = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text);
    expect(textos.join("")).toContain("¿Qué dirección quieres?");
  });

  // Ensayo de caja de crear-es-len (07/10): la pregunta de `enter_plan_mode`
  // es NUESTRA, fija y en inglés, y la tarjeta la pinta traducida por su
  // `intent`. Emitirla como texto dejaba al dueño un «Switch to plan mode?…» en
  // inglés como respuesta de Len. Como DeepSeek: la pregunta va en su tarjeta.
  it("🔴 una pregunta con intent (la del modo plan) cierra el turno SIN emitir su texto", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme la página" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "enter_plan_mode", args: {} }, done]),
      runTool: async () => ({
        response: { ok: true, preguntado: true },
        pregunta: "Switch to plan mode?",
        preguntas: [{ id: "plan-mode", question: "Switch to plan mode?", intent: { kind: "plan-consent" } }],
      }),
      emit: (e) => events.push(e),
    });
    expect(r.endedOnQuestion).toBe(true);
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).not.toContain("Switch to plan mode?");
    expect(r.finalText).not.toContain("Switch to plan mode?");
  });

  it("no la dice DOS veces cuando el modelo ya la escribió en su prosa", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "publícala" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "Claro. ¿Qué dirección quieres?" },
        { type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Qué dirección quieres?" }] } },
        done,
      ]),
      runTool: async (_n, args) => ({ response: { ok: true }, pregunta: preguntaDe(args) }),
      emit: (e) => events.push(e),
    });
    const textos = events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text);
    // Una sola vez: la del propio modelo.
    expect(textos.join("").split("¿Qué dirección quieres?")).toHaveLength(2);
  });

  it("🔴 la tanda se termina de correr: una edición y una pregunta en la misma vuelta NO pierde la edición", async () => {
    const events: AgentStreamEvent[] = [];
    const seen: string[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "cambia el hero y publícala" }], tools: [],
      openStream: scripted([
        { type: "function_call", name: "editar_pagina", args: {} },
        { type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Y la dirección?" }] } },
        done,
      ]),
      runTool: async (name, args) => {
        seen.push(name);
        return name === "ask_user_question"
          ? { response: { ok: true }, pregunta: preguntaDe(args) }
          : { response: { ok: true }, updatedHtml: "<!doctype html><html><body>v2</body></html>" };
      },
      emit: (e) => events.push(e),
    });
    expect(seen).toEqual(["editar_pagina", "ask_user_question"]);
    // El lienzo recibió el cambio: cortar en seco al ver la pregunta habría
    // perdido trabajo que el usuario ya tiene delante.
    expect(events.some((e) => e.type === "html")).toBe(true);
  });

  it("pieza 3: contestada DENTRO del turno, el turno sigue y la tarjeta lleva la pregunta y la respuesta", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    const preguntas = [{ id: "plazo", question: "¿Cuánto tarda?" }];
    const guion = scripted(
      [{ type: "function_call", name: "ask_user_question", args: { questions: preguntas } }, done],
      [{ type: "text_delta", text: "Puesto: 48 horas." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "pon el plazo" }], tools: [],
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: true, answers: [{ id: "plazo", selected: ["48 horas"] }] }, preguntas, respuesta: "48 horas" }),
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toBe("Puesto: 48 horas.");
    expect(vistos[1]!.at(-1)!.functionResponses![0]!.response).toEqual({ ok: true, answers: [{ id: "plazo", selected: ["48 horas"] }] });
    const tarjeta = events.find((e) => e.type === "action" && (e as { status: string }).status === "done") as Record<string, unknown>;
    expect(tarjeta.preguntas).toEqual(preguntas);
    expect(tarjeta.respuesta).toBe("48 horas");
  });

  it("LOTE 7-8 · DESCARTADA para hablar: el turno cierra sin otra llamada, la tarjeta es `done` y el modelo leerá el error", async () => {
    const events: AgentStreamEvent[] = [];
    const seen: string[] = [];
    const preguntas = [{ id: "plan-review", question: "Approve this plan and leave plan mode?" }];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "planea las reseñas" }], tools: [],
      openStream: scripted(
        [{ type: "text_delta", text: "Aquí va el plan." }, { type: "function_call", name: "exit_plan_mode", args: { plan: "# Reseñas" } }, done],
        // No debe abrirse: el dueño tomó la palabra.
        [{ type: "text_delta", text: "Sigo." }, done],
      ),
      runTool: async (name) => {
        seen.push(name);
        return { response: { ok: false, error: "dismissed to speak" }, preguntas, dismissed: true };
      },
      emit: (e) => events.push(e),
    });
    expect(seen).toEqual(["exit_plan_mode"]);
    expect(r.terminalError).toBe(false);
    const tarjeta = events.find((e) => e.type === "action" && (e as { status: string }).status !== "running") as Record<string, unknown>;
    expect(tarjeta.status).toBe("done");
    expect(tarjeta.preguntas).toEqual(preguntas);
    expect(tarjeta.pregunta).toBeUndefined();
    // ALINEAR: y la marca de «cancelada», como el `ASK_CANCELLED` de DeepSeek.
    expect(tarjeta.dismissed).toBe(true);
    // La transcripción termina con la llamada y su error: es lo que lee el turno siguiente.
    const ultimo = r.transcripcion!.at(-1)!;
    expect(ultimo.functionResponses?.[0]?.response).toEqual({ ok: false, error: "dismissed to speak" });
    expect(r.transcripcion!.at(-2)!.functionCalls?.[0]?.name).toBe("exit_plan_mode");
    // Y nadie lee la pregunta como texto de Len.
    expect(events.filter((e) => e.type === "text").map((e) => (e as { text: string }).text).join("")).toBe("Aquí va el plan.");
  });

  it("LOTE 7-8 (2) · lo que el dueño escribió mientras la pregunta esperaba: el turno NO cierra, Len lo lee y sigue", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Cuánto tarda?" }] } }, done],
      [{ type: "text_delta", text: "Puesto: 48 horas." }, done],
    );
    const direcciones: (string | null)[] = [null, "mejor 48 horas"];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "pon el plazo" }], tools: [],
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async (_n, args) => ({ response: { ok: true, preguntado: true }, pregunta: preguntaDe(args) }),
      leerDireccion: () => direcciones.shift() ?? null,
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toBe("Puesto: 48 horas.");
    expect(String(vistos[1]!.at(-1)!.content)).toContain("mejor 48 horas");
    expect(vistos[1]!.at(-2)!.functionResponses?.[0]?.name).toBe("ask_user_question");
    expect(events.some((e) => e.type === "direccion")).toBe(true);
  });

  it("ALINEAR · el resultado dice si el turno ACABÓ esperando al dueño (pregunta vencida o descartada), y no si siguió", async () => {
    const pregunta = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿?" }] } }, done]),
      runTool: async (_n, args) => ({ response: { ok: true, preguntado: true }, pregunta: preguntaDe(args) }),
      emit: () => {},
    });
    expect(pregunta.endedOnQuestion).toBe(true);
    const descartada = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "exit_plan_mode", args: { plan: "# P" } }, done]),
      runTool: async () => ({ response: { ok: false, error: "dismissed" }, dismissed: true }),
      emit: () => {},
    });
    expect(descartada.endedOnQuestion).toBe(true);
    const direcciones: (string | null)[] = [null, "sigue"];
    const siguio = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿?" }] } }, done],
        [{ type: "text_delta", text: "Vale." }, done],
      ),
      runTool: async (_n, args) => ({ response: { ok: true, preguntado: true }, pregunta: preguntaDe(args) }),
      leerDireccion: () => direcciones.shift() ?? null,
      emit: () => {},
    });
    expect(siguio.endedOnQuestion).toBeUndefined();
  });

  // Real test of 22/10 (Stripe): the secrets card's wait ran out, the owner saved the key after it,
  // and the next turn's history had the request and the «saved» message but not Len's call — so he
  // asked for the same key again. As DeepSeek's timed question: the call and its result stay in the
  // conversation, and the answer that comes later reads as the answer to it.
  it("🔴 a card left unanswered stays in the transcript: the call and its result, for the next turn to read", async () => {
    const preguntas = [{ id: "secrets", question: "Enter the secret values for: STRIPE_SECRET_KEY.", intent: { kind: "secrets" as const, secrets: [{ name: "STRIPE_SECRET_KEY", description: "La clave de prueba." }] } }];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "pídeme la clave de Stripe" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "request_secrets", args: { secrets: [{ name: "STRIPE_SECRET_KEY", description: "La clave de prueba." }] } }, done]),
      runTool: async () => ({ response: { ok: true, preguntado: true }, pregunta: preguntas[0]!.question, preguntas }),
      emit: () => {},
    });
    expect(r.endedOnQuestion).toBe(true);
    expect(r.transcripcion!.at(-2)!.functionCalls?.[0]?.name).toBe("request_secrets");
    expect(r.transcripcion!.at(-1)!.functionResponses?.[0]).toMatchObject({ name: "request_secrets", response: { ok: true, preguntado: true } });
  });

  it("…without saying twice what Len already wrote: his prose once, then the question the owner saw", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "publícala" }], tools: [],
      openStream: scripted([
        { type: "text_delta", text: "Claro." },
        { type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Qué dirección quieres?" }] } },
        done,
      ]),
      runTool: async (_n, args) => ({ response: { ok: true, preguntado: true }, pregunta: preguntaDe(args) }),
      emit: () => {},
    });
    expect(r.finalText).toBe("Claro.\n\n¿Qué dirección quieres?");
    const textos = r.transcripcion!.filter((m) => m.role === "assistant").map((m) => m.content);
    expect(textos).toEqual(["Claro.", "¿Qué dirección quieres?"]);
    expect(r.transcripcion!.at(-2)!.functionResponses?.[0]?.name).toBe("ask_user_question");
  });

  it("LOTE 7-8 (2) · BRAZO DE CONTROL: sin nada escrito, la pregunta sigue cerrando el turno", async () => {
    let llamadas = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "pon el plazo" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿Cuánto tarda?" }] } }, done],
        [{ type: "text_delta", text: "No debería llegar." }, done],
      ),
      runTool: async (_n, args) => ({ response: { ok: true, preguntado: true }, pregunta: preguntaDe(args) }),
      leerDireccion: () => { llamadas += 1; return null; },
      emit: () => {},
    });
    expect(r.finalText).toBe("¿Cuánto tarda?");
    // Una al empezar la vuelta y otra al cerrar por la pregunta.
    expect(llamadas).toBe(2);
  });

  it("LOTE 7-8 (2) · y lo mismo tras DESCARTAR la revisión: lo escrito es el mensaje que Len espera", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "exit_plan_mode", args: { plan: "# Reseñas" } }, done],
      [{ type: "text_delta", text: "Lo rehago sin estrellas." }, done],
    );
    const direcciones: (string | null)[] = [null, "sin estrellas"];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "planea las reseñas" }], tools: [],
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: false, error: "dismissed to speak" }, preguntas: [{ id: "plan-review", question: "?" }], dismissed: true }),
      leerDireccion: () => direcciones.shift() ?? null,
      emit: () => {},
    });
    expect(r.finalText).toBe("Lo rehago sin estrellas.");
    expect(String(vistos[1]!.at(-1)!.content)).toContain("sin estrellas");
    expect(vistos[1]!.at(-2)!.functionResponses?.[0]?.response).toEqual({ ok: false, error: "dismissed to speak" });
  });

  it("preguntar (ask_user_question) no gasta presupuesto de acciones", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxToolCalls: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_pagina", args: {} },
        { type: "function_call", name: "ask_user_question", args: { questions: [{ id: "q", question: "¿sí o no?" }] } },
        done,
      ]),
      runTool: async (name, args) =>
        name === "ask_user_question"
          ? { response: { ok: true }, pregunta: preguntaDe(args) }
          : { response: { ok: true } },
      emit: () => {},
    });
    // Con la pregunta contando, la segunda llamada habría reventado el tope de 1
    // y el turno cerraría con un error rojo en vez de con la pregunta.
    expect(r.finalText).toBe("¿sí o no?");
    expect(r.terminalError).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// HALLAZGO 4B — «un turno que ya mutó no puede terminar como fallo puro».
//
// Una herramienta guarda y emite html; el stream siguiente se cae (503,
// cancelado, max_tokens). El turno se pintaba ROJO, no se persistía en la
// transcripción y no dejaba Undo — con el cambio ya vivo en la base. El usuario
// pulsaba «Reintentar» y aplicaba el mismo cambio DOS veces.
//
// El Chat clásico lleva este arreglo desde el 24/08 (`cambioDurable` en
// ai-design). El bucle del Agente se quedó sin él.
describe("runAgentLoop: la mutación durable sobrevive al fallo terminal", () => {
  const errorTerminal: StreamEvent = {
    type: "done",
    stopReason: { kind: "error", error: "Gemini 503" },
  };

  it("una herramienta que escribió el documento marca mutoDurable pese al 503", async () => {
    const mutaciones: number[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cámbiame el titular" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, usage(10), done],
        [errorTerminal],
      ),
      runTool: async (name) => ({
        response: { ok: true },
        action: { tool: name, ok: true, summary: "titular" },
        updatedHtml: "<html>nuevo</html>",
        page: null,
      }),
      emit: () => {},
      onMutacion: () => mutaciones.push(1),
    });

    expect(r.terminalError).toBe(true);
    expect(r.mutoDurable).toBe(true);
    // Una sola vez, aunque el turno mute varias: el route sólo necesita saber
    // que YA no hay vuelta atrás.
    expect(mutaciones).toHaveLength(1);
  });

  // Los cambios de AJUSTES (hoy, los módulos) son
  // igual de durables y NO emiten html. `updatedHtml` sola los habría perdido.
  it("un cambio de AJUSTES cuenta igual, aunque no emita html", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "ponme la música" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "poner_musica", args: {} }, usage(10), done],
        [errorTerminal],
      ),
      runTool: async (name) => ({
        response: { ok: true },
        action: { tool: name, ok: true, summary: "música" },
        mutoDurable: true,
      }),
      emit: () => {},
    });

    expect(r.terminalError).toBe(true);
    expect(r.mutoDurable).toBe(true);
  });

  it("cancelado y max_tokens se comportan igual que el 503", async () => {
    for (const stop of [
      { kind: "cancelled" as const },
      { kind: "max_tokens" as const },
    ]) {
      const r = await runAgentLoop({
        messages: [{ role: "user", content: "x" }],
        tools: [],
        openStream: scripted(
          [{ type: "function_call", name: "editar_pagina", args: {} }, usage(10), done],
          [{ type: "done", stopReason: stop } as StreamEvent],
        ),
        runTool: async (name) => ({
          response: { ok: true },
          action: { tool: name, ok: true, summary: "s" },
          updatedHtml: "<html>nuevo</html>",
          page: null,
        }),
        emit: () => {},
      });
      expect(r.terminalError, stop.kind).toBe(true);
      expect(r.mutoDurable, stop.kind).toBe(true);
    }
  });

  // ── CONTRA-PRUEBAS ────────────────────────────────────────────────────────
  // El arreglo NO puede convertir cualquier fallo en «aplicado». Un turno que
  // sólo leyó y se cayó sigue siendo un fallo puro, y tiene que pintarse rojo.
  it("CONTRA-PRUEBA: un turno que sólo LEYÓ y se cayó no mutó nada", async () => {
    const mutaciones: number[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "¿qué tiene mi página?" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, usage(10), done],
        [errorTerminal],
      ),
      runTool: async () => ({ response: { ok: true, resumen: "una home" } }),
      emit: () => {},
      onMutacion: () => mutaciones.push(1),
    });

    expect(r.terminalError).toBe(true);
    expect(r.mutoDurable).toBe(false);
    expect(mutaciones).toHaveLength(0);
  });

  it("CONTRA-PRUEBA: un turno limpio sigue sin ser terminal, y reporta su mutación", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cámbiame el titular" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, usage(10), done],
        [{ type: "text_delta", text: "Listo." }, usage(5), done],
      ),
      runTool: async (name) => ({
        response: { ok: true },
        action: { tool: name, ok: true, summary: "titular" },
        updatedHtml: "<html>nuevo</html>",
        page: null,
      }),
      emit: () => {},
    });

    expect(r.terminalError).toBe(false);
    expect(r.mutoDurable).toBe(true);
  });
});

// ── UNA VUELTA SIN LLAMADAS CIERRA EL TURNO ─────────────────────────────────
//
// ⚰️ Aquí vivía «cierra sin llamar a nada»: la insistencia «aplícalo AHORA» que
// se le mandaba UNA vez a un turno que cerraba sin actuar (puesta el
// 2026-08-31 por los «Listo, agregué…» sin editar del modelo de entonces).
// Retirada el 2026-10-17, como en Claude Code: medido con DeepSeek V4.1 Flash y
// un historial cuyos dos últimos turnos se contestaron con palabras, «cambia el
// título» editó 10 de 10 sin ella. Lo que queda que sujetar es lo contrario: que
// una respuesta con palabras cierre el turno y no le cueste al dueño una vuelta
// oculta más.
describe("una vuelta sin llamadas cierra el turno", () => {
  it("🔴 una respuesta con palabras es el cierre: una sola llamada al modelo, sin mensaje oculto", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "Me gustan: el azul con la arena se siente de mar." }, done],
      [{ type: "text_delta", text: "no debería llegar aquí" }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "¿qué opinas de mis colores?" }],
      tools: [], maxTurns: 6,
      openStream: (m) => {
        vistos.push(m);
        return guion(m);
      },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(vistos).toHaveLength(1);
    expect(r.finalText).toBe("Me gustan: el azul con la arena se siente de mar.");
    expect(r.toolCalls).toBe(0);
    expect(r.terminalError).toBe(false);
  });

  it("BRAZO DE CONTROL: leer y contestar también cierra tras la respuesta", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, done],
      [{ type: "text_delta", text: "Tu portada dice «El mar entra por las celosías»." }, done],
      [{ type: "text_delta", text: "no debería llegar aquí" }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "¿qué dice mi portada?" }],
      tools: [], maxTurns: 6,
      openStream: (m) => {
        vistos.push(m);
        return guion(m);
      },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(vistos).toHaveLength(2);
    expect(r.finalText).toBe("Tu portada dice «El mar entra por las celosías».");
  });
});

describe("corregirle el rumbo a media faena", () => {
  const doneEv: StreamEvent = { type: "done", stopReason: { kind: "end_turn" } };

  it("la correccion entra como mensaje del usuario y se anuncia", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    let dada = false;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme un hero" }],
      tools: [],
      openStream: (msgs) => {
        vistos.push(msgs.map((m) => ({ ...m })));
        return (async function* () {
          if (vistos.length === 1) {
            yield { type: "function_call", name: "editar_pagina", args: {} } as StreamEvent;
            yield usage(5);
            yield doneEv;
          } else {
            yield { type: "text_delta", text: "Ajustado." } as StreamEvent;
            yield usage(5);
            yield doneEv;
          }
        })();
      },
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
      // Llega UNA vez, entre la primera y la segunda vuelta.
      leerDireccion: () => {
        if (dada) return null;
        dada = true;
        return "no toques la foto";
      },
    });

    expect(r.finalText).toBe("Ajustado.");
    // El texto del usuario viaja VERBATIM dentro del mensaje.
    const inyectado = vistos[0].find((m) => m.role === "user" && String(m.content).includes("no toques la foto"));
    expect(inyectado).toBeTruthy();
    // Y se anuncia, para que el panel pueda pintarlo en su sitio.
    expect(events.some((e) => e.type === "direccion" && e.texto === "no toques la foto")).toBe(true);
  });

  it("BRAZO DE CONTROL: sin `leerDireccion` el bucle se comporta igual que antes", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }],
      tools: [],
      openStream: scripted([{ type: "text_delta", text: "¡Hola!" }, usage(5), doneEv]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toBe("¡Hola!");
    expect(events.some((e) => e.type === "direccion")).toBe(false);
  });

  it("se lee UNA vez por vuelta, no una vez por herramienta", async () => {
    // Si se leyera por herramienta, dos llamadas en la misma vuelta partirian
    // la correccion en dos y el modelo la veria duplicada.
    //
    // Llamadas que ACTÚAN a propósito: desde el 2026-09-22 un turno que sólo
    // leyó recibe la insistencia de «no cambiaste nada», y esa vuelta de más
    // haría contar tres lecturas por una razón que no es la de esta prueba.
    let lecturas = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: scripted(
        [
          { type: "function_call", name: "editar_pagina", args: {} },
          { type: "function_call", name: "editar_pagina", args: {} },
          usage(5),
          doneEv,
        ],
        [{ type: "text_delta", text: "ya" }, usage(5), doneEv],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      leerDireccion: () => { lecturas += 1; return null; },
    });
    // Dos vueltas del bucle ⇒ dos lecturas, aunque la primera hiciera 2 tools;
    // y una más al cerrar (2026-10-03: la que llega durante el cierre no se pierde).
    expect(lecturas).toBe(3);
  });

  it("🔴 la que llega MIENTRAS ESCRIBE EL CIERRE no se pierde: el turno sigue y la lee", async () => {
    // Visto en el taller el 2026-10-03: el POST a /api/agent/dirigir llegó
    // durante la última llamada —la que ya no pide herramientas—, se aceptó con
    // 200, y el turno cerró sin leerla. Vuelta 1: edita. Vuelta 2: escribe el
    // cierre, y la corrección «llega» durante esa llamada, así que sólo la puede
    // ver la lectura del cierre (la tercera).
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    let lecturas = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme un hero" }],
      tools: [],
      openStream: (msgs) => {
        vistos.push(msgs.map((m) => ({ ...m })));
        const n = vistos.length;
        return (async function* () {
          if (n === 1) yield { type: "function_call", name: "editar_pagina", args: {} } as StreamEvent;
          else yield { type: "text_delta", text: n === 2 ? "Listo, quedó azul." : "Hecho en verde." } as StreamEvent;
          yield usage(5);
          yield doneEv;
        })();
      },
      runTool: async () => ({ response: { ok: true }, updatedHtml: "<p>x</p>" }),
      emit: (e) => events.push(e),
      leerDireccion: () => (++lecturas === 3 ? "mejor verde" : null),
    });

    expect(events.some((e) => e.type === "direccion" && e.texto === "mejor verde")).toBe(true);
    expect(vistos).toHaveLength(3);
    // La tercera llamada ve lo que acababa de decir Y la corrección, en orden.
    const ultimos = vistos[2].slice(-2);
    expect(ultimos[0]).toMatchObject({ role: "assistant", content: "Listo, quedó azul." });
    expect(ultimos[1]?.role).toBe("user");
    expect(String(ultimos[1]?.content)).toContain("mejor verde");
    expect(r.finalText).toBe("Hecho en verde.");
  });

  it("una correccion que llega EN EL TOPE todavia se lee y da margen", async () => {
    // Leer despues del tope seria lo peor de los dos mundos: se lee y se sale.
    const events: AgentStreamEvent[] = [];
    let dada = false;
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      maxTurns: 1,
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, usage(5), doneEv],
        [{ type: "text_delta", text: "corregido" }, usage(5), doneEv],
      ),
      runTool: async () => ({ response: { ok: true }, updatedHtml: "<p>x</p>" }),
      emit: (e) => events.push(e),
      leerDireccion: () => {
        if (dada) return null;
        dada = true;
        return "espera, asi no";
      },
    });
    expect(events.some((e) => e.type === "direccion")).toBe(true);
    // Y NO murio por tope en la vuelta en la que llego la correccion.
    const limite = events.find((e) => e.type === "error" && String((e as { message?: string }).message ?? "").includes("límite de pasos"));
    expect(limite).toBeUndefined();
  });
});

// ─── LA LLAMADA MAL ESCRITA (el sobre, tarea 6) ─────────────────────────────
//
// Hasta aquí, una errata en el nombre de una herramienta costaba tres cosas: la
// plaza de presupuesto (se cobra ANTES de ejecutar), una firma fallida, y una
// tarjeta roja en el taller con un nombre que no existe. El turno seguía, pero
// más pobre, y por un fallo de tecleo.
//
// OpenCode tiene dos redes que aquí no había: `experimental_repairToolCall`
// (`llm.ts:296-312`), que arregla el nombre cuando sólo difiere en mayúsculas y
// lo reintenta, y la herramienta `invalid` (`tool/invalid.ts:9-21`), que
// devuelve una corrección legible en vez de romper el turno — y que está
// excluida de la lista que ve el modelo (`llm.ts:317`).
//
// Con las cuatro puertas de la tarea 3 —`editar_texto`, `editar_html`,
// `editar_atributos`— los nombres se parecen entre sí, así que esto pasó de
// conveniente a necesario.
describe("la llamada mal escrita se repara, no se cobra", () => {
  // Las declaradas del turno: es de donde salen los nombres contra los que se
  // repara. Con `tools: []` no hay nada contra qué comparar, y no se repara
  // nada — que es lo correcto, no un fallo.
  const DECLARADAS = [
    { name: "editar_texto" }, { name: "editar_atributos" },
    { name: "editar_html" }, { name: "editar_runtime" }, { name: "leer_estado" },
  ] as unknown as Parameters<typeof runAgentLoop>[0]["tools"];
  const runNombre = async (nombre: string) => {
    const events: AgentStreamEvent[] = [];
    const vistos: string[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cambia el titular" }],
      tools: DECLARADAS,
      openStream: scripted(
        [{ type: "function_call", name: nombre, args: { ediciones: [{ target: "2f", texto: "Hola" }], resumen: "titular" } }, usage(10), done],
        [{ type: "text_delta", text: "Hecho." }, usage(5), done],
      ),
      runTool: async (n) => { vistos.push(n); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    return { r, vistos, events };
  };

  it("MAYÚSCULAS: se normaliza y se ejecuta la de verdad", async () => {
    const { r, vistos } = await runNombre("EDITAR_TEXTO");
    expect(vistos).toEqual(["editar_texto"]);
    expect(r.finalText).toBe("Hecho.");
  });

  it("una letra de menos: se arregla y se ejecuta", async () => {
    const { vistos } = await runNombre("editar_txto");
    expect(vistos).toEqual(["editar_texto"]);
  });

  it("una letra de más, también", async () => {
    const { vistos } = await runNombre("editar_textoo");
    expect(vistos).toEqual(["editar_texto"]);
  });

  it("un nombre irreconocible NO gasta presupuesto ni ejecuta nada", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: string[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "haz algo" }],
      tools: DECLARADAS,
      openStream: scripted(
        [{ type: "function_call", name: "inventar_universo", args: {} }, usage(10), done],
        [{ type: "text_delta", text: "Perdón." }, usage(5), done],
      ),
      runTool: async (n) => { vistos.push(n); return { response: { ok: true } }; },
      emit: (e) => events.push(e),
    });
    // No se ejecuta nada, y no se cobra: `toolCalls` no cuenta una llamada que
    // no existió.
    expect(vistos).toEqual([]);
    expect(r.toolCalls).toBe(0);
    // Y no se pinta una tarjeta roja de una herramienta inexistente: el usuario
    // no tiene por qué enterarse de una errata que el sistema resolvió solo.
    expect(events.filter((e) => e.type === "action" && e.tool === "inventar_universo")).toEqual([]);
  });

  it("y al modelo se le devuelve una corrección legible, con la más parecida", async () => {
    const vueltas: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "editar_texxxto", args: {} }, usage(10), done],
      [{ type: "text_delta", text: "ok" }, usage(5), done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "cambia el titular" }],
      tools: DECLARADAS,
      openStream: (m: Message[]) => { vueltas.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    // La vuelta siguiente lleva la corrección, y nombra la herramienta buena.
    const ultima = JSON.stringify(vueltas.at(-1) ?? []);
    expect(ultima).toContain("error_de_uso");
    expect(ultima).toContain("editar_texto");
  });

  // Las 11 pasaron al inglés el 2026-10-06. Un modelo que todavía recuerde el
  // nombre de antes (de un historial viejo, o de su propia costumbre) no
  // encontraría el nuevo por «la más parecida»: se le dice cuál es.
  it("llamar a una herramienta por su nombre viejo dice cómo se llama ahora", async () => {
    const vueltas: Message[][] = [];
    const vistos: string[] = [];
    const guion = scripted(
      [{ type: "function_call", name: "mirar_pagina", args: { tipo: "medir", pregunta: "¿se lee?" } }, usage(10), done],
      [{ type: "text_delta", text: "ok" }, usage(5), done],
    );
    // The wrapper also proves the call is saved as the model wrote it
    // (`mirar_pagina`): renamed, the next turn would read a call never made.
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "mira la página" }],
      tools: [{ name: "view_page" }, ...(DECLARADAS as unknown[])] as unknown as Parameters<typeof runAgentLoop>[0]["tools"],
      openStream: (m: Message[]) => { vueltas.push(structuredClone(m)); return guion(m); },
      runTool: async (n) => { vistos.push(n); return { response: { ok: true } }; },
      emit: () => {},
    });
    expect(vistos).toEqual([]);
    expect(r.toolCalls).toBe(0);
    expect(JSON.stringify(vueltas.at(-1) ?? [])).toContain('It is called \\"view_page\\" now');
  });
});

// ─── EL CIERRE SE ESCRIBÍA SOBRE UN HISTORIAL SIN LO QUE ACABABA DE HACER ──
//
// `finishOnCap` se llama DESDE DENTRO del bucle de llamadas, y el push del par
// assistant+functionResponses está DESPUÉS del bucle. Así que al agotar el tope
// a mitad de tanda, las herramientas que ya se habían ejecutado —con sus
// escrituras YA en la base— no estaban en `messages`, y el modelo que redacta
// el cierre no las veía. Cerraba contando un turno en el que no había hecho
// nada, sobre una página que sí había cambiado.
//
// Es el peor sitio para perder esa información: el cierre por tope es
// justamente el turno donde el usuario más necesita saber qué se hizo y qué no.
describe("al agotar el tope, el cierre ve lo que YA se ejecutó", () => {
  const DECLARADAS = [
    { name: "editar_texto" }, { name: "editar_html" },
  ] as unknown as Parameters<typeof runAgentLoop>[0]["tools"];

  it("las respuestas de la tanda llegan al cierre", async () => {
    const vistoPorElCierre: Message[][] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cambia dos cosas" }],
      tools: DECLARADAS,
      maxToolCalls: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_texto", args: { resumen: "titular" } },
        { type: "function_call", name: "editar_html", args: { resumen: "seccion" } },
        usage(10),
        done,
      ]),
      runTool: async () => ({ response: { ok: true, edits_aplicados: 1, cambio: "cambio" } }),
      closeOut: (m) => {
        vistoPorElCierre.push(structuredClone(m));
        return (async function* () {
          yield { type: "text_delta", text: "Cambié el titular; me quedé sin pasos para la sección." } as StreamEvent;
          yield usage(4);
          yield done;
        })();
      },
      emit: () => {},
    });

    expect(r.topeAlcanzado ?? true).toBeTruthy();
    const visto = JSON.stringify(vistoPorElCierre.at(-1) ?? []);
    // La PRIMERA llamada sí se ejecutó: su respuesta tiene que estar delante
    // del modelo que redacta el cierre.
    expect(visto, "el cierre no vio la edición que sí se aplicó").toContain("edits_aplicados");
    expect(visto).toContain("editar_texto");
  });

  it("y el protocolo queda equilibrado: una respuesta por llamada anunciada", async () => {
    const vistoPorElCierre: Message[][] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "cambia dos cosas" }],
      tools: DECLARADAS,
      maxToolCalls: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_texto", args: { resumen: "a" } },
        { type: "function_call", name: "editar_html", args: { resumen: "b" } },
        usage(10),
        done,
      ]),
      runTool: async () => ({ response: { ok: true } }),
      closeOut: (m) => {
        vistoPorElCierre.push(structuredClone(m));
        return (async function* () { yield { type: "text_delta", text: "ok" } as StreamEvent; yield done; })();
      },
      emit: () => {},
    });

    const msgs = vistoPorElCierre.at(-1) ?? [];
    const conCalls = msgs.filter((m) => (m as { functionCalls?: unknown[] }).functionCalls?.length);
    const conResp = msgs.filter((m) => (m as { functionResponses?: unknown[] }).functionResponses?.length);
    const nCalls = conCalls.reduce((n, m) => n + ((m as { functionCalls?: unknown[] }).functionCalls?.length ?? 0), 0);
    const nResp = conResp.reduce((n, m) => n + ((m as { functionResponses?: unknown[] }).functionResponses?.length ?? 0), 0);
    // La que hizo saltar el tope NO se ejecutó, así que NO se anuncia: anunciar
    // una llamada sin respuesta desequilibra el protocolo de function-calling.
    expect(nCalls).toBe(nResp);
    expect(nResp).toBe(1);
  });
});

// Fotografia `messages` en cada vuelta SIN crear un stream nuevo: `scripted`
// lleva su propio contador, y construirlo dentro del envoltorio lo reseteaba en
// cada llamada — el bucle repetia la primera tanda hasta topar con un tope.
function mirando(
  album: Message[][],
  stream: (messages: Message[]) => AsyncIterable<StreamEvent>,
): (messages: Message[]) => AsyncIterable<StreamEvent> {
  return (messages) => {
    album.push(JSON.parse(JSON.stringify(messages)));
    return stream(messages);
  };
}

// ⚰️ Este bloque se llamaba «lo medido vuelve al modelo» y probaba sobre todo
// `medirParaElModelo` —el navegador que medía cada tanda—, retirado el
// 2026-10-06 (plans/crear-es-len). Quedan los diagnósticos ESTÁTICOS de las
// escrituras (`outcome.diagnosticos`), que siguen llegando al modelo.
describe("runAgentLoop — lo que dejan las escrituras vuelve al modelo", () => {
  const edita = (): StreamEvent[] => [
    { type: "function_call", name: "Edit", args: {} },
    done,
  ];
  // A3: el sobre acaba con el tiempo del turno; con el reloj parado, siempre el mismo.
  const RELOJ = elapsedTimeReminder(0);
  const VISIBLE = '<html>\n<body>\n<div class="grid">x</div>\n</body>\n</html>';
  const herramientaQueEdita = async () => ({
    response: { ok: true },
    action: { tool: "Edit", ok: true, summary: "editado" },
    updatedHtml: VISIBLE,
    page: null as string | null,
  });

  it("una tanda sin diagnósticos deja el mensaje byte a byte como antes, más el reloj", async () => {
    const vistos: Message[][] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: mirando(vistos, scripted(edita(), [{ type: "text_delta", text: "ok" }, done])),
      runTool: herramientaQueEdita,
      now: () => 0,
      emit: () => {},
    });
    const conRespuestas = (vistos[1] ?? []).find((m) => m.functionResponses);
    expect(conRespuestas?.content).toBe(RELOJ);
  });

  // ⚰️ «un rechazo del almacén llega al modelo como defecto» (el carrito del
  // 2026-09-18): el sustituto de `/api/d` contestaba en la medida con las reglas
  // del servidor y sus rechazos llegaban como diagnóstico. Se retiró con
  // `data-ol-stores` el 2026-10-04.

  // LO QUE DEJÓ LA ESCRITURA —un enlace que marca otro número, una red social
  // que nadie dio— viaja en el `<new-diagnostics>` de la tanda, y una sola vez.
  it("🔴 los diagnósticos de la escritura van en el `<new-diagnostics>` de la tanda, una vez", async () => {
    const vistos: Message[][] = [];
    const diag = {
      ruta: "/index.html",
      linea: 3,
      columna: 1,
      gravedad: "Warning" as const,
      mensaje: "El enlace dice «55 1111 2222» y lleva a tel:5599998888",
      codigo: "enlace-desfasado",
      fuente: "openlen",
    };
    let n = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: mirando(vistos, scripted(edita(), edita(), [{ type: "text_delta", text: "ok" }, done])),
      runTool: async () => {
        n += 1;
        return { ...(await herramientaQueEdita()), updatedHtml: VISIBLE.replace(">x<", `>x${n}<`), diagnosticos: [diag] };
      },
      now: () => 0,
      emit: () => {},
    });
    const sobres = (vistos.at(-1) ?? []).filter((m) => m.functionResponses).map((m) => m.content as string);
    expect(sobres[0]).toBe(
      "<new-diagnostics>Problems that appeared with this change:\n\n/index.html:\n  ⚠ [Line 3:1] El enlace dice «55 1111 2222» y lleva a tel:5599998888 [enlace-desfasado] (openlen)</new-diagnostics>\n\n" + RELOJ,
    );
    // La segunda tanda lo trae otra vez y ya no se repite: se le entregó.
    expect(sobres[1]).toBe(RELOJ);
  });

  // Plan 03 de las apps: los tipos y el lint llegan DESPUÉS de la herramienta
  // que los causó, y se recogen antes de cada llamada al modelo, como los
  // diagnósticos del LSP que adjunta Claude Code.
  it("🔴 lo que llega tarde (lateDiagnostics) va en el `<new-diagnostics>` de la tanda siguiente", async () => {
    const vistos: Message[][] = [];
    const tardios = [
      [],
      [{ ruta: "/src/App.tsx", linea: 5, columna: 17, gravedad: "Error" as const, mensaje: "Type 'number' is not assignable to type 'string'.", codigo: "TS2322", fuente: "typescript" }],
    ];
    let n = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: mirando(vistos, scripted(edita(), edita(), [{ type: "text_delta", text: "ok" }, done])),
      runTool: async () => {
        n += 1;
        return { ...(await herramientaQueEdita()), updatedHtml: VISIBLE.replace(">x<", `>x${n}<`) };
      },
      lateDiagnostics: () => tardios.shift() ?? [],
      now: () => 0,
      emit: () => {},
    });
    const sobres = (vistos.at(-1) ?? []).filter((m) => m.functionResponses).map((m) => m.content as string);
    expect(sobres[0]).toBe(RELOJ);
    expect(sobres[1]).toBe(
      "<new-diagnostics>Problems that appeared with this change:\n\n/src/App.tsx:\n  ✘ [Line 5:17] Type 'number' is not assignable to type 'string'. [TS2322] (typescript)</new-diagnostics>\n\n" + RELOJ,
    );
  });

  // LA TERMINAL REAL (spec local 2026-10-21-real-terminal-e2b): un comando de la caja que
  // termina en segundo plano se dice antes de la siguiente llamada al modelo, como los tipos.
  it("lo que terminó en segundo plano (lateNotices) va con las respuestas de la tanda siguiente, una vez", async () => {
    const vistos: Message[][] = [];
    const aviso = "background job b1 (bash: npm run build-docs) finished [status: completed, exit code 0]. Read its output with cat /tmp/bash-tasks/b1.output.";
    const avisos: string[][] = [[], [aviso]];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: mirando(vistos, scripted(edita(), edita(), [{ type: "text_delta", text: "ok" }, done])),
      runTool: async () => herramientaQueEdita(),
      lateNotices: async () => avisos.shift() ?? [],
      now: () => 0,
      emit: () => {},
    });
    const sobres = (vistos.at(-1) ?? []).filter((m) => m.functionResponses).map((m) => m.content as string);
    expect(sobres).toEqual([RELOJ, `${aviso}\n\n${RELOJ}`]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// EL TEXTO DE DOS VUELTAS SE PEGABA SIN \n\nARADOR.
//
// 🔴 MEDIDO EN PRODUCCIÓN el 2026-09-08: 9 de 57 turnos con texto traen la
// junta, desde el 2026-07-30. Y todas caen en frontera de vuelta —
// «…lo arreglo. ¿Seguimos?Voy a corregir los dos problemas:…»,
// «…en la navegación)?Comprobé en un navegador…». Ningún modelo escribe
// «¿Seguimos?Voy a». Es cierre de una vuelta pegado a la apertura de la
// siguiente.
//
// LA CAUSA: `turnText` se declara DENTRO del bucle, así que el servidor lo
// reinicia cada vuelta — correcto, porque es el `content` del mensaje del
// asistente de ESA vuelta. Pero el cliente acumula los eventos `text` del turno
// ENTERO (`accumulatedReasoning += text`, sin reinicio), así que ve las vueltas
// concatenadas a hueso.
//
// El separador viaja SÓLO al cliente, nunca a `turnText`: meterlo ahí le pondría
// un salto de línea a la cabeza al mensaje que se le manda al modelo.
// ─────────────────────────────────────────────────────────────────────────────
describe("el texto de varias vueltas", () => {
  const recoger = (events: AgentStreamEvent[]) =>
    events
      .filter((e): e is Extract<AgentStreamEvent, { type: "text" }> => e.type === "text")
      .map((e) => e.text)
      .join("");

  it("🔴 separa lo que dijo cada vuelta, en vez de pegarlo", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: scripted(
        [{ type: "text_delta", text: "Voy a cambiarlo." }, { type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "El titular dice X." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => void events.push(e),
    });
    const texto = recoger(events);
    expect(texto).not.toContain("cambiarlo.El titular");
    expect(texto).toBe("Voy a cambiarlo." + "\n\n" + "El titular dice X.");
  });

  // 🔴 BRAZO DE CONTROL: una sola vuelta con texto NO gana separador. Sin esto,
  // «meter siempre un salto» pasaría la de arriba y le abriría un hueco en
  // blanco a TODOS los turnos normales, que son la mayoría.
  //
  // ⚠️ La vuelta LLAMA a una herramienta que ACTÚA, a propósito. Sin ella se
  // dispara la insistencia —la guarda del turno que anuncia y no hace— el
  // bucle da otra vuelta, y `scripted` repite su última entrada: el texto sale
  // «Hola.Hola.» por el arnés, no por el producto. Descubierto escribiendo esta
  // misma prueba. Y desde el 2026-09-22 una LECTURA ya no la esquiva.
  it("una sola vuelta con texto sale byte a byte igual que antes", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: scripted(
        [{ type: "text_delta", text: "Hola." }, { type: "function_call", name: "editar_pagina", args: {} }, done],
        [done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => void events.push(e),
    });
    expect(recoger(events)).toBe("Hola.");
  });

  // Y una vuelta MUDA no deja separador colgando: si la primera no dijo nada,
  // la segunda abre el texto y no lleva nada delante.
  it("una vuelta sin texto no deja un separador huérfano", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: {} }, done],
        [{ type: "text_delta", text: "Ya está." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => void events.push(e),
    });
    expect(recoger(events)).toBe("Ya está.");
  });
});

// ─── EL BUCLE QUE SALE BIEN, Y EL CIERRE QUE NO CUENTA ────────────────────────
//
// Los dos fallos que la batería del 2026-09-11 destapó en `carrito-se-construye`
// y `tope-no-miente`, y los dos son NUESTROS: se reprodujeron con Pro y con
// v4.1 Flash. Ver los comentarios de `SAME_INTENT_LIMIT` y de `finishOnCap`.
// ⚰️ «LA MISMA INTENCIÓN, REPETIDA» (`SAME_INTENT_LIMIT`, `REESCRIBEN_TODO`): la
// guarda contaba llamadas por `herramienta + resumen` para cortar el
// `editar_runtime` en bucle. Len 2.0 no tiene `editar_runtime` y ninguna
// herramienta lleva ya `resumen`, así que no disparaba nunca. Claude Code no
// tiene nada así; la de llamadas que FALLAN igual sigue (FAIL_REPEAT_LIMIT).

describe("al cerrar por tope se le devuelven los HECHOS, no se le pide memoria", () => {
  it("el cierre lleva la lista de lo que SÍ se aplicó", async () => {
    const cierres: string[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "cambia el titular, crea servicios y pon el teléfono" }],
      tools: [],
      maxTurns: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_texto", args: { resumen: "titular Vitalvet" } },
        done,
      ]),
      runTool: async () => ({
        response: { ok: true, cambio: "cambio" },
        updatedHtml: "<html>Vitalvet</html>",
        action: { tool: "editar_texto", ok: true, summary: "titular Vitalvet" },
      }),
      closeOut: (msgs) => {
        cierres.push(String(msgs[msgs.length - 1]?.content ?? ""));
        return (async function* () { yield { type: "text_delta", text: "Hice el titular." } as StreamEvent; })();
      },
      emit: () => {},
    });
    expect(cierres).toHaveLength(1);
    // El hecho medido viaja al cierre, con su nombre.
    expect(cierres[0]).toContain("titular Vitalvet");
    expect(cierres[0]).toContain("PENDING");
  });

  it("y si no se aplicó NADA, el cierre lo dice tal cual en vez de callarlo", async () => {
    const cierres: string[] = [];
    // Un Edit que FALLA: gasta la vuelta y no aplica nada. (Hasta H1 esto era
    // una cadena de `leer_estado` que cortaba el tope absoluto de 26; las
    // lecturas no cuentan para `maxTurns` y el absoluto ya no existe.)
    await runAgentLoop({
      messages: [{ role: "user", content: "haz tres cosas" }],
      tools: [],
      maxTurns: 1,
      openStream: scripted([{ type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: "x", new_string: "y" } }, done]),
      runTool: async () => ({ response: { ok: false, error: "old_string is not in the file." } }),
      closeOut: (msgs) => {
        cierres.push(String(msgs[msgs.length - 1]?.content ?? ""));
        return (async function* () { yield { type: "text_delta", text: "No alcancé." } as StreamEvent; })();
      },
      emit: () => {},
    });
    expect(cierres[0]).toContain("No change was applied");
  });
});

// ───── I6 · EL CORTE ES HONESTO ─────
//
// Al llegar al tope, el cierre ya recibe LO QUE SE APLICÓ (ver el bloque de
// arriba). Lo que faltaba es la otra mitad: si una de esas escrituras dejó la
// página ROTA —el `<script>` buscando elementos que ya no existen—, el turno
// terminaba sin decirlo. Ése es el turno 1 del caso medido el 2026-09-14: siete
// ediciones, límite de pasos, y un cierre que no mencionaba que la página había
// dejado de funcionar. El usuario se enteró por el modal.
//
// El estado se toma de la ÚLTIMA escritura, no acumulado: `persistPage` retira
// el aviso cuando la edición siguiente lo arregla, así que acumular haría que
// el cierre denunciara una avería ya reparada.
describe("I6 · al cerrar por tope se dice si la página quedó rota", () => {
  it("una edición que rompe el script se nombra en el cierre", async () => {
    const cierres: string[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "quita el carrito" }],
      tools: [],
      maxTurns: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_pagina", args: { resumen: "quitar carrito" } },
        done,
      ]),
      runTool: async () => ({
        response: { ok: true, cambio: "cambio", referencias_rotas: ["carrito", "total"] },
        updatedHtml: "<html>sin carrito</html>",
        action: { tool: "editar_pagina", ok: true, summary: "quitar carrito" },
      }),
      closeOut: (msgs) => {
        cierres.push(String(msgs[msgs.length - 1]?.content ?? ""));
        return (async function* () { yield { type: "text_delta", text: "Listo." } as StreamEvent; })();
      },
      emit: () => {},
    });
    expect(cierres[0]).toContain("carrito");
    expect(cierres[0]).toContain("total");
    expect(cierres[0]).toMatch(/broken|stopped working|doesn't work/i);
  });

  it("si la edición SIGUIENTE lo arregla, el cierre ya no lo denuncia", async () => {
    const cierres: string[] = [];
    let n = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "quita el carrito y arregla el script" }],
      tools: [],
      maxTurns: 2,
      openStream: scripted(
        [{ type: "function_call", name: "editar_pagina", args: { resumen: "quitar carrito" } }, done],
        [{ type: "function_call", name: "editar_runtime", args: { resumen: "script sin carrito" } }, done],
      ),
      runTool: async () => {
        n += 1;
        return {
          response:
            n === 1
              ? { ok: true, cambio: "cambio", referencias_rotas: ["carrito"] }
              : { ok: true, cambio: "cambio" },
          updatedHtml: `<html>v${n}</html>`,
          action: { tool: "editar_pagina", ok: true, summary: `paso ${n}` },
        };
      },
      closeOut: (msgs) => {
        cierres.push(String(msgs[msgs.length - 1]?.content ?? ""));
        return (async function* () { yield { type: "text_delta", text: "Listo." } as StreamEvent; })();
      },
      emit: () => {},
    });
    expect(cierres[0]).not.toContain("carrito");
  });

  it("BRAZO DE CONTROL: sin roturas, el cierre sale como antes", async () => {
    const cierres: string[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "cambia el titular" }],
      tools: [],
      maxTurns: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_texto", args: { resumen: "titular" } },
        done,
      ]),
      runTool: async () => ({
        response: { ok: true, cambio: "cambio" },
        updatedHtml: "<html>x</html>",
        action: { tool: "editar_texto", ok: true, summary: "titular" },
      }),
      closeOut: (msgs) => {
        cierres.push(String(msgs[msgs.length - 1]?.content ?? ""));
        return (async function* () { yield { type: "text_delta", text: "Hecho." } as StreamEvent; })();
      },
      emit: () => {},
    });
    expect(cierres[0]).not.toMatch(/rota|dejó de funcionar/i);
  });
});

// ───── E2 · EL TOPE VIVE EN EL PLAN, NO EN EL TURNO ─────
//
// En Claude Code el bucle principal NO lleva tope de pasos —`maxTurns` es un
// campo opcional por definición de agente— y lo que acota una sesión larga es
// el CONTEXTO, con auto-compactación que CONTINÚA en vez de parar.
//
// El dinero lo topa por MES y por cuenta, con un límite de gasto mensual y
// auto-recarga. El turno no se corta nunca por presupuesto.
//
// Nosotros ya tenemos ese tope mensual (`CREDITS_BY_PLAN`), así que el tope por
// turno era un SEGUNDO muro, redundante con el primero — y era el que partía el
// trabajo en dos. Se relaja hasta el absoluto para quien paga por mes, y se
// deja como estaba para el plan gratuito, que no tiene auto-recarga: ahí el
// muro del mes es un muro de verdad y gastarse medio saldo en un turno sí es
// una pérdida.
describe("H1 · sin tope de vueltas, como Claude Code (2026-09-25)", () => {
  // El bucle cierra cuando el modelo deja de llamar herramientas, cuando el
  // dueño pulsa Detener (la señal de la ruta) o cuando se llena el contexto.
  // `maxTurns`/`maxToolCalls` quedan OPCIONALES, como el `maxTurns` de la
  // definición de un agente de Claude Code: quien los pasa, los tiene.
  const mutaCadaVuelta = (hasta: number) => {
    let vuelta = 0;
    return () => {
      vuelta += 1;
      const n = vuelta;
      return (async function* () {
        if (n <= hasta) {
          yield { type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: `v${n - 1}`, new_string: `v${n}` } } as StreamEvent;
        } else {
          yield { type: "text_delta", text: "Hecho todo." } as StreamEvent;
        }
        yield done;
      })();
    };
  };
  const mutar = (cuenta: { n: number }) => async () => {
    cuenta.n += 1;
    return {
      response: { ok: true, cambio: "cambio" },
      updatedHtml: `<html>v${cuenta.n}</html>`,
      action: { tool: "Edit", ok: true, summary: `v${cuenta.n}` },
    };
  };

  it("sin topes, 40 vueltas que mutan corren TODAS y el turno cierra cuando el modelo para", async () => {
    const cuenta = { n: 0 };
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme el sitio entero" }],
      tools: [],
      openStream: mutaCadaVuelta(40),
      runTool: mutar(cuenta),
      emit: () => {},
    });
    expect(cuenta.n).toBe(40);
    expect(r.topeAlcanzado).toBeNull();
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toContain("Hecho todo.");
  });

  it("y `maxTurns` sigue siendo opcional: si quien llama lo pasa, se honra", async () => {
    const cuenta = { n: 0 };
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme el sitio entero" }],
      tools: [],
      maxTurns: 3,
      openStream: mutaCadaVuelta(40),
      runTool: mutar(cuenta),
      emit: () => {},
    });
    expect(r.topeAlcanzado).toBe("turn_limit");
    expect(cuenta.n).toBe(3);
  });
});

// ─── LOS SEIS GUIONES DE LA AUDITORÍA (2026-09-22) ─────────────────────────
//
// `plans/auditoria-len-vs-claude-code-2026-09-22.md`, §4. Cada uno es un rojo
// SEGURO: el mecanismo falla sea cual sea el modelo en cuanto se dispara, así
// que se prueba con un modelo guionado y sin red. Cada prueba afirma lo que el
// dueño debería recibir; el mensaje de cada `expect` dice lo que recibía el día
// de la auditoría.
describe("H01 · H03 — una edición nula no es un hecho, y leer no es actuar", () => {
  const nula = {
    response: { ok: true, cambio: "sin_cambio", sin_cambios: true },
    action: { tool: "editar_texto", ok: true, summary: "teléfono", cambio: "sin_cambio" as const },
    updatedHtml: "<p>igual</p>",
    page: null,
  };
  // ⚰️ «una edición NULA seguida de «Listo» recibe la insistencia» y su brazo de
  // control se fueron con la insistencia (2026-10-17). Lo que H01 sigue
  // sujetando es el hecho: una edición nula no cuenta como aplicada.

  it("…y `aplicado` sólo lleva lo que se movió", async () => {
    let i = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [
          { type: "function_call", name: "editar_texto", args: { resumen: "teléfono" } },
          { type: "function_call", name: "editar_texto", args: { resumen: "titular" } },
          done,
        ],
        [{ type: "text_delta", text: "Cambié el titular; el teléfono ya estaba." }, done],
      ),
      runTool: async () => {
        i += 1;
        return i === 1
          ? nula
          : { response: { ok: true, cambio: "cambio" }, action: { tool: "editar_texto", ok: true, summary: "titular" }, updatedHtml: "<p>v2</p>", page: null };
      },
      emit: () => {},
    });
    expect(r.aplicado).toEqual(["titular"]);
  });
});

describe("H12 — lo que rechazan las guardas se cuenta y no quema el turno", () => {
  // La guarda que queda: la MISMA llamada que ya falló dos veces se rechaza.
  const falla: StreamEvent[] = [
    { type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: "carro", new_string: "x" } },
    done,
  ];
  const fallo = async () => ({ response: { ok: false, error: "old_string is not in the file." } });

  it("🔴 cada llamada rechazada se avisa con su motivo, para el diario", async () => {
    const rechazadas: { tool: string; motivo: string }[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(falla, falla, falla, [{ type: "text_delta", text: "Lo dejo así." }, done]),
      runTool: fallo,
      onRechazo: (tool, _a, motivo) => rechazadas.push({ tool, motivo }),
      emit: () => {},
    });
    expect(rechazadas.map((r) => r.tool)).toEqual(["Edit"]);
    expect(rechazadas[0]!.motivo).toContain("DON'T repeat it");
  });

  it("🔴 quien insiste tres vueltas en lo rechazado cierra con los hechos delante, sin tope", async () => {
    let cierre = "";
    const hecho: StreamEvent[] = [
      { type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: "a", new_string: "b" } },
      done,
    ];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(hecho, falla),
      runTool: async (_n, a) =>
        a.old_string === "a"
          ? { response: { ok: true, cambio: "cambio" }, action: { tool: "Edit", ok: true, summary: "carrito" }, updatedHtml: "<p/>", page: null }
          : fallo(),
      closeOut: (m) => {
        cierre = String(m.at(-1)?.content ?? "");
        return (async function* () { yield { type: "text_delta" as const, text: "Quedó el carrito; no pude más." }; })();
      },
      emit: () => {},
    });
    expect(cierre).toContain("were refused three rounds in a row");
    expect(cierre).toContain("«carrito»");
    expect(r.topeAlcanzado).toBeNull();
    expect(r.terminalError).toBe(false);
    // Una buena, dos que fallan y tres rechazadas.
    expect(r.turns).toBe(6);
    // 🔴 Y NO SE COBRA (revisión pre-deploy del 2026-09-22). Este turno acababa
    // antes en el tope, y el tope no se cobra (regla del 2026-07-07). Cerrarlo
    // con elegancia no puede cambiar quién paga por un modelo que insiste.
    expect(r.sinCobro).toBe("rechazos");
  });
});

describe("auditoría 2026-09-22 · G1–G6", () => {
  const tools = ["editar_texto", "leer_estado", "editar_runtime"].map((name) => ({ name }));
  const llama = (name: string, args: Record<string, unknown>): StreamEvent[] => [
    { type: "function_call", name, args },
    usage(10),
    done,
  ];
  const dice = (t: string): StreamEvent[] => [{ type: "text_delta", text: t }, usage(10), done];
  /** Una edición que movió bytes: lo que devuelve la puerta de edición cuando
   *  `declararCambio` dice `cambio`. */
  const real = (summary: string) => ({
    response: { ok: true, cambio: "cambio" },
    action: { tool: "editar_texto", ok: true, summary, cambio: "cambio" as const },
    updatedHtml: `<p>${summary}</p>`,
    page: null,
  });
  /** Una edición que NO movió un byte. La puerta devuelve igualmente el
   *  documento guardado (`tools.ts`, `updatedHtml: persisted.finalHtml`). */
  const nula = (summary: string) => ({
    response: { ok: true, cambio: "sin_cambio", sin_cambios: true, aviso_critico: "Esto NO cambió NADA" },
    action: { tool: "editar_texto", ok: true, summary, cambio: "sin_cambio" as const },
    updatedHtml: "<p>igual</p>",
    page: null,
  });
  const ultimoDelUsuario = (m: Message[]): string =>
    [...m].reverse().find((x) => x.role === "user" && typeof x.content === "string" && x.content.length > 0)
      ?.content as string ?? "";
  const grabando = (stream: (m: Message[]) => AsyncIterable<StreamEvent>, vistos: Message[][]) =>
    (m: Message[]) => { vistos.push([...m]); return stream(m); };
  // ⚰️ G1, G2 y C07 medían el reclamo de la lista de tareas al cerrar (una
  // edición nula no la daba por hecha; no nombraba la que sí se hizo; la que
  // hizo la misma llamada se confirmaba leyendo). Se fueron con TodoWrite (F4).

  // ⚰️ La insistencia «aplícalo AHORA» se retiró el 2026-10-17 (ver «una vuelta
  // sin llamadas cierra el turno»), y con ella sus pruebas de aquí: que no
  // hiciera repetir la respuesta, el testigo «OK» y la vuelta retenida. Queda lo
  // que el dueño tiene que recibir, que es lo mismo que en Claude Code.
  it("🔴 leer y contestar: la respuesta llega una vez y es el cierre del turno", async () => {
    const events: AgentStreamEvent[] = [];
    const vistos: Message[][] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "¿sale el teléfono en el pie?" }], tools,
      openStream: grabando(scripted(
        llama("Read", { file_path: "/index.html" }),
        dice("Sí: el pie dice 33 1234 5678."),
        dice("no debería llegar aquí"),
      ), vistos),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(vistos).toHaveLength(2);
    const visto = events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
    expect(visto).toBe("Sí: el pie dice 33 1234 5678.");
    expect(r.finalText).toBe("Sí: el pie dice 33 1234 5678.");
  });

  // ⚰️ G3 decía también «al topar se mira la página» (la tarjeta de los ojos
  // en un turno que topa). Los ojos al cerrar se retiraron el 2026-10-06
  // (plans/crear-es-len); queda la mitad que sigue viva.
  it("G3 · al topar, la edición nula no llega como hecha", async () => {
    let cierre = "";
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "teléfono, titular y otra" }], tools, maxTurns: 2,
      openStream: scripted(
        llama("editar_texto", { resumen: "teléfono en el pie" }),
        llama("editar_texto", { resumen: "titular" }),
        llama("editar_texto", { resumen: "otra" }),
      ),
      runTool: async (_n, a) => a.resumen === "teléfono en el pie" ? nula("teléfono en el pie") : real(String(a.resumen)),
      closeOut: (m) => {
        cierre = ultimoDelUsuario(m);
        return (async function* () { yield { type: "text_delta" as const, text: "Cambié el titular." }; })();
      },
      emit: () => {},
    });
    expect(r.topeAlcanzado).toBe("turn_limit");
    expect(cierre, "el cierre recibía la edición nula como «SÍ se aplicó»").not.toContain("«teléfono en el pie»");
    // BRAZO DE CONTROL: la edición real sí llega como hecha, así que la de
    // arriba no pasa por un cierre vacío.
    expect(cierre).toContain("«titular»");
  });

  // ⚰️ G4 («leer y luego decir «Listo, cambié…» no escapa a la insistencia») se
  // fue con la insistencia el 2026-10-17: medido, el modelo de hoy no lo hace.

  it("G5 · las llamadas rechazadas no se comen las vueltas del turno", async () => {
    let reales = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme un carrito" }], tools: [...tools, { name: "Edit" }],
      // La misma llamada, que falla igual: a la tercera la rechaza la guarda.
      openStream: scripted(llama("Edit", { file_path: "/index.html", old_string: "carro", new_string: "carrito" })),
      closeOut: () => (async function* () { yield { type: "text_delta" as const, text: "cierre" }; })(),
      runTool: async () => {
        reales += 1;
        return { response: { ok: false, error: "old_string is not in the file." } };
      },
      emit: () => {},
    });
    expect(reales).toBe(2);
    expect(
      { turns: r.turns, tope: r.topeAlcanzado },
      "con 2 ejecuciones reales gastaba 12 vueltas y moría en turn_limit",
    ).not.toEqual({ turns: 12, tope: "turn_limit" });
    expect(r.topeAlcanzado).not.toBe("turn_limit");
  });

  // H12-a · la batería completa del 2026-09-22 lo dio en rojo (C22): cinco
  // escrituras contra un conflicto que no iba a ceder. Con sólo el mensaje
  // nuevo bajó a tres, y 2 de 3 corridas seguían probando una más.
  describe("G7 · guardar que choca dos veces seguidas cierra el turno", () => {
    const conEditarHtml = [...tools, { name: "editar_html" }];
    const choque = (sinSalida: boolean) => ({
      response: { ok: false, error: sinSalida ? "reintentar no lo arregla" : "vuelve a intentarlo" },
      ...(sinSalida ? { guardarSinSalida: true as const } : {}),
    });

    it("🔴 la escritura que venía detrás en la misma tanda no se ejecuta, y el turno cierra sin herramientas", async () => {
      const escrituras: string[] = [];
      let instruccion = "";
      const r = await runAgentLoop({
        messages: [{ role: "user", content: "cambia el titular a Vitalvet" }], tools: conEditarHtml,
        openStream: scripted(
          llama("editar_texto", { resumen: "titular" }),
          [
            { type: "function_call", name: "editar_texto", args: { resumen: "titular otra vez" } },
            { type: "function_call", name: "editar_html", args: { resumen: "titular por html" } },
            usage(10),
            done,
          ],
          llama("editar_html", { resumen: "cuarto intento" }),
          dice("Listo."),
        ),
        runTool: async (n, a) => {
          escrituras.push(`${n}:${String(a.resumen)}`);
          return choque(escrituras.length >= 2);
        },
        closeOut: (m) => {
          instruccion = ultimoDelUsuario(m);
          return (async function* () {
            yield { type: "text_delta" as const, text: "No pude guardar: otra escritura cambia la página a la vez." };
          })();
        },
        emit: () => {},
      });
      expect(escrituras, "se ejecutaban las escrituras que venían detrás").toEqual([
        "editar_texto:titular",
        "editar_texto:titular otra vez",
      ]);
      expect(instruccion).toMatch(/couldn't be saved/);
      expect(r.finalText).toBe("No pude guardar: otra escritura cambia la página a la vez.");
      expect(r.rechazos.map((x) => x.tool)).toEqual(["editar_html"]);
      // Un turno que no pudo guardar nada no se cobra (regla del 2026-07-07).
      expect(r.sinCobro).toBe("conflicto");
    });

    it("BRAZO DE CONTROL: un choque y luego un guardado bueno siguen el turno normal", async () => {
      let n = 0;
      let cerro = false;
      const r = await runAgentLoop({
        messages: [{ role: "user", content: "cambia el titular a Vitalvet" }], tools: conEditarHtml,
        openStream: scripted(
          llama("editar_texto", { resumen: "titular" }),
          llama("editar_texto", { resumen: "titular otra vez" }),
          dice("Listo, el titular dice Vitalvet."),
        ),
        runTool: async () => (++n === 1 ? choque(false) : real("titular")),
        closeOut: () => {
          cerro = true;
          return (async function* () { yield { type: "text_delta" as const, text: "x" }; })();
        },
        emit: () => {},
      });
      expect(n).toBe(2);
      expect(cerro).toBe(false);
      expect(r.finalText).toBe("Listo, el titular dice Vitalvet.");
      // Un turno normal se cobra como siempre.
      expect(r.sinCobro).toBeUndefined();
    });
  });

});

// H4, parte 3: la ruta guarda lo que vio el modelo en este turno para
// reconstruir el historial del siguiente desde la base, como Claude Code. El
// bucle trabaja sobre una COPIA de los mensajes, así que lo tiene que devolver.
describe("H4 — el bucle devuelve la transcripción del turno", () => {
  it("las llamadas con sus argumentos, las respuestas enteras y el texto final", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "pon el titular Vitalvet" }],
      tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, done],
        [{ type: "text_delta", text: "Listo, el titular dice Vitalvet." }, done],
      ),
      runTool: async () => ({ response: { ok: true, tool_result: "1\t<h1>Hola</h1>" } }),
      emit: () => {},
    });
    const t = r.transcripcion ?? [];
    // Nada de lo que llegó de fuera: sólo lo del turno.
    expect(t.some((m) => m.content === "pon el titular Vitalvet")).toBe(false);
    expect(t[0]!.functionCalls![0]).toEqual({ name: "Read", args: { file_path: "/index.html" } });
    expect(t[1]!.functionResponses![0]!.response.tool_result).toBe("1\t<h1>Hola</h1>");
    expect(t.at(-1)).toEqual({ role: "assistant", content: "Listo, el titular dice Vitalvet." });
  });

  it("CONTRA-PRUEBA: un turno sin texto final no inventa un mensaje vacío", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: scripted([done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect((r.transcripcion ?? []).every((m) => m.content.trim() !== "" || m.functionCalls || m.functionResponses)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// LEN 2.1 · EL TECHO DE DINERO DEL TURNO (diagnóstico §3.1, §4.4 punto 4).
//
// Sin topes de vueltas desde H1 y sin cliente delante desde que el turno no
// muere con él, lo único que acota un turno que trabaja es esto. La cuenta en
// créditos es de la ruta; aquí se prueba CUÁNDO se pregunta y cómo se cierra.
describe("el techo de dinero del turno", () => {
  const dosEdiciones = () =>
    scripted(
      [{ type: "function_call", name: "editar_pagina", args: { n: 1 } }, usage(50), done],
      [{ type: "function_call", name: "editar_pagina", args: { n: 2 } }, usage(50), done],
      [{ type: "text_delta", text: "Listo, todo hecho." }, usage(5), done],
    );

  // LA LISTA DE PROGRESO (spec local 2026-10-15) — REVIEW FOCUS 4.
  const avisos = (m: Message[]) => m.filter((x) => x.role === "user" && String(x.content).includes("the credits left in the user's account are almost used up"));

  it("🔴 al cruzar el 70 % sale UN aviso, y no se repite en las vueltas siguientes", async () => {
    const vistos: Message[][] = [];
    const guion = dosEdiciones();
    await runAgentLoop({
      messages: [{ role: "user", content: "hazme la tienda entera" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      nearBudget: (g) => g.outputTokens >= 50,
    });
    expect(avisos(vistos[0]!)).toHaveLength(0);
    expect(avisos(vistos[1]!)).toHaveLength(1);
    expect(avisos(vistos[2]!)).toHaveLength(1);
    // Sin lista: el aviso de «lo hecho y lo pendiente».
    expect(String(avisos(vistos[1]!)[0]!.content)).toContain("what is still pending");
  });

  it("con una lista heredada y sin encargo, el aviso pide preguntar por el paso siguiente", async () => {
    const vistos: Message[][] = [];
    const guion = dosEdiciones();
    await runAgentLoop({
      messages: [{ role: "user", content: "sigue" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      nearBudget: (g) => g.outputTokens >= 50,
      initialTodos: [{ content: "Galería", status: "pending" }],
    });
    expect(String(avisos(vistos[1]!)[0]!.content)).toContain("ask whether to continue with the next step");
  });

  it("con un encargo que sigue solo, el aviso dice que no pregunte", async () => {
    const vistos: Message[][] = [];
    const guion = dosEdiciones();
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true }, todos: [{ content: "Galería", status: "in_progress" as const }] }),
      emit: () => {},
      nearBudget: (g) => g.outputTokens >= 50,
      goalContinues: () => true,
    });
    expect(String(avisos(vistos[1]!)[0]!.content)).toContain("so do not ask");
  });

  it("BRAZO DE CONTROL: sin `nearBudget` no hay aviso nunca", async () => {
    const vistos: Message[][] = [];
    const guion = dosEdiciones();
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(vistos.every((m) => avisos(m).length === 0)).toBe(true);
  });

  // EL RECORDATORIO DE LA LISTA, el de Claude Code (lib/agent/todo-list.ts).
  // Producción, 24/10: una lista de 5 escrita al principio y nunca tocada en 40 llamadas.
  const recordatorios = (m: Message[]) => m.filter((x) => x.role === "user" && String(x.content).includes("tool hasn't been used recently"));
  const listaYOnceLecturas = () =>
    scripted(
      [{ type: "function_call", name: "todo_write", args: { todos: [{ content: "Juego", status: "in_progress" }] } }, done],
      ...Array.from({ length: 11 }, (): StreamEvent[] => [{ type: "function_call", name: "Read", args: { file_path: "/a" } }, done]),
      [{ type: "text_delta", text: "Listo." }, done],
    );

  it("🔴 diez pasos sin todo_write: el paso siguiente lleva el recordatorio con la lista", async () => {
    const vistos: Message[][] = [];
    const guion = listaYOnceLecturas();
    await runAgentLoop({
      messages: [{ role: "user", content: "hazme un juego" }],
      tools: [{ name: "todo_write" }, { name: "Read" }],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async (name) => (name === "todo_write"
        ? { response: { ok: true }, todos: [{ content: "Juego", status: "in_progress" as const }] }
        : { response: { ok: true } }),
      emit: () => {},
    });
    // Petición k = lo visto tras k pasos del modelo; el de todo_write es el 1.º.
    expect(recordatorios(vistos[10]!)).toHaveLength(0);
    expect(recordatorios(vistos[11]!)).toHaveLength(1);
    expect(String(recordatorios(vistos[11]!)[0]!.content)).toContain("[1. [in_progress] Juego]");
    expect(recordatorios(vistos[12]!)).toHaveLength(1);
  });

  it("BRAZO DE CONTROL: sin todo_write entre las herramientas no hay recordatorio", async () => {
    const vistos: Message[][] = [];
    const guion = listaYOnceLecturas();
    await runAgentLoop({
      messages: [{ role: "user", content: "hazme un juego" }], tools: [{ name: "Read" }],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(vistos.every((m) => recordatorios(m).length === 0)).toBe(true);
  });

  it("🔴 al 100 % el cierre recibe la lista como hechos", async () => {
    const instrucciones: string[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "hazme la tienda entera" }], tools: [],
      openStream: dosEdiciones(),
      closeOut: (m) => {
        instrucciones.push(String(m.at(-1)?.content ?? ""));
        return scripted([{ type: "text_delta", text: "Paré." }, usage(5), done])(m);
      },
      runTool: async () => ({
        response: { ok: true },
        todos: [{ content: "Inicio", status: "completed" as const }, { content: "Menú", status: "in_progress" as const }],
      }),
      emit: () => {},
      excedePresupuesto: (g) => g.outputTokens >= 100,
    });
    expect(instrucciones[0]).toContain("ran out of credits");
    expect(instrucciones[0]).toContain("1. [completed] Inicio");
    expect(instrucciones[0]).toContain("2. [in_progress] Menú");
  });

  it("🔴 pasado el techo, el turno cierra con su propio cierre y `budget_limit`", async () => {
    const vistos: number[] = [];
    const instrucciones: string[] = [];
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hazme la tienda entera" }], tools: [],
      openStream: dosEdiciones(),
      closeOut: (m) => {
        instrucciones.push(String(m.at(-1)?.content ?? ""));
        return scripted([{ type: "text_delta", text: "Paré al llegar al tope de gasto." }, usage(5), done])(m);
      },
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
      excedePresupuesto: (g) => {
        vistos.push(g.outputTokens);
        return g.outputTokens >= 100;
      },
    });
    expect(r.topeAlcanzado).toBe("budget_limit");
    expect(r.terminalError).toBe(true);
    // Cierre elegante: texto, no la tarjeta roja.
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(r.finalText).toContain("tope de gasto");
    // Se le dice POR QUÉ para: el gasto, no los pasos.
    expect(instrucciones[0]).toContain("ran out of credits");
    expect(instrucciones[0]).not.toContain("step limit");
    // Se pregunta ANTES de cada llamada, con lo acumulado: 0, 50 y 100.
    expect(vistos).toEqual([0, 50, 100]);
  });

  it("sin texto de cierre, el error lleva el código `budget_limit`", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: dosEdiciones(),
      closeOut: scripted([done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
      excedePresupuesto: (g) => g.outputTokens >= 50,
    });
    const err = events.find((e) => e.type === "error") as { code?: string } | undefined;
    expect(err?.code).toBe("budget_limit");
    expect(r.topeAlcanzado).toBe("budget_limit");
  });

  it("BRAZO DE CONTROL: por debajo del techo el turno termina como siempre", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: dosEdiciones(),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      excedePresupuesto: () => false,
    });
    expect(r.topeAlcanzado).toBeNull();
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toBe("Listo, todo hecho.");
  });
});

// ── H15 · LEN RECUERDA LO QUE PENSÓ (01/10) ──────────────────────────────────
//
// Len tiraba su razonamiento entre pasos: cada vuelta trabajaba sin el porqué de
// las anteriores, y Fireworks le pintaba cada paso como `<think></think>`. El
// arnés de DeepSeek (con el que se evaluó V4.1) lo devuelve en CADA mensaje del
// asistente que pensó, con llamadas o sin ellas, y conserva lo pensado de una
// respuesta cortada por tope. Al dueño no se le enseña.
describe("H15 · el razonamiento vuelve al modelo dentro del turno", () => {
  const pensado = (text: string): StreamEvent => ({ type: "reasoning", text });
  const razonamientos = (m: Message[]) => m.filter((x) => x.role === "assistant").map((x) => x.reasoning);

  it("🔴 cada mensaje del asistente lleva el razonamiento de SU vuelta", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [pensado("busco la marca"), { type: "function_call", name: "toggle_module", args: { module: "members" } }, usage(5), done],
      [pensado("ahora el pie"), { type: "function_call", name: "toggle_module", args: { module: "bookings" } }, usage(5), done],
      [{ type: "text_delta", text: "Listo." }, usage(5), done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "activa las dos" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async (name) => ({ response: { ok: true }, action: { tool: name, ok: true, summary: name } }),
      emit: () => {},
    });
    expect(r.terminalError).toBe(false);
    expect(vistos).toHaveLength(3);
    expect(razonamientos(vistos[1]!)).toEqual(["busco la marca"]);
    expect(razonamientos(vistos[2]!)).toEqual(["busco la marca", "ahora el pie"]);
  });

  // ⚰️ «también el paso de sólo texto al que se le insiste»: no queda vuelta
  // insistida que lleve razonamiento (insistencia retirada el 2026-10-17).

  it("🔴 se cortó pensando: lo que pensó vuelve con el aviso, para seguir donde iba", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [pensado("el titular va en el h1, y luego"), usage(32_768), { type: "done", stopReason: { kind: "max_tokens" } }],
      [{ type: "text_delta", text: "Listo." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(r.terminalError).toBe(false);
    const asistente = vistos[1]!.find((x) => x.role === "assistant");
    expect(asistente).toEqual({ role: "assistant", content: "", reasoning: "el titular va en el h1, y luego" });
    expect(vistos[1]!.at(-1)!.content).toContain("nothing came out");
  });

  it("una vuelta que no pensó no lleva el campo", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "toggle_module", args: { module: "members" } }, done],
      [{ type: "text_delta", text: "Listo." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { vistos.push(m.map((x) => ({ ...x }))); return guion(m); },
      runTool: async (name) => ({ response: { ok: true }, action: { tool: name, ok: true, summary: name } }),
      emit: () => {},
    });
    expect(vistos[1]!.find((x) => x.role === "assistant")).not.toHaveProperty("reasoning");
  });

  it("al dueño no le llega ni una letra de lo pensado", async () => {
    const eventos: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [pensado("SECRETO-PENSADO"), { type: "function_call", name: "toggle_module", args: { module: "members" } }, done],
        [pensado("SECRETO-PENSADO"), { type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async (name) => ({ response: { ok: true }, action: { tool: name, ok: true, summary: name } }),
      emit: (e) => eventos.push(e),
    });
    expect(JSON.stringify(eventos)).not.toContain("SECRETO-PENSADO");
  });
});

describe("pieza 4 · las llamadas de una vuelta, planificadas como DeepSeek", () => {
  const lento = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function correr(
    vuelta: StreamEvent[],
    o: {
      maxParallelToolCalls?: number;
      duracion?: (name: string, a: Record<string, unknown>) => number;
      maxToolCalls?: number;
      alEmpezar?: (name: string, a: Record<string, unknown>) => void;
      signal?: AbortSignal;
    } = {},
  ) {
    const log: string[] = [];
    const events: AgentStreamEvent[] = [];
    let enVuelo = 0;
    let maxEnVuelo = 0;
    let respuestas: string[] = [];
    const guion = scripted(vuelta, [{ type: "text_delta", text: "fin" }, usage(1), done]);
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      ...(o.maxParallelToolCalls ? { maxParallelToolCalls: o.maxParallelToolCalls } : {}),
      ...(o.maxToolCalls ? { maxToolCalls: o.maxToolCalls } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
      openStream: (messages) => {
        const ultima = messages[messages.length - 1];
        if (ultima?.functionResponses) respuestas = ultima.functionResponses.map((f) => String(f.response.tool_result ?? f.response.error));
        return guion(messages);
      },
      runTool: async (name, a) => {
        enVuelo++;
        maxEnVuelo = Math.max(maxEnVuelo, enVuelo);
        const id = `${name} ${String(a.file_path ?? a.query ?? "")}`;
        log.push(`empieza ${id}`);
        o.alEmpezar?.(name, a);
        await lento(o.duracion?.(name, a) ?? 20);
        enVuelo--;
        log.push(`acaba ${id}`);
        return { response: { ok: true, tool_result: id } };
      },
      emit: (e) => events.push(e),
    });
    return { r, log, maxEnVuelo, respuestas, events };
  }

  const lecturasYEdit = [
    { type: "function_call", name: "Read", args: { file_path: "/a" } },
    { type: "function_call", name: "Read", args: { file_path: "/b" } },
    { type: "function_call", name: "Edit", args: { file_path: "/c" } },
    { type: "function_call", name: "Read", args: { file_path: "/d" } },
    usage(10),
    done,
  ] as StreamEvent[];

  it("las dos lecturas del principio a la vez; el Edit, barrera; la lectura de detrás, después; respuestas en el orden del modelo", async () => {
    const { log, maxEnVuelo, respuestas } = await correr(lecturasYEdit);
    expect(maxEnVuelo).toBe(2);
    expect(log.slice(0, 2)).toEqual(["empieza Read /a", "empieza Read /b"]);
    expect(log.indexOf("empieza Edit /c")).toBeGreaterThan(log.indexOf("acaba Read /b"));
    expect(log.indexOf("empieza Read /d")).toBeGreaterThan(log.indexOf("acaba Edit /c"));
    expect(respuestas).toEqual(["Read /a", "Read /b", "Edit /c", "Read /d"]);
  });

  it("también las de DETRÁS de una barrera van juntas (F1 sólo juntaba las del principio)", async () => {
    const { log } = await correr([
      { type: "function_call", name: "Edit", args: { file_path: "/c" } },
      { type: "function_call", name: "Read", args: { file_path: "/a" } },
      { type: "function_call", name: "Grep", args: { file_path: "/b" } },
      usage(10),
      done,
    ] as StreamEvent[]);
    expect(log.indexOf("empieza Grep /b")).toBeLessThan(log.indexOf("acaba Read /a"));
  });

  it("con tope 1, todo en serie (brazo de control)", async () => {
    const { maxEnVuelo, respuestas } = await correr(lecturasYEdit, { maxParallelToolCalls: 1 });
    expect(maxEnVuelo).toBe(1);
    expect(respuestas).toEqual(["Read /a", "Read /b", "Edit /c", "Read /d"]);
  });

  it("la tarjeta de cada una sale AL EMPEZAR, y su 'done' en el orden del modelo aunque acabe antes", async () => {
    const { events } = await correr(
      [
        { type: "function_call", name: "Read", args: { file_path: "/lenta" } },
        { type: "function_call", name: "Read", args: { file_path: "/rapida" } },
        usage(10),
        done,
      ] as StreamEvent[],
      { duracion: (_n, a) => (a.file_path === "/lenta" ? 40 : 1) },
    );
    const tarjetas = events
      .filter((e) => e.type === "action")
      .map((e) => `${(e as { status: string }).status} ${(e as { summary: string }).summary}`);
    expect(tarjetas).toEqual(["running lenta", "running rapida", "done lenta", "done rapida"]);
  });

  it("🔴 use_page con un clic no se solapa con nada", async () => {
    const { log } = await correr([
      { type: "function_call", name: "Read", args: { file_path: "/a" } },
      { type: "function_call", name: "use_page", args: { steps: [{ click: "Enviar" }] } },
      { type: "function_call", name: "Read", args: { file_path: "/b" } },
      usage(10),
      done,
    ] as StreamEvent[]);
    expect(log.indexOf("empieza use_page ")).toBeGreaterThan(log.indexOf("acaba Read /a"));
    expect(log.indexOf("empieza Read /b")).toBeGreaterThan(log.indexOf("acaba use_page "));
  });

  it("🔴 el ■ a mitad de grupo: las empezadas se quedan, las demás 'abortadas' sin tarjeta, ninguna empieza después, cierra cancelado", async () => {
    const ac = new AbortController();
    const { r, log, respuestas, events } = await correr(
      [
        { type: "function_call", name: "Read", args: { file_path: "/a" } },
        { type: "function_call", name: "Read", args: { file_path: "/b" } },
        { type: "function_call", name: "Read", args: { file_path: "/c" } },
        { type: "function_call", name: "Edit", args: { file_path: "/x" } },
        usage(10),
        done,
      ] as StreamEvent[],
      {
        maxParallelToolCalls: 2,
        signal: ac.signal,
        alEmpezar: (_n, a) => {
          if (a.file_path === "/b") ac.abort();
        },
      },
    );
    expect(log.filter((l) => l.startsWith("empieza"))).toEqual(["empieza Read /a", "empieza Read /b"]);
    expect(r.errorCode).toBe("cancelled");
    expect(events.filter((e) => e.type === "action" && (e as { status: string }).status === "running")).toHaveLength(2);
    // La transcripción del turno queda equilibrada: las cuatro llamadas con su respuesta.
    const ultimo = r.transcripcion?.[r.transcripcion.length - 1];
    expect(ultimo?.functionResponses?.map((f) => String(f.response.tool_result ?? f.response.error))).toEqual([
      "Read /a",
      "Read /b",
      "tool call aborted before dispatch",
      "tool call aborted before dispatch",
    ]);
    expect(respuestas).toEqual([]);
  });

  it("🔴 el tope de acciones a mitad de grupo: no empieza la que topa, la empezada se confirma y el cierre la ve", async () => {
    const { log, r } = await correr(
      [
        { type: "function_call", name: "web_search", args: { query: "uno" } },
        { type: "function_call", name: "web_search", args: { query: "dos" } },
        usage(10),
        done,
      ] as StreamEvent[],
      { maxToolCalls: 1 },
    );
    expect(log.filter((l) => l.startsWith("empieza"))).toEqual(["empieza web_search uno"]);
    expect(r.topeAlcanzado).toBe("tool_limit");
  });

  it("una errata y una inexistente en mitad del grupo responden en su sitio", async () => {
    const { respuestas } = await correr([
      { type: "function_call", name: "Read", args: { file_path: "/a" } },
      { type: "function_call", name: "NoExiste", args: {} },
      { type: "function_call", name: "Read", args: { file_path: "/b" } },
      usage(10),
      done,
    ] as StreamEvent[]);
    expect(respuestas[0]).toBe("Read /a");
    expect(respuestas[2]).toBe("Read /b");
    expect(respuestas).toHaveLength(3);
  });
});

describe("reintentos ante fallos del proveedor (como el arnés de DeepSeek)", () => {
  const fallo = (code?: "server" | "transport" | "rate_limit"): StreamEvent => ({
    type: "done",
    stopReason: { kind: "error", error: "http_503", ...(code ? { code } : {}) },
  });

  it("un 503 se reintenta y el turno termina bien, sin error a la vista", async () => {
    const events: AgentStreamEvent[] = [];
    const esperas: number[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([fallo("server")], [{ type: "text_delta", text: "¡Hola!" }, usage(5), done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async (ms) => { esperas.push(ms); },
    });
    expect(r.finalText).toBe("¡Hola!");
    expect(r.terminalError).toBe(false);
    expect(events.filter((e) => e.type === "retry")).toHaveLength(1);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(esperas).toHaveLength(1);
    expect(esperas[0]).toBeGreaterThanOrEqual(450);
    expect(esperas[0]).toBeLessThanOrEqual(550);
  });

  it("lo que el intento fallido llegó a escribir se retira y NO entra en la conversación", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "Voy a mir" }, fallo("transport")],
      [{ type: "text_delta", text: "Listo." }, usage(5), done],
    );
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async () => {},
    });
    const retry = events.find((e) => e.type === "retry") as Extract<AgentStreamEvent, { type: "retry" }>;
    expect(retry.discardChars).toBe("Voy a mir".length);
    expect(r.finalText).toBe("Listo.");
    expect(JSON.stringify(vistos[1])).not.toContain("Voy a mir");
  });

  it("si ya había hablado en una vuelta anterior, el separador del intento fallido también se retira", async () => {
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "busca" }], tools: [],
      openStream: scripted(
        [{ type: "text_delta", text: "Miro." }, { type: "function_call", name: "Read", args: { file_path: "/index.html" } }, usage(5), done],
        [{ type: "text_delta", text: "Ya v" }, fallo("server")],
        [{ type: "text_delta", text: "Ya está." }, usage(5), done],
      ),
      runTool: async () => ({ response: { ok: true, tool_result: "1\t<h1>" }, action: { tool: "Read", ok: true, summary: "/index.html" } }),
      emit: (e) => events.push(e),
      sleep: async () => {},
    });
    const retry = events.find((e) => e.type === "retry") as Extract<AgentStreamEvent, { type: "retry" }>;
    expect(retry.discardChars).toBe("\n\n".length + "Ya v".length);
  });

  // EL SEGUNDO PROVEEDOR (spec local 2026-10-16-second-provider): cuando el
  // cerebro cambia de proveedor, el paso se repite en el nuevo con sus propios
  // reintentos completos, sin espera, y lo escrito por el intento no se repite.
  it("a switchedProvider done retries the step with a fresh attempt count and no repeated text", async () => {
    const switched: StreamEvent = {
      type: "done",
      stopReason: { kind: "error", error: "http_400", code: "server", switchedProvider: true },
    };
    const events: AgentStreamEvent[] = [];
    const esperas: number[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted(
        [fallo("server")], [fallo("server")], [fallo("server")],
        [{ type: "text_delta", text: "Voy a mir" }, switched],
        [fallo("server")], [fallo("server")], [fallo("server")], [fallo("server")], [fallo("server")],
        [{ type: "text_delta", text: "Listo." }, usage(5), done],
      ),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async (ms) => { esperas.push(ms); },
    });
    expect(r.finalText).toBe("Listo.");
    expect(r.terminalError).toBe(false);
    expect(events.some((e) => e.type === "error")).toBe(false);
    // Lo que ve el dueño: el texto se pinta y cada `retry` retira su parte.
    let visto = "";
    for (const e of events) {
      if (e.type === "text") visto += e.text;
      if (e.type === "retry") visto = visto.slice(0, Math.max(0, visto.length - e.discardChars));
    }
    // (Un turno sólo de texto recibe la insistencia de siempre y el guion
    // repite «Listo.»: eso no es del cambio.)
    expect(visto.startsWith("Listo.")).toBe(true);
    expect(visto).not.toContain("Voy a mir");
    // 3 esperas en el principal + 5 en el respaldo; el cambio no espera.
    expect(esperas).toHaveLength(8);
  });

  it("a switch with nothing written says nothing to the owner", async () => {
    const switched: StreamEvent = {
      type: "done",
      stopReason: { kind: "error", error: "http_402", code: "server", switchedProvider: true },
    };
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([switched], [{ type: "text_delta", text: "Hola." }, usage(5), done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async () => { throw new Error("a switch must not wait"); },
    });
    expect(events.filter((e) => e.type === "retry")).toHaveLength(0);
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.find((e) => e.type === "text")).toEqual({ type: "text", text: "Hola." });
  });

  // Lo que el bucle ESTIMA de un intento fallido sin uso (el prompt entero sin
  // caché) es del proveedor que se deja: tras un cambio, como el `minus` del
  // cerebro, no se cobra. Sale aparte para que la ruta lo reste.
  describe("estimated failed attempts before a provider switch", () => {
    const switched: StreamEvent = {
      type: "done",
      stopReason: { kind: "error", error: "http_503", code: "server", switchedProvider: true },
    };
    const pedido: Message[] = [{ role: "user", content: "hola" }];

    it("are reported as forgiven usage, every failed attempt on the provider left", async () => {
      const r = await runAgentLoop({
        messages: pedido, tools: [{ name: "Read" }],
        openStream: scripted(
          [{ type: "text_delta", text: "Voy" }, fallo("server")],
          [{ type: "reasoning", text: "pienso" }, { type: "text_delta", text: "Voy a mir" }, switched],
          [{ type: "text_delta", text: "Listo." }, usage(5), done],
        ),
        runTool: async () => { throw new Error("must not run"); },
        emit: () => {},
        sleep: async () => {},
      });
      const prompt = estimateTokens(pedido);
      const tok = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);
      expect(r.forgivenUsage).toEqual({
        inputTokens: 2 * prompt,
        outputTokens: tok("Voy".length) + tok("Voy a mir".length + "pienso".length),
        cachedTokens: 0,
        thinkingTokens: tok("pienso".length),
      });
      // Lo REAL no cambia: el turno sigue contando lo que estimó.
      expect(r.usage.inputTokens).toBe(100 + 2 * prompt);
    });

    it("BRAZO DE CONTROL: a failed attempt retried on the same provider is billed as before", async () => {
      const r = await runAgentLoop({
        messages: pedido, tools: [{ name: "Read" }],
        openStream: scripted(
          [{ type: "text_delta", text: "Voy a mir" }, fallo("server")],
          [{ type: "text_delta", text: "Listo." }, usage(5), done],
        ),
        runTool: async () => { throw new Error("must not run"); },
        emit: () => {},
        sleep: async () => {},
      });
      expect(r.forgivenUsage).toBeUndefined();
      expect(r.usage.inputTokens).toBe(100 + estimateTokens(pedido));
    });

    it("reach the ceiling question as its second argument", async () => {
      const preguntas: (AgentLoopResult["usage"] | undefined)[] = [];
      await runAgentLoop({
        messages: pedido, tools: [{ name: "Read" }],
        openStream: scripted(
          [{ type: "text_delta", text: "Voy a mir" }, switched],
          [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, usage(5), done],
          [{ type: "text_delta", text: "Listo." }, usage(5), done],
        ),
        runTool: async () => ({ response: { ok: true, tool_result: "1\t<h1>" }, action: { tool: "Read", ok: true, summary: "/index.html" } }),
        excedePresupuesto: (_g, forgiven) => { preguntas.push(forgiven); return false; },
        emit: () => {},
        sleep: async () => {},
      });
      expect(preguntas.at(-1)).toEqual({
        inputTokens: estimateTokens(pedido),
        outputTokens: Math.ceil("Voy a mir".length / CHARS_PER_TOKEN),
        cachedTokens: 0,
        thinkingTokens: 0,
      });
    });
  });

  // Las llamadas FUERA del bucle de reintentos —el resumen y los cierres— no
  // tienen intento que repetir: si el cerebro las corta para pasar al
  // respaldo, se vuelven a abrir (ya en el respaldo) y lo recogido se tira.
  describe("calls outside the retry loop reopen after a provider switch", () => {
    const switched: StreamEvent = {
      type: "done",
      stopReason: { kind: "error", error: "http_503", code: "server", switchedProvider: true },
    };
    const seen = (events: AgentStreamEvent[]): string => {
      let visto = "";
      for (const e of events) {
        if (e.type === "text") visto += e.text;
        if (e.type === "retry") visto = visto.slice(0, Math.max(0, visto.length - e.discardChars));
      }
      return visto;
    };

    it("the cap close-out reopens and keeps only the fallback's text", async () => {
      const events: AgentStreamEvent[] = [];
      let closeOuts = 0;
      const closeOut = scripted(
        [{ type: "text_delta", text: "Me qued" }, switched],
        [{ type: "text_delta", text: "Cambié el titular." }, usage(4), done],
      );
      const r = await runAgentLoop({
        messages: [{ role: "user", content: "cambia dos cosas" }],
        tools: [{ name: "editar_texto" }, { name: "editar_html" }] as unknown as Parameters<typeof runAgentLoop>[0]["tools"],
        maxToolCalls: 1,
        openStream: scripted([
          { type: "function_call", name: "editar_texto", args: { resumen: "titular" } },
          { type: "function_call", name: "editar_html", args: { resumen: "seccion" } },
          usage(10),
          done,
        ]),
        runTool: async () => ({ response: { ok: true, edits_aplicados: 1, cambio: "cambio" } }),
        closeOut: (m) => { closeOuts += 1; return closeOut(m); },
        emit: (e) => events.push(e),
      });
      expect(closeOuts).toBe(2);
      expect(r.finalText).toBe("Cambié el titular.");
      expect(seen(events)).toBe("Cambié el titular.");
    });

    it("the no-way-out close-out reopens and keeps only the fallback's text", async () => {
      const falla: StreamEvent[] = [
        { type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: "carro", new_string: "x" } },
        done,
      ];
      const hecho: StreamEvent[] = [
        { type: "function_call", name: "Edit", args: { file_path: "/index.html", old_string: "a", new_string: "b" } },
        done,
      ];
      const events: AgentStreamEvent[] = [];
      let closeOuts = 0;
      const closeOut = scripted(
        [{ type: "text_delta", text: "Quedó el c" }, switched],
        [{ type: "text_delta", text: "Quedó el carrito; no pude más." }, done],
      );
      const r = await runAgentLoop({
        messages: [{ role: "user", content: "x" }], tools: [],
        openStream: scripted(hecho, falla),
        runTool: async (_n, a) =>
          a.old_string === "a"
            ? { response: { ok: true, cambio: "cambio" }, action: { tool: "Edit", ok: true, summary: "carrito" }, updatedHtml: "<p/>", page: null }
            : { response: { ok: false, error: "old_string is not in the file." } },
        closeOut: (m) => { closeOuts += 1; return closeOut(m); },
        emit: (e) => events.push(e),
      });
      expect(closeOuts).toBe(2);
      expect(r.finalText).toBe("Quedó el carrito; no pude más.");
      expect(r.sinCobro).toBe("rechazos");
      expect(seen(events).endsWith("Quedó el carrito; no pude más.")).toBe(true);
      expect(seen(events)).not.toContain("Quedó el cQuedó");
    });

    it("the compaction summary reopens instead of dropping the summary", async () => {
      const vistos: Message[][] = [];
      const guion = scripted(
        [{ type: "text_delta", text: "## Primary Req" }, switched],
        [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, usage(10), done],
        [{ type: "text_delta", text: "Hecho." }, usage(5), done],
      );
      const historial: Message[] = [
        { role: "system", content: "s" }, { role: "user", content: "manual" },
        ...Array.from({ length: 10 }, (_, i): Message => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(70) })),
        { role: "user", content: "ahora haz esto" },
      ];
      const r = await runAgentLoop({
        messages: historial, tools: [{ name: "Read" }],
        compaction: { policy: { thresholdTokens: 100, retainTokens: 20 }, firstIndex: 2 },
        openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
        runTool: async () => { throw new Error("must not run"); },
        emit: () => {},
      });
      const esResumen = (m: Message[]) => m.at(-1)?.content.includes("You are performing a CONTEXT CHECKPOINT COMPACTION") === true;
      expect(esResumen(vistos[0]!)).toBe(true);
      expect(esResumen(vistos[1]!)).toBe(true);
      expect(JSON.stringify(vistos[2])).toContain("<compacted-summary>");
      expect(JSON.stringify(vistos[2])).not.toContain("## Primary Req\n");
      expect(r.finalText).toBe("Hecho.");
    });
  });

  it("tras 5 reintentos fallidos, el turno termina con el error de siempre", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([fallo("server")]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async () => {},
    });
    expect(events.filter((e) => e.type === "retry")).toHaveLength(5);
    expect(events.filter((e) => e.type === "error" && e.code === "upstream")).toHaveLength(1);
    expect(r.terminalError).toBe(true);
  });

  it("BRAZO DE CONTROL: un fallo sin código (un 400) no se reintenta", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: scripted([fallo()], [{ type: "text_delta", text: "no debe llegar" }, done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      sleep: async () => { throw new Error("no debe esperar"); },
    });
    expect(events.some((e) => e.type === "retry")).toBe(false);
    expect(r.terminalError).toBe(true);
    expect(r.finalText).not.toContain("no debe llegar");
  });

  // ⚰️ «el ■ durante la espera, en una vuelta RETENIDA»: ya no hay vuelta retenida
  // (insistencia retirada el 2026-10-17).

  it("el ■ durante la espera corta sin lanzar otro intento", async () => {
    const ctrl = new AbortController();
    const events: AgentStreamEvent[] = [];
    let llamadas = 0;
    const guion = scripted([fallo("server")], [{ type: "text_delta", text: "no debe llegar" }, done]);
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "hola" }], tools: [],
      openStream: (m) => { llamadas += 1; return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
      signal: ctrl.signal,
      sleep: async () => { ctrl.abort(); },
    });
    expect(llamadas).toBe(1);
    expect(events.some((e) => e.type === "error" && e.code === "cancelled")).toBe(true);
    expect(r.terminalError).toBe(true);
  });
});

describe("compactación dentro del turno (como el arnés de DeepSeek)", () => {
  // Cada guion es UNA llamada: una vuelta sin llamadas cierra el turno. Y 1 token de entrada
  // por llamada: la presión que se mide después es la de la conversación, no la
  // cifra fija de `usage`.
  const leer = [{ name: "Read" }];
  const uso = (o: number): StreamEvent => ({ type: "usage", inputTokens: 1, outputTokens: o, cachedTokens: 0, thinkingTokens: 0 });
  const historial = (n: number): Message[] => [
    { role: "system", content: "s" }, { role: "user", content: "manual" },
    ...Array.from({ length: n }, (_, i): Message => ({ role: i % 2 ? "assistant" : "user", content: "x".repeat(70) })),
    { role: "user", content: "ahora haz esto" },
  ];
  const compaction = { policy: { thresholdTokens: 100, retainTokens: 20 }, firstIndex: 2 };
  const esResumen = (m: Message[]) => m.at(-1)?.content.includes("You are performing a CONTEXT CHECKPOINT COMPACTION") === true;

  it("BRAZO DE CONTROL: sin `compaction`, el bucle no resume nada", async () => {
    const vistos: Message[][] = [];
    const guion = scripted([{ type: "text_delta", text: "ok" }, uso(1), done]);
    await runAgentLoop({
      messages: historial(10), tools: leer,
      openStream: (m) => { vistos.push(m); return guion(m); },
      runTool: async () => { throw new Error("must not run"); }, emit: () => {},
    });
    // (Puede haber más llamadas —el aviso de cierre—, pero ninguna es un resumen.)
    expect(vistos.some(esResumen)).toBe(false);
  });

  it("por encima del umbral, la primera llamada es el resumen y la segunda va compactada", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(10), done],
      [{ type: "text_delta", text: "Hecho." }, uso(5), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos[0]!.at(-1)!.content).toContain("You are performing a CONTEXT CHECKPOINT COMPACTION");
    expect(JSON.stringify(vistos[1])).toContain("<compacted-summary>");
    expect(vistos[1]!.at(-1)!.content).toBe("ahora haz esto");
    // El aviso de que empieza va ANTES de la llamada del resumen; el de que acabó, después.
    const tipos = events.map((e) => e.type);
    expect(tipos.indexOf("compaction_start")).toBeLessThan(tipos.indexOf("compaction"));
    expect(events).toContainEqual({ type: "compaction_start" });
    expect(events).toContainEqual({ type: "compaction", pruned: 0, summarized: true, discardChars: 0, preTokens: expect.any(Number) });
    expect(r.finalText).toBe("Hecho.");
    expect(r.usage.outputTokens).toBe(15); // el resumen se cobra
    expect(events.some((e) => e.type === "text" && e.text.includes("Primary Request"))).toBe(false); // el resumen NO se le enseña al dueño
  });

  it("un resumen que intenta llamar una herramienta se descarta, se cobra lo que usó y el turno sigue sin resumen", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(5), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); }, emit: () => {},
    });
    expect(JSON.stringify(vistos[1])).not.toContain("<compacted-summary>");
    expect(r.finalText).toBe("Hecho.");
    expect(r.usage.outputTokens).toBe(6);
  });

  it("con el ■ ya dado, no arranca una llamada de resumen", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const ctrl = new AbortController();
    ctrl.abort();
    const guion = scripted([{ type: "done", stopReason: { kind: "cancelled" } }]);
    await runAgentLoop({
      messages: historial(10), tools: leer, compaction, signal: ctrl.signal,
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos.some(esResumen)).toBe(false);
    expect(events.some((e) => e.type === "compaction_start")).toBe(false);
  });

  it("un desborde del proveedor compacta sin mirar el umbral y repite el paso una vez", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const desborde: StreamEvent = { type: "done", stopReason: { kind: "error", error: "http_400", code: "context_window_exceeded" } };
    const guion = scripted(
      [desborde],
      [{ type: "text_delta", text: "## Primary Request and Intent\n- r" }, uso(3), done],
      [{ type: "text_delta", text: "Hecho." }, uso(5), done],
    );
    // historial(10): con 4 mensajes el resumen (preámbulo + etiquetas, ~110 tokens) no encogería y se rechazaría.
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos).toHaveLength(3);
    expect(JSON.stringify(vistos[2])).toContain("<compacted-summary>");
    expect(r.finalText).toBe("Hecho.");
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("el segundo desborde del mismo turno ya no se reintenta: error claro", async () => {
    const desborde: StreamEvent = { type: "done", stopReason: { kind: "error", error: "http_400", code: "context_window_exceeded" } };
    const events: AgentStreamEvent[] = [];
    // historial(10), para que el PRIMER desborde sí se recupere y lo que se prueba sea el segundo.
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: scripted([desborde], [{ type: "text_delta", text: "r" }, uso(1), done], [desborde]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.terminalError).toBe(true);
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
  });

  it("BRAZO DE CONTROL: sin `compaction`, un desborde es un error como siempre (no se resume)", async () => {
    const desborde: StreamEvent = { type: "done", stopReason: { kind: "error", error: "http_400", code: "context_window_exceeded" } };
    const vistos: Message[][] = [];
    const r = await runAgentLoop({
      messages: historial(10), tools: leer,
      openStream: (m) => { vistos.push(m); return scripted([desborde])(m); },
      runTool: async () => { throw new Error("must not run"); }, emit: () => {},
    });
    expect(vistos).toHaveLength(1);
    expect(r.terminalError).toBe(true);
  });

  it("🔴 la transcripción del turno sobrevive a la compactación: lleva sus llamadas y respuestas, no el resumen", async () => {
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: guion,
      runTool: async () => ({ response: { ok: true, tool_result: "<html></html>" } }),
      emit: () => {},
    });
    const t = r.transcripcion ?? [];
    expect(t.some((m) => m.functionCalls?.[0]?.name === "Read")).toBe(true);
    expect(t.some((m) => m.functionResponses?.[0]?.name === "Read")).toBe(true);
    expect(t.at(-1)).toMatchObject({ role: "assistant", content: "Hecho." });
    expect(JSON.stringify(t)).not.toContain("<compacted-summary>");
  });

  // A11 (spec local 2026-10-25-a11-continuity): lo que vio el modelo tras resumir
  // vuelve en el resultado, para guardarlo en la fila como el `compact_boundary`.
  it("🔴 A11: un turno que resume devuelve su marca, con lo que vio el modelo después", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    const mark = r.compactionMark;
    expect(mark).toBeDefined();
    expect(mark!.trigger).toBe("pressure");
    expect(mark!.messages[0]!.content).toContain("<compacted-summary>");
    expect(mark!.messages).toEqual(vistos[1]!.slice(2));
    expect(mark!.fromTranscript).toBe(0);
    expect(mark!.preTokens).toBeGreaterThan(mark!.postTokens);
  });

  it("A11: un resumen rechazado no deja marca", async () => {
    const guion = scripted(
      [{ type: "function_call", name: "Read", args: {} }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: guion,
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(r.finalText).toBe("Hecho.");
    expect(r.compactionMark).toBeUndefined();
  });

  it("A11: con dos compactaciones en el turno, queda la última", async () => {
    const desborde: StreamEvent = { type: "done", stopReason: { kind: "error", error: "http_400", code: "context_window_exceeded" } };
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- uno" }, uso(1), done],
      [desborde],
      [{ type: "text_delta", text: "## Primary Request and Intent\n- dos" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compaction,
      openStream: guion,
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(r.finalText).toBe("Hecho.");
    expect(r.compactionMark?.trigger).toBe("overflow");
    expect(r.compactionMark?.messages[0]!.content).toContain("- dos");
  });

  // A11: la ruta ya no rechaza con 413 una charla que no cabe; se la pasa al
  // bucle con `compactFirst` y éste resume ANTES de la primera llamada de trabajo.
  it("🔴 A11: con compactFirst, la primera llamada es el resumen y el turno sigue", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compactFirst: true,
      compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(esResumen(vistos[0]!)).toBe(true);
    expect(JSON.stringify(vistos[1])).toContain("<compacted-summary>");
    expect(r.finalText).toBe("Hecho.");
    expect(r.compactionMark?.trigger).toBe("pressure");
  });

  it("🔴 A11: con compactFirst y un resumen que no sale, termina con context_too_long sin llamada de trabajo", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: historial(10), tools: leer, compactFirst: true,
      compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return scripted([{ type: "function_call", name: "Read", args: {} }, uso(1), done])(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos.every(esResumen)).toBe(true);
    expect(r.errorCode).toBe("context_too_long");
    expect(r.terminalError).toBe(true);
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
  });

  // A11: como Claude Code, tras resumir vuelven los ficheros leídos en lo
  // resumido, justo detrás del resumen, y entran en la marca.
  it("🔴 A11: tras resumir, los ficheros leídos vuelven detrás del resumen y en la marca", async () => {
    const vistos: Message[][] = [];
    const pedidos: string[][] = [];
    const conLectura: Message[] = [
      { role: "system", content: "s" }, { role: "user", content: "manual" },
      { role: "assistant", content: "", functionCalls: [{ name: "Read", args: { file_path: "/menu/index.html" } }] },
      { role: "user", content: "", functionResponses: [{ name: "Read", response: { ok: true, tool_result: "x".repeat(140) } }] },
      ...historial(10).slice(2),
    ];
    const VUELTA: Message = { role: "user", content: "Called the Read tool with the following input: {\"file_path\":\"/menu/index.html\"}\nResult of calling the Read tool:\n1\t<h1>Menú</h1>" };
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: conLectura, tools: leer,
      compaction: { ...compaction, restoreFiles: async (paths) => (pedidos.push([...paths]), VUELTA) },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(pedidos).toEqual([["/menu/index.html"]]);
    expect(vistos[1]![2]!.content).toContain("<compacted-summary>");
    expect(vistos[1]![3]).toEqual(VUELTA);
    expect(r.compactionMark?.messages[1]).toEqual(VUELTA);
  });

  // Como Claude Code, las skills cargadas vuelven también tras resumir, detrás
  // de los ficheros, y la marca dice cuáles ve el modelo desde ahí.
  it("🔴 tras resumir, las skills cargadas vuelven detrás de los ficheros y la marca dice cuáles", async () => {
    const vistos: Message[][] = [];
    const conservados: Message[][] = [];
    const conLectura: Message[] = [
      { role: "system", content: "s" }, { role: "user", content: "manual" },
      { role: "assistant", content: "", functionCalls: [{ name: "Read", args: { file_path: "/menu/index.html" } }] },
      { role: "user", content: "", functionResponses: [{ name: "Read", response: { ok: true, tool_result: "x".repeat(140) } }] },
      ...historial(10).slice(2),
    ];
    const VUELTA: Message = { role: "user", content: "Called the Read tool with the following input: {\"file_path\":\"/menu/index.html\"}\nResult of calling the Read tool:\n1\t<h1>Menú</h1>" };
    const SKILLS: Message = { role: "user", content: "<system-reminder>\n<skill_content name=\"office-xlsx\">…</skill_content>\n</system-reminder>" };
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: conLectura, tools: leer,
      compaction: {
        ...compaction,
        restoreFiles: async () => VUELTA,
        restoreSkills: (kept) => (conservados.push(structuredClone([...kept])), { message: SKILLS, loaded: ["office-xlsx"] }),
      },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(vistos[1]![3]).toEqual(VUELTA);
    expect(vistos[1]![4]).toEqual(SKILLS);
    expect(r.compactionMark?.messages[2]).toEqual(SKILLS);
    expect(r.compactionMark?.skills).toEqual(["office-xlsx"]);
    // Lo que sigue al resumen, sin el resumen ni lo que vuelve: ahí mira si una skill aún se ve.
    expect(conservados).toHaveLength(1);
    expect(conservados[0]!.length).toBeGreaterThan(0);
    expect(conservados[0]!.some((m) => m.content.includes("<compacted-summary>") || m.content === VUELTA.content)).toBe(false);
  });

  // A11: como Claude Code, que anota el `compact_boundary` en cuanto resume, la
  // marca sale del bucle EN ESE MOMENTO (antes de la llamada siguiente), no sólo
  // en el resultado: un turno que revienta después no la pierde.
  it("🔴 A11: la marca se entrega con saveMark nada más resumir, antes de la llamada siguiente", async () => {
    const vistos: Message[][] = [];
    const entregas: { llamadasAntes: number; trigger: string }[] = [];
    const guion = scripted(
      [{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    const r = await runAgentLoop({
      messages: historial(10), tools: leer,
      compaction: { ...compaction, saveMark: async (m) => void entregas.push({ llamadasAntes: vistos.length, trigger: m.trigger }) },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(entregas).toEqual([{ llamadasAntes: 1, trigger: "pressure" }]);
    expect(r.compactionMark?.trigger).toBe("pressure");
  });

  // A11 · C16: `/compact` resume la charla con el mismo resumidor y no trabaja:
  // UNA llamada (la del resumen), sin el «/compact» como petición, y las
  // instrucciones al final con el formato de Claude Code.
  it("🔴 C16: con manualCompaction, una sola llamada —el resumen con sus instrucciones— y la marca «manual»", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const guion = scripted([{ type: "text_delta", text: "## Primary Request and Intent\n- haz esto" }, uso(1), done]);
    const conComando = [...historial(10).slice(0, -1), { role: "user" as const, content: "/compact céntrate en los precios" }];
    const r = await runAgentLoop({
      messages: conComando, tools: leer,
      manualCompaction: { instructions: "céntrate en los precios" },
      compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos).toHaveLength(1);
    expect(esResumen(vistos[0]!)).toBe(true);
    expect(vistos[0]!.at(-1)!.content.endsWith("\n\nAdditional Instructions:\ncéntrate en los precios")).toBe(true);
    // (con las comillas: `</compacted-summary>` también contiene «/compact»)
    expect(JSON.stringify(vistos[0])).not.toContain('"/compact');
    expect(r.compactionMark?.trigger).toBe("manual");
    expect(JSON.stringify(r.compactionMark?.messages)).not.toContain('"/compact');
    expect(r.terminalError).toBe(false);
    expect(r.finalText).toBe("");
    expect(events.find((e) => e.type === "compaction")).toMatchObject({ summarized: true, preTokens: r.compactionMark!.preTokens });
  });

  it("🔴 C16: sin instrucciones, la petición del resumen es la de siempre", async () => {
    const vistos: Message[][] = [];
    await runAgentLoop({
      messages: [...historial(10).slice(0, -1), { role: "user", content: "/compact" }], tools: leer,
      manualCompaction: { instructions: null },
      compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return scripted([{ type: "text_delta", text: "## Primary Request and Intent\n- x" }, uso(1), done])(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(vistos[0]!.at(-1)!.content).not.toContain("Additional Instructions");
    expect(esResumen(vistos[0]!)).toBe(true);
  });

  it("🔴 C16: una charla que no da para resumir termina con compact_failed, sin llamada de trabajo", async () => {
    const vistos: Message[][] = [];
    const r = await runAgentLoop({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "manual" }, { role: "user", content: "/compact" }], tools: leer,
      manualCompaction: { instructions: null },
      compaction: { policy: { thresholdTokens: 1_000_000, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return scripted([{ type: "text_delta", text: "no" }, uso(1), done])(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(vistos).toHaveLength(0);
    expect(r.errorCode).toBe("compact_failed");
    expect(r.compactionMark).toBeUndefined();
  });

  it("lo que el modelo aún no vio no se poda, aunque detrás llegue una corrección del dueño", async () => {
    const vistos: Message[][] = [];
    const largo = "r".repeat(20_000);
    let direcciones = 0;
    const guion = scripted(
      [{ type: "function_call", name: "Read", args: { file_path: "/index.html" } }, uso(1), done],
      // El resumen de la vuelta 2 se descarta (llama una herramienta): así la
      // llamada siguiente lleva la conversación tal cual, podada o no.
      [{ type: "function_call", name: "Read", args: {} }, uso(1), done],
      [{ type: "text_delta", text: "Hecho." }, uso(1), done],
    );
    await runAgentLoop({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "manual" }, { role: "user", content: "lee la página" }],
      tools: leer,
      compaction: { policy: { thresholdTokens: 1_000, retainTokens: 10 }, firstIndex: 2 },
      leerDireccion: () => (direcciones++ === 1 ? "mejor en azul" : null),
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: true, tool_result: largo } }),
      emit: () => {},
    });
    // La llamada de la vuelta 2 (no el resumen): la que lleva la corrección al final.
    const vuelta2 = vistos.find((m) => !esResumen(m) && m.at(-1)!.content.includes("mejor en azul"));
    expect(vuelta2).toBeDefined();
    expect(JSON.stringify(vuelta2)).toContain(largo);
  });
});

// A2 OF LEN 3.1: DeepSeek's repeat-tool-reminder (3, 5, 8; never blocks), plus
// the alternating pair seen in the 23/10 video turn (render → inspect, again).
describe("the repeated-call reminder", () => {
  const call = (name: string, args: Record<string, unknown>): StreamEvent[] => [{ type: "function_call", name, args }, done];
  const toolMessages = (r: AgentLoopResult) => (r.transcripcion ?? []).filter((m) => m.functionResponses?.length);

  it("the third identical call in a row gets DeepSeek's gentle reminder after its result; the call still runs", async () => {
    let runs = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(call("Read", { file_path: "/a", limit: 5 }), call("Read", { limit: 5, file_path: "/a" }), call("Read", { file_path: "/a", limit: 5 }), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => { runs++; return { response: { ok: true, tool_result: "a" } }; },
      emit: () => {},
    });
    expect(runs).toBe(3);
    const contents = toolMessages(r).map((m) => m.content);
    expect(contents[0]).not.toContain("repeating");
    expect(contents[1]).not.toContain("repeating");
    expect(contents[2]).toContain("You are repeating the exact same tool call with identical arguments.");
  });

  it("three render → inspect cycles with identical arguments get the pair reminder", async () => {
    const R = call("render_deliverable", { deliverable_id: "v", revision: 10, formats: ["mp4"] });
    const I = call("inspect_deliverable", { deliverable_id: "v", wait_ms: 480000 });
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(R, I, R, I, R, I, [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    const contents = toolMessages(r).map((m) => m.content);
    expect(contents.slice(0, 5).some((c) => c.includes("alternating"))).toBe(false);
    expect(contents[5]).toContain("You are alternating the same two tool calls with identical arguments.");
  });

  it("polling that is told to wait (pending: true) is not a loop, and a message from the user clears the count", async () => {
    let n = 0;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(...Array.from({ length: 4 }, () => call("inspect_deliverable", { deliverable_id: "v", wait_ms: 1000 })), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: n++ < 3 ? { ok: true, pending: true } : { ok: true } }),
      emit: () => {},
    });
    expect(toolMessages(r).some((m) => m.content.includes("repeating"))).toBe(false);

    let direcciones = 0;
    const s = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(call("Read", { file_path: "/a" }), call("Read", { file_path: "/a" }), call("Read", { file_path: "/a" }), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: { ok: true, tool_result: "a" } }),
      leerDireccion: () => (direcciones++ === 2 ? "sigue" : null),
      emit: () => {},
    });
    expect(toolMessages(s).some((m) => m.content.includes("repeating"))).toBe(false);
  });
});

// A3 · the «you are re-reading» reminder must not fire on what the loop itself made unknown or impossible.
describe("the re-reading reminder: when it does not apply", () => {
  const REREAD = "You are re-reading files you already read with no edits in between";
  const inputUse = (n: number): StreamEvent => ({ type: "usage", inputTokens: n, outputTokens: 1, cachedTokens: 0, thinkingTokens: 0 });
  const readCall = (file: string): StreamEvent => ({ type: "function_call", name: "Read", args: { file_path: file } });
  const FILES = ["/a.ts", "/b.ts", "/c.ts", "/d.ts"];
  const reminders = (r: AgentLoopResult) => (r.transcripcion ?? []).filter((m) => m.content.includes(REREAD)).length;
  const base = {
    tools: [{ name: "Read" }],
    runTool: async () => ({ response: { ok: true, tool_result: "x" } }),
    emit: () => {},
  };
  /** Four files read at once, then two of them again: one more re-read is the third. */
  const circling: StreamEvent[][] = [
    [...FILES.map(readCall), inputUse(1), done],
    [readCall("/a.ts"), inputUse(1), done],
    [readCall("/b.ts"), inputUse(1), done],
  ];

  it("control arm: the third re-read gets the reminder", async () => {
    const r = await runAgentLoop({
      ...base, messages: [{ role: "system", content: "s" }, { role: "user", content: "manual" }, { role: "user", content: "mira" }],
      openStream: scripted(...circling, [readCall("/c.ts"), inputUse(1), done], [{ type: "text_delta", text: "ok" }, done]),
    });
    expect(reminders(r)).toBe(1);
  });

  it("🔴 a compaction in the middle of the turn forgets what was read: the next re-read is a first read", async () => {
    const vistos: Message[][] = [];
    const guion = scripted(
      ...circling.slice(0, 2),
      // The step before the compaction reports a context far above the threshold.
      [readCall("/b.ts"), inputUse(5_000), done],
      [{ type: "text_delta", text: "## Primary Request and Intent\n- lee" }, inputUse(1), done],
      [readCall("/c.ts"), inputUse(1), done],
      [{ type: "text_delta", text: "ok" }, done],
    );
    const r = await runAgentLoop({
      ...base, messages: [{ role: "system", content: "s" }, { role: "user", content: "manual" }, { role: "user", content: "mira" }],
      compaction: { policy: { thresholdTokens: 400, retainTokens: 20 }, firstIndex: 2 },
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
    });
    // It did compact between the reads, so the test is about what it claims to be.
    expect(vistos.some((m) => m.at(-1)?.content.includes("You are performing a CONTEXT CHECKPOINT COMPACTION"))).toBe(true);
    expect(reminders(r)).toBe(0);
  });

  it("🔴 a read-only session is never told to move on to editing", async () => {
    const run = (readOnly: boolean) =>
      runAgentLoop({
        ...base, messages: [{ role: "user", content: "mira" }],
        ...(readOnly ? { readOnly: true as const } : {}),
        openStream: scripted(...circling, [readCall("/c.ts"), inputUse(1), done], [{ type: "text_delta", text: "ok" }, done]),
      });
    expect(reminders(await run(false))).toBe(1);
    expect(reminders(await run(true))).toBe(0);
  });
});

describe("sobreQue: el resumen de la tarjeta de cada llamada", () => {
  it("pieza 5: la tarjeta de buscar en charlas pasadas enseña lo que se busca", () => {
    expect(sobreQue({ query: "horario de la tienda" })).toBe("horario de la tienda");
    expect(sobreQue({ query: "x".repeat(100) })).toHaveLength(60);
  });
});

describe("la retención de resultados grandes (spill-policy de DeepSeek)", () => {
  async function correr(tool: string, conSpill: boolean, texto = "Z".repeat(5000)) {
    const ficheros: Record<string, string> = {};
    let vista: Record<string, unknown> | undefined;
    const guion = scripted(
      [{ type: "function_call", name: tool, args: { query: "x" } }, usage(1), done],
      [{ type: "text_delta", text: "listo" }, usage(1), done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "busca" }],
      tools: [],
      ...(conSpill ? { spill: { maxInlineTokens: 200, save: async (p: string, t: string) => ((ficheros[p] = t), true) } } : {}),
      openStream: (m) => {
        const ultima = m[m.length - 1];
        if (ultima?.functionResponses) vista = ultima.functionResponses[0]!.response;
        return guion(m);
      },
      runTool: async () => ({ response: { ok: true, tool_result: texto } }),
      emit: () => undefined,
    });
    return { ficheros, vista: vista! };
  }

  it("🔴 un resultado de más de maxInlineTokens llega recortado con su aviso, y el entero queda en /tmp/spill", async () => {
    const { ficheros, vista } = await correr("session_event_read", true);
    const ruta = Object.keys(ficheros)[0]!;
    expect(ruta).toMatch(/^\/tmp\/spill\/\d+-0-session_event_read\.txt$/);
    expect(ficheros[ruta]).toBe("Z".repeat(5000));
    expect(String(vista.tool_result)).toContain(`Full formatted result stored at: ${ruta}`);
    expect(String(vista.tool_result).length).toBeLessThan(5000);
    expect(vista.ok).toBe(true);
  });

  // Invariant 5 (found by the review of the assistant's phase 4E, 10/11): a spilled result is a FILE in the terminal —
  // the E2B box — and what visitors wrote never enters the box. It stays whole inline, as with no terminal.
  it("🔴 what visitors wrote never goes to /tmp/spill: list_messages and list_form_submissions stay whole inline", async () => {
    for (const tool of ["list_messages", "list_form_submissions"]) {
      const { ficheros, vista } = await correr(tool, true);
      expect(Object.keys(ficheros), tool).toEqual([]);
      expect(String(vista.tool_result), tool).toHaveLength(5000);
    }
  });

  it("🔴 nor any result that carries the visitors' notice (Grep or bash over the inbox)", async () => {
    const texto = "Z".repeat(5000) + AVISO_DE_VISITANTES_EN_LA_TERMINAL;
    const { ficheros, vista } = await correr("Grep", true, texto);
    expect(Object.keys(ficheros)).toEqual([]);
    expect(String(vista.tool_result)).toBe(texto);
  });

  it("Read no se recorta (como el `read` de DeepSeek), ni nada sin dónde guardar", async () => {
    expect(String((await correr("Read", true)).vista.tool_result)).toHaveLength(5000);
    expect(String((await correr("session_event_read", false)).vista.tool_result)).toHaveLength(5000);
  });
});

// ⚰️ PIEZA 7 · «el modo plan no recibe la insistencia»: sin insistencia no hay
// nada que apagar en modo plan (retirada el 2026-10-17, y `planModeActive` con ella).

// ─── PIEZA 8 · EL ENCARGO ───────────────────────────────────────────────────
// El `deferContext` de DeepSeek: lo que una herramienta deja para el paso
// siguiente (el cierre de un encargo) viaja en el mensaje de las respuestas.
describe("el encargo en el bucle", () => {
  it("el aviso de una herramienta llega al modelo con las respuestas de la tanda", async () => {
    const vistos: Message[][] = [];
    const stream = scripted(
      [{ type: "function_call", name: "update_goal", args: { goal_id: "goal-1", revision: 1, action: "complete" } }, done],
      [{ type: "text_delta", text: "Hecho." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "<goal_round>…</goal_round>" }], tools: [],
      openStream: (m) => { vistos.push([...m]); return stream(m); },
      runTool: async () => ({ response: { ok: true }, notice: "<goal_complete>\nescribe el cierre\n</goal_complete>" }),
      emit: () => {},
    });
    const conRespuestas = vistos[1]!.at(-1)!;
    expect(conRespuestas.functionResponses?.[0]?.name).toBe("update_goal");
    expect(conRespuestas.content).toContain("<goal_complete>\nescribe el cierre\n</goal_complete>");
  });

  // LOS OJOS COMO CLAUDE CODE (14/10): la captura de `view_page`/`use_page` le
  // llega al modelo como IMAGEN en el mensaje de las respuestas, con su rótulo.
  it("🔴 las capturas de una herramienta llegan al modelo como imágenes, rotuladas, en el mensaje de las respuestas", async () => {
    const vistos: Message[][] = [];
    const captura = { mimeType: "image/jpeg", dataBase64: "JPEG" };
    const stream = scripted(
      [{ type: "function_call", name: "view_page", args: { mode: "screenshot" } }, done],
      [{ type: "text_delta", text: "La vi." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "mírala" }], tools: [],
      openStream: (m) => { vistos.push([...m]); return stream(m); },
      runTool: async () => ({ response: { ok: true, screenshot: "attached below as image 1." }, images: [captura] }),
      emit: () => {},
    });
    const conRespuestas = vistos[1]!.at(-1)!;
    expect(conRespuestas.functionResponses?.[0]?.name).toBe("view_page");
    expect(conRespuestas.images).toEqual([captura]);
    expect(conRespuestas.content).toContain("Screenshots below, in order: image 1 from view_page.");
  });

  it("BRAZO DE CONTROL: sin capturas, el mensaje de las respuestas no lleva imágenes ni rótulo", async () => {
    const vistos: Message[][] = [];
    const stream = scripted([{ type: "function_call", name: "view_page", args: { mode: "measure" } }, done], [{ type: "text_delta", text: "Ok." }, done]);
    await runAgentLoop({
      messages: [{ role: "user", content: "mídela" }], tools: [],
      openStream: (m) => { vistos.push([...m]); return stream(m); },
      runTool: async () => ({ response: { ok: true, answer: "medido" } }),
      emit: () => {},
    });
    const conRespuestas = vistos[1]!.at(-1)!;
    expect(conRespuestas.images).toBeUndefined();
    expect(conRespuestas.content).not.toContain("Screenshots below");
  });

  // LO QUE VIO LEN, EN EL CHAT (como Claude Code: la imagen es el resultado del
  // paso y la pinta la pantalla). Las mismas capturas, guardadas, en su tarjeta.
  it("🔴 las capturas de una herramienta llegan a su tarjeta como las URLs que guardó storeScreenshots", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const captura = { mimeType: "image/jpeg", dataBase64: "JPEG" };
    const guardadas: (readonly unknown[])[] = [];
    const stream = scripted(
      [{ type: "function_call", name: "view_page", args: { mode: "screenshot" } }, done],
      [{ type: "text_delta", text: "La vi." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "mírala" }], tools: [],
      openStream: (m) => { vistos.push([...m]); return stream(m); },
      runTool: async () => ({ response: { ok: true, screenshot: "attached below as image 1." }, images: [captura] }),
      storeScreenshots: async (images) => {
        guardadas.push(images);
        return ["https://cdn.test/uploads/p/screenshot-1.jpg"];
      },
      emit: (e) => events.push(e),
    });
    expect(guardadas).toEqual([[captura]]);
    const tarjeta = events.find((e) => e.type === "action" && e.status === "done");
    expect(tarjeta).toMatchObject({ tool: "view_page", screenshots: ["https://cdn.test/uploads/p/screenshot-1.jpg"] });
    // Y el modelo sigue viendo los mismos bytes.
    expect(vistos[1]!.at(-1)!.images).toEqual([captura]);
  });

  it("si guardar las capturas falla, la tarjeta sale sin ellas y el turno sigue", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "mírala" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "view_page", args: { mode: "screenshot" } }, done], [{ type: "text_delta", text: "La vi." }, done]),
      runTool: async () => ({ response: { ok: true }, images: [{ mimeType: "image/jpeg", dataBase64: "JPEG" }] }),
      storeScreenshots: async () => {
        throw new Error("R2 caído");
      },
      emit: (e) => events.push(e),
    });
    expect(r.terminalError).toBe(false);
    const tarjeta = events.find((e) => e.type === "action" && e.status === "done");
    expect(tarjeta).toMatchObject({ tool: "view_page", status: "done" });
    expect(tarjeta).not.toHaveProperty("screenshots");
  });

  it("BRAZO DE CONTROL: un paso sin capturas no llama a storeScreenshots ni lleva el campo", async () => {
    const events: AgentStreamEvent[] = [];
    let llamadas = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "mídela" }], tools: [],
      openStream: scripted([{ type: "function_call", name: "view_page", args: { mode: "measure" } }, done], [{ type: "text_delta", text: "Ok." }, done]),
      runTool: async () => ({ response: { ok: true, answer: "medido" } }),
      storeScreenshots: async () => {
        llamadas += 1;
        return [];
      },
      emit: (e) => events.push(e),
    });
    expect(llamadas).toBe(0);
    expect(events.find((e) => e.type === "action" && e.status === "done")).not.toHaveProperty("screenshots");
  });

  // THE RECORDING (spec local 2026-12-16-grabacion-de-la-visita), like Claude in Chrome's gif_creator: for the owner.
  it("🔴 use_page's recording reaches its card as a stored URL and never what the model sees", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const gif = { mimeType: "image/gif", dataBase64: "GIF89a" };
    const guardadas: (readonly unknown[])[] = [];
    const stream = scripted(
      [{ type: "function_call", name: "use_page", args: { steps: [{ click: "Buy" }], record: true } }, done],
      [{ type: "text_delta", text: "Done." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "show me" }], tools: [],
      openStream: (m) => { vistos.push([...m]); return stream(m); },
      runTool: async () => ({ response: { ok: true, visit: "1. click «Buy»" }, recording: gif }),
      storeScreenshots: async (images) => {
        guardadas.push(images);
        return ["https://cdn.test/uploads/p/screenshot-1.gif"];
      },
      emit: (e) => events.push(e),
    });
    expect(guardadas).toEqual([[gif]]);
    const tarjeta = events.find((e) => e.type === "action" && e.status === "done");
    expect(tarjeta).toMatchObject({ tool: "use_page", recording: "https://cdn.test/uploads/p/screenshot-1.gif" });
    expect(tarjeta).not.toHaveProperty("screenshots");
    expect(vistos[1]!.at(-1)!.images).toBeUndefined();
    expect(JSON.stringify(vistos[1])).not.toContain("GIF89a");
  });

  it("get_goal, create_goal y update_goal no gastan presupuesto de acciones", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [], maxToolCalls: 1,
      openStream: scripted([
        { type: "function_call", name: "editar_pagina", args: {} },
        { type: "function_call", name: "get_goal", args: {} },
        { type: "function_call", name: "create_goal", args: { objective: "la tienda" } },
        { type: "function_call", name: "update_goal", args: { goal_id: "g", revision: 1, action: "complete" } },
        done,
      ], [{ type: "text_delta", text: "Listo." }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.terminalError).toBe(false);
  });
});

describe("runAgentLoop — la página a medias (plans/crear-es-len)", () => {
  it("un Write de /index.html emite page_preview mientras llegan los trozos, y después el html de siempre", async () => {
    const contenido = "<!doctype html><title>T</title>" + "<p>x</p>".repeat(400); // > 1.500 caracteres
    const args = JSON.stringify({ file_path: "/index.html", content: contenido });
    const mitad = Math.floor(args.length / 2);
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "hazme la página" }], tools: [],
      openStream: scripted(
        [
          { type: "function_call_delta", index: 0, name: "Write", argsDelta: args.slice(0, mitad) },
          { type: "function_call_delta", index: 0, name: "Write", argsDelta: args.slice(mitad) },
          { type: "function_call", name: "Write", args: JSON.parse(args) as Record<string, unknown> },
          done,
        ],
        [{ type: "text_delta", text: "Lista." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, updatedHtml: contenido }),
      emit: (e) => events.push(e),
    });
    const tipos = events.map((e) => e.type);
    expect(tipos).toContain("page_preview");
    expect(tipos.indexOf("page_preview")).toBeLessThan(tipos.indexOf("html"));
    expect(events.find((e) => e.type === "page_preview")).toMatchObject({ page: null });
  });

  it("un Write de /js/app.js no emite ninguna vista previa", async () => {
    const args = JSON.stringify({ file_path: "/js/app.js", content: "x".repeat(4000) });
    const events: AgentStreamEvent[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call_delta", index: 0, name: "Write", argsDelta: args }, { type: "function_call", name: "Write", args: JSON.parse(args) as Record<string, unknown> }, done],
        [{ type: "text_delta", text: "ok" }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: (e) => events.push(e),
    });
    expect(events.some((e) => e.type === "page_preview")).toBe(false);
  });
});

describe("runAgentLoop — sin medición obligatoria al cerrar (plans/crear-es-len)", () => {
  it("un turno que mutó cierra sin la tarjeta verificar_diseno: mirar lo decide Len, como en Claude Code y DeepSeek", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "cambia el hero" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "Write", args: { file_path: "/index.html", content: "<h1>v2</h1>" } }, done],
        [{ type: "text_delta", text: "Listo." }, done],
      ),
      runTool: async () => ({ response: { ok: true }, updatedHtml: "<h1>v2</h1>" }),
      emit: (e) => events.push(e),
    });
    expect(r.finalText).toContain("Listo");
    expect(events.some((e) => e.type === "action" && (e as { tool?: string }).tool === "verificar_diseno")).toBe(false);
  });
});

// A6 of Len 3.1, DeepSeek's `failed-step-tool-results` (MIT): when a step fails with calls unanswered,
// each one gets a result before the step closes — the answered ones intact, a started one an unknown
// outcome, one that never started its own — and the turn keeps its failure. Until now the loop threw,
// the row was saved with no transcript, and the next turn did not know what the tools had done.
describe("a step that fails with calls unanswered", () => {
  it("answers every call in order, does not run the rest, and ends the turn as an error with its transcript", async () => {
    const ran: string[] = [];
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted([
        { type: "function_call", name: "Write", args: { file_path: "/a.html", content: "a" } },
        { type: "function_call", name: "Edit", args: { file_path: "/b.html", old_string: "b", new_string: "c" } },
        { type: "function_call", name: "Write", args: { file_path: "/c.html", content: "c" } },
        done,
      ]),
      runTool: async (name, args) => {
        ran.push(String(args.file_path));
        if (name === "Edit") throw new Error("the diary could not be written");
        return { response: { ok: true } };
      },
      emit: (e) => events.push(e),
    });
    expect(ran).toEqual(["/a.html", "/b.html"]);
    expect(r).toMatchObject({ terminalError: true, errorCode: "upstream" });
    const last = (r.transcripcion ?? []).filter((m) => m.functionResponses?.length).at(-1)!;
    expect(last.functionResponses!.map((f) => f.response)).toEqual([
      { ok: true },
      { ok: false, error: TOOL_OUTCOME_UNKNOWN },
      { ok: false, error: TOOL_NOT_STARTED },
    ]);
    const asked = (r.transcripcion ?? []).filter((m) => m.role === "assistant" && m.functionCalls?.length).at(-1)!;
    expect(asked.functionCalls!.map((c) => c.args.file_path)).toEqual(["/a.html", "/b.html", "/c.html"]);
    expect(events.filter((e) => e.type === "error")).toEqual([expect.objectContaining({ code: "upstream" })]);
  });
});

// Like Claude Code (its transcript is written entry by entry) and DeepSeek («Model-visible ⟺ durably
// referenced»): the route saves the turn while it runs, so a process that dies mid-turn — a deploy —
// leaves what the model saw. `liveTranscript` hands the route a reader of the turn so far, balanced the
// way A6 balances a failed step: the batch that is running, each call still without its result given
// DeepSeek's TOOL_OUTCOME_UNKNOWN. Never TOOL_NOT_STARTED: a save every few seconds cannot prove that a
// call had not started.
describe("the live transcript", () => {
  const twoWrites: StreamEvent[] = [
    { type: "function_call", name: "Write", args: { file_path: "/a.html", content: "a" } },
    { type: "function_call", name: "Write", args: { file_path: "/b.html", content: "b" } },
    done,
  ];

  it("🔴 mid-batch: the calls, the results so far and an unknown outcome for the rest; afterwards, each call once", async () => {
    let read: (() => Message[]) | null = null;
    const seen: Message[][] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(twoWrites, [{ type: "text_delta", text: "Listo." }, done]),
      runTool: async (_name, args) => {
        seen.push(read!());
        return { response: { ok: true, tool_result: String(args.file_path) } };
      },
      emit: () => {},
      liveTranscript: (reader) => {
        read = reader;
      },
    });
    expect(seen[0]!.at(-2)!.functionCalls!.map((c) => c.args.file_path)).toEqual(["/a.html", "/b.html"]);
    expect(seen[0]!.at(-1)!.functionResponses!.map((f) => f.response)).toEqual([
      { ok: false, error: TOOL_OUTCOME_UNKNOWN },
      { ok: false, error: TOOL_OUTCOME_UNKNOWN },
    ]);
    expect(seen[1]!.at(-1)!.functionResponses!.map((f) => f.response)).toEqual([
      { ok: true, tool_result: "/a.html" },
      { ok: false, error: TOOL_OUTCOME_UNKNOWN },
    ]);
    // After the turn: what the loop returns, minus the closing text that never became a message.
    const after = read!();
    expect(after.filter((m) => m.functionCalls?.length)).toHaveLength(1);
    expect(r.transcripcion).toEqual([...after, { role: "assistant", content: "Listo." }]);
  });

  it("a cap reached mid-batch: while the turn closes, the calls that ran are there once", async () => {
    let read: (() => Message[]) | null = null;
    let atClose: Message[] | null = null;
    const closing = scripted([{ type: "text_delta", text: "Hice una." }, done]);
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      maxToolCalls: 1,
      openStream: scripted(twoWrites),
      closeOut: (m) => {
        atClose = read!();
        return closing(m);
      },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      liveTranscript: (reader) => {
        read = reader;
      },
    });
    const asked = atClose!.filter((m) => m.functionCalls?.length);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.functionCalls!.map((c) => c.args.file_path)).toEqual(["/a.html"]);
  });

  it("CONTROL ARM: without the argument the turn is the same as always", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(twoWrites, [{ type: "text_delta", text: "Listo." }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.transcripcion!.filter((m) => m.functionResponses?.length)).toHaveLength(1);
  });
});

// A3 of Len 3.1, as Claude Code does: after every round of tools the
// model reads how long the turn has been running, in a <system-reminder> at the end of the step — never
// in the system prompt, so the cached prefix stays. The clock starts with the user's message and starts
// over with a correction. Anthropic measured it: runs finish sooner and cost less.
describe("the elapsed-time reminder", () => {
  const call = (name: string): StreamEvent[] => [{ type: "function_call", name, args: { file_path: "/a" } }, done];
  const toolMessages = (r: AgentLoopResult) => (r.transcripcion ?? []).filter((m) => m.functionResponses?.length);

  it("each step after tools says how long the turn has run, in Claude Code's words; the user's message does not", async () => {
    let clock = 1_000_000;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(call("Read"), call("Read"), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => { clock += 62_500; return { response: { ok: true } }; },
      now: () => clock,
      emit: () => {},
    });
    const contents = toolMessages(r).map((m) => m.content);
    expect(contents[0]).toContain("<system-reminder>\nElapsed time so far: 1m 02s\n</system-reminder>");
    expect(contents[1]).toContain("Elapsed time so far: 2m 05s");
    expect(contents[1]!.endsWith("</system-reminder>")).toBe(true);
    expect(r.transcripcion?.some((m) => m.role === "user" && !m.functionResponses?.length && m.content.includes("Elapsed"))).toBe(false);
  });

  it("a correction from the user starts the clock over", async () => {
    let clock = 0;
    let said = false;
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(call("Read"), call("Read"), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => { clock += 600_000; return { response: { ok: true } }; },
      leerDireccion: () => (clock >= 600_000 && !said ? ((said = true), "mejor en azul") : null),
      now: () => clock,
      emit: () => {},
    });
    const contents = toolMessages(r).map((m) => m.content);
    expect(contents[0]).toContain("Elapsed time so far: 10m 00s");
    expect(contents[1]).toContain("Elapsed time so far: 10m 00s");
  });
});

// As Claude Code does: after 5 model steps in a row with nothing the person
// can see — no text, no question to them — the step ends with its text in a <system-reminder>; at most 3
// times per silent stretch. Len speaking, or a message from the person, starts the count over.
describe("the silent-turn reminder", () => {
  const SILENT = "The user hasn't heard from you in a while. As you continue, keep them updated when there's something to tell — a finding, a change of plan.";
  const step = (text = ""): StreamEvent[] => [...(text ? [{ type: "text_delta" as const, text }] : []), { type: "function_call", name: "Read", args: { file_path: `/${Math.random()}` } }, done];
  const contents = (r: AgentLoopResult) => (r.transcripcion ?? []).filter((m) => m.functionResponses?.length).map((m) => m.content);

  it("the 5th silent step gets Claude Code's reminder; earlier ones do not", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(step(), step(), step(), step(), step(), step(), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    const c = contents(r);
    expect(c.slice(0, 4).some((x) => x.includes(SILENT))).toBe(false);
    expect(c[4]).toContain(`<system-reminder>\n${SILENT}\n</system-reminder>`);
    expect(c[5]).not.toContain(SILENT);
  });

  it("a turn nobody follows (an event task's judge) never gets it", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(step(), step(), step(), step(), step(), step(), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      unattended: true,
    });
    expect(contents(r).some((x) => x.includes(SILENT))).toBe(false);
  });

  it("a step where Len says something starts the count over", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(step(), step(), step(), step("Voy por la mitad."), step(), step(), step(), step(), [{ type: "text_delta", text: "ok" }, done]),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(contents(r).some((x) => x.includes(SILENT))).toBe(false);
  });
});

// Len's subagents (spec local 2026-11-01-subagentes-de-len, §4.6): a child's notice is a user message, as
// DeepSeek's settlement notice. It enters before the next model call; one that arrives while Len writes his
// closing message keeps the turn going; a turn with nobody watching waits for its children.
describe("the subagents' notices in the loop", () => {
  const NOTICE = "Background subagent r1 finished and will do no further work unless you send it more.\n\nIts closing message:\nFound it.";

  it("the launch's card carries the run it started", async () => {
    const actions: Record<string, unknown>[] = [];
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: scripted(
        [{ type: "function_call", name: "subagent", args: { description: "Find", prompt: "Where?" } }, done],
        [{ type: "text_delta", text: "Lanzado." }, done],
      ),
      runTool: async () => ({ response: { ok: true, tool_result: "started subagent r1" }, subagent: { id: "r1", preset: "general-purpose" } }),
      emit: (ev) => {
        if (ev.type === "action" && ev.status !== "running") actions.push(ev);
      },
    });
    expect(actions[0]).toMatchObject({ tool: "subagent", subagent: { id: "r1", preset: "general-purpose" } });
  });

  it("a notice enters before the next call, as its own user message after the tool results", async () => {
    const seen: Message[][] = [];
    const pending = [[], [NOTICE]];
    const guion = scripted(
      [{ type: "function_call", name: "Read", args: { file_path: "/a" } }, done],
      [{ type: "text_delta", text: "Listo." }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { seen.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: true, tool_result: "1\ta" } }),
      emit: () => {},
      takeAgentNotices: () => pending.shift() ?? [],
    });
    expect(seen[1]!.at(-1)).toEqual({ role: "user", content: NOTICE });
    expect(seen[1]!.at(-2)!.functionResponses?.[0]?.name).toBe("Read");
  });

  it("a notice that arrives while Len writes his closing message keeps the turn going", async () => {
    const seen: Message[][] = [];
    let closing = false;
    let taken = false;
    const guion = scripted(
      [{ type: "text_delta", text: "Lancé al subagente." }, done],
      [{ type: "text_delta", text: "Ya volvió: está en /a." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { seen.push(structuredClone(m)); closing = true; return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      takeAgentNotices: () => {
        if (!closing || taken) return [];
        taken = true;
        return [NOTICE];
      },
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.at(-2)).toMatchObject({ role: "assistant", content: "Lancé al subagente." });
    expect(seen[1]!.at(-1)).toEqual({ role: "user", content: NOTICE });
    expect(r.finalText).toBe("Ya volvió: está en /a.");
  });

  it("a turn with nobody watching waits for its children, then closes when none is left", async () => {
    const seen: Message[][] = [];
    const notices: string[][] = [];
    const waits = [true, false];
    const guion = scripted(
      [{ type: "text_delta", text: "Esperando." }, done],
      [{ type: "text_delta", text: "Hecho con lo del subagente." }, done],
    );
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "x" }], tools: [],
      openStream: (m) => { seen.push(structuredClone(m)); return guion(m); },
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
      takeAgentNotices: () => notices.shift() ?? [],
      awaitAgentNotices: async () => {
        const w = waits.shift() ?? false;
        if (w) notices.push([NOTICE]);
        return w;
      },
    });
    expect(seen).toHaveLength(2);
    expect(seen[1]!.at(-1)).toEqual({ role: "user", content: NOTICE });
    expect(r.finalText).toBe("Hecho con lo del subagente.");
  });
});

describe("Plan Ruta 98 % (P4b): auto-unlock effort after stall", () => {
  it("passes { effortUnlock: 'high' } for 1 step after repeat-reminder fires, then returns to normal", async () => {
    const optsSeen: Array<{ readonly effortUnlock?: "high" } | undefined> = [];
    const sameCall: StreamEvent[] = [{ type: "function_call", name: "Read", args: { file_path: "/a.html" } }, done];
    const guion = scripted(sameCall, sameCall, sameCall, [{ type: "function_call", name: "Read", args: { file_path: "/b.html" } }, done], [{ type: "text_delta", text: "Listo." }, done]);
    await runAgentLoop({
      messages: [{ role: "user", content: "x" }],
      tools: [],
      openStream: (m, opts) => {
        optsSeen.push(opts);
        return guion(m);
      },
      runTool: async () => ({ response: { ok: true, tool_result: "ok" } }),
      emit: () => {},
    });
    // Steps 1..3: normal; Step 4 (after 3rd identical Read triggered repeat-reminder): unlocked; Step 5: back to normal.
    expect(optsSeen).toEqual([undefined, undefined, undefined, { effortUnlock: "high" }, undefined]);
  });

  // The write's diagnostics reach the model once: what it was already told is not news, so an error it
  // already heard (`entregados`) is not a new failure of the step. C3 of the Ruta 98 review.
  const edit = (n: number): StreamEvent[] => [{ type: "function_call", name: "Edit", args: { file_path: "/a.ts", old_string: `v${n}`, new_string: `v${n + 1}` } }, done];
  const errorDiag = (mensaje: string) => ({ ruta: "/a.ts", linea: 1, columna: 1, gravedad: "Error" as const, mensaje, codigo: "compila" });
  const runWith = async (steps: number, outcome: (step: number) => { response: Record<string, unknown>; diagnosticos?: ReturnType<typeof errorDiag>[] }) => {
    const optsSeen: Array<{ readonly effortUnlock?: "high" } | undefined> = [];
    const guion = scripted(...Array.from({ length: steps }, (_, i) => edit(i)), [{ type: "text_delta", text: "Done." }, done]);
    let step = 0;
    await runAgentLoop({
      messages: [{ role: "user", content: "fix" }],
      tools: [],
      openStream: (m, opts) => {
        optsSeen.push(opts);
        return guion(m);
      },
      runTool: async () => outcome((step += 1)),
      emit: () => {},
    });
    return optsSeen;
  };
  const U = undefined;
  const H = { effortUnlock: "high" } as const;

  it("passes { effortUnlock: 'high' } for 1 step after 2 consecutive steps that left a NEW error", async () => {
    const optsSeen = await runWith(3, (n) => (n <= 2 ? { response: { ok: true }, diagnosticos: [errorDiag(`error ${n}`)] } : { response: { ok: true } }));
    expect(optsSeen).toEqual([U, U, H, U]);
  });

  it("🔴 the same error re-emitted on every write does NOT unlock once it was delivered", async () => {
    // Step 1 delivers it; steps 2..4 write it again, and the model already heard it: nothing new, no stall.
    const optsSeen = await runWith(4, () => ({ response: { ok: true }, diagnosticos: [errorDiag("syntax error")] }));
    expect(optsSeen).toEqual([U, U, U, U, U]);
  });

  it("a persistent error that is not delivered again does not hide a NEW one in the same step", async () => {
    // Step 1: A. Step 2: A again (known) + B (new). Step 3: C (new): two steps in a row that carried a new error.
    const optsSeen = await runWith(3, (n) => ({
      response: { ok: true },
      diagnosticos: n === 1 ? [errorDiag("A")] : n === 2 ? [errorDiag("A"), errorDiag("B")] : [errorDiag("C")],
    }));
    expect(optsSeen).toEqual([U, U, H, U]);
  });

  it("🔴 at most MAX_EFFORT_UNLOCKS_PER_TURN steps are unlocked in a turn: the 3rd stall does not unlock", async () => {
    expect(MAX_EFFORT_UNLOCKS_PER_TURN).toBe(2);
    // Every step leaves a different new error: a stall every second step. The 1st and the 2nd unlock; the 3rd does not.
    const optsSeen = await runWith(8, (n) => ({ response: { ok: true }, diagnosticos: [errorDiag(`error ${n}`)] }));
    expect(optsSeen.filter((o) => o !== undefined)).toHaveLength(MAX_EFFORT_UNLOCKS_PER_TURN);
    expect(optsSeen).toEqual([U, U, H, U, H, U, U, U, U]);
  });

  it("the cap is per turn: a new turn unlocks again", async () => {
    const outcome = (n: number) => ({ response: { ok: true }, diagnosticos: [errorDiag(`error ${n}`)] });
    expect((await runWith(3, outcome)).filter((o) => o !== undefined)).toHaveLength(1);
    expect((await runWith(3, outcome)).filter((o) => o !== undefined)).toHaveLength(1);
  });
});

// Final review fixes (spec local 2026-11-22-visuales-de-verdad):
// - Critical #1: a correction with a visual-states reminder emits ONLY the person's text to the UI (`direccion` event),
//   while the model receives `paraElModelo` (text + reminder).
// - Important #6: `read_widget_context` is read-only and does not consume a mutating turn.
describe("visuals final review: correction reminder and read_widget_context read-only", () => {
  it("🔴 structured correction emits clean user text to SSE while sending paraElModelo to the model", async () => {
    const emitted: AgentStreamEvent[] = [];
    const seenMsgs: Message[][] = [];
    let given = false;
    const baseOpen = scripted(
      [{ type: "function_call", name: "Read", args: { file_path: "/a" } }, done],
      [{ type: "text_delta", text: "ok" }, done],
    );
    await runAgentLoop({
      messages: [{ role: "user", content: "empieza" }],
      tools: [],
      openStream: (msgs) => {
        seenMsgs.push([...msgs]);
        return baseOpen(msgs);
      },
      runTool: async () => ({ response: { ok: true } }),
      leerDireccion: () => {
        if (seenMsgs.length >= 1 && !given) {
          given = true;
          return { texto: "ya", paraElModelo: "ya\n\n<system-reminder>\nwidget_aaaa1111\n</system-reminder>" };
        }
        return null;
      },
      emit: (e) => emitted.push(e),
    });
    const dirEvents = emitted.filter((e): e is Extract<AgentStreamEvent, { type: "direccion" }> => e.type === "direccion");
    expect(dirEvents).toEqual([{ type: "direccion", texto: "ya" }]);
    const secondCallUser = seenMsgs[1]!.map((m) => m.content).join("\n");
    expect(secondCallUser).toContain("<system-reminder>\nwidget_aaaa1111\n</system-reminder>");
  });

  it("🔴 read_widget_context is read-only and does not consume a mutating turn or tool budget", async () => {
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "ya" }],
      tools: [],
      maxTurns: 1,
      maxToolCalls: 1,
      openStream: scripted(
        [{ type: "function_call", name: "read_widget_context", args: { widget_id: "widget_a" } }, done],
        [{ type: "function_call", name: "read_widget_context", args: { widget_id: "widget_b" } }, done],
        [{ type: "text_delta", text: "Hecho." }, done],
      ),
      runTool: async () => ({ response: { ok: true } }),
      emit: () => {},
    });
    expect(r.topeAlcanzado).toBeNull();
    expect(r.finalText).toBe("Hecho.");
  });
});

describe("demasiadas imágenes en la petición (IMAGE_OFFLOAD_REQUIRED de DeepSeek)", () => {
  const captura = (n: number): Message[] => [
    { role: "assistant", content: "", functionCalls: [{ name: "view_page", args: {} }] },
    {
      role: "user",
      content: "",
      functionResponses: [{ name: "view_page", response: { ok: true } }],
      images: [{ mimeType: "image/webp", dataBase64: `px${n}` }],
      screenshots: [`/s/${n}.webp`],
    },
  ];
  const conCapturas = (n: number): Message[] => [{ role: "user", content: "haz la página" }, ...Array.from({ length: n }, (_, i) => captura(i + 1)).flat()];
  const imagenes = (m: readonly Message[]) => m.reduce((s, x) => s + (x.images?.length ?? 0), 0);
  const demasiadas = (sobran: number): StreamEvent => ({
    type: "done",
    stopReason: { kind: "error", error: `http_400: Too many images in request: ${30 + sobran} > 30`, httpStatus: 400, code: "image_offload_required", offloadImages: sobran },
  });

  it("quita las capturas más viejas y repite el paso, sin error y diciendo cuáles se fueron", async () => {
    const vistos: Message[][] = [];
    const events: AgentStreamEvent[] = [];
    const guion = scripted([demasiadas(2)], [{ type: "text_delta", text: "Hecho." }, usage(5), done]);
    const r = await runAgentLoop({
      messages: conCapturas(30), tools: [],
      openStream: (m) => { vistos.push(structuredClone(m)); return guion(m); },
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(vistos).toHaveLength(2);
    expect(imagenes(vistos[0]!)).toBe(30);
    expect(imagenes(vistos[1]!)).toBeLessThanOrEqual(28);
    expect(r.offloadedScreenshots?.slice(0, 2)).toEqual(["/s/1.webp", "/s/2.webp"]);
    expect(r.finalText).toBe("Hecho.");
    expect(r.terminalError).toBe(false);
    expect(events.some((e) => e.type === "error")).toBe(false);
  });

  it("no gasta los reintentos del proveedor: seis rechazos seguidos se recuperan mientras quede qué quitar", async () => {
    // Cada rechazo quita un cuanto entero (20): 130 capturas dan para seis.
    const r = await runAgentLoop({
      messages: conCapturas(130), tools: [],
      openStream: scripted([demasiadas(1)], [demasiadas(1)], [demasiadas(1)], [demasiadas(1)], [demasiadas(1)], [demasiadas(1)], [{ type: "text_delta", text: "Hecho." }, usage(5), done]),
      runTool: async () => { throw new Error("must not run"); },
      emit: () => {},
    });
    expect(r.finalText).toBe("Hecho.");
    expect(r.terminalError).toBe(false);
  });

  it("BRAZO DE CONTROL: sin capturas que quitar, el turno termina con el error del proveedor", async () => {
    const events: AgentStreamEvent[] = [];
    const r = await runAgentLoop({
      messages: [{ role: "user", content: "mira", images: [{ mimeType: "image/webp", dataBase64: "foto" }] }], tools: [],
      openStream: scripted([demasiadas(1)]),
      runTool: async () => { throw new Error("must not run"); },
      emit: (e) => events.push(e),
    });
    expect(r.terminalError).toBe(true);
    expect(events.filter((e) => e.type === "error")).toHaveLength(1);
  });
});
