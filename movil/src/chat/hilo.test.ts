import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK } from "@/lib/figure/look";
import type { StoredChatTurn } from "@/lib/projects/types";
import { widgetIdOf } from "@/lib/visuals/widget-id";
import {
  claveDeAvance,
  conEvento,
  cualDia,
  elementosDelTurno,
  hiloCompleto,
  hiloDesdeElHistorial,
  marcar,
  parrafos,
  sinLoEnviado,
  terminaEnPregunta,
  turnoNuevo,
  type ElementoDelHilo,
} from "./hilo";

const turno = (x: Partial<StoredChatTurn> & { id: string }): StoredChatTurn => ({ userText: "", assistantReasoning: "", status: "applied", ...x });
const ev = (nombre: string, datos: unknown) => ({ nombre, datos });
const diaUtc = (t: number) => new Date(t).toISOString().slice(0, 10);
const tipos = (es: ElementoDelHilo[]) => es.map((e) => e.tipo);

describe("a turn's children", () => {
  const refs = [{ id: "r1", preset: "Explore" }, { id: "r2", preset: "len-design" }];
  it("a saved turn with children puts their element after Len's words", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", assistantReasoning: "Uno.\n\nDos.", noDocChange: true,
      actions: refs.map(subagent => ({ tool: "subagent", status: "done", summary: "", subagent })) })], 9);
    expect(tipos(h)).toEqual(["len", "len", "subagentes"]);
    expect(h[2]).toMatchObject({ clave: "a:subagentes", fila: "a", refs });
  });
  it("a turn that woke Len with results is labelled", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", assistantReasoning: "Hecho.", noDocChange: true, origen: { kind: "subagents", ids: ["r1"] } })], 9);
    expect(tipos(h)).toEqual(["origen", "len"]);
    expect(h[0]).toMatchObject({ origen: "subagentes" });
  });
  // Len's message to this agent (spec local 2026-11-21-len-y-el-agente-conversan): the row's text is HIS words, so the label
  // comes first, naming the page they talk about — also while the agent's turn is still running.
  it("a turn Len's message woke is labelled with its project, before his words", () => {
    const origen = { kind: "len-message" as const, projectId: "p1", projectTitle: "Presupuesto" };
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "¿Puedes revisarlo?", assistantReasoning: "Lo reviso.", noDocChange: true, origen })], 9);
    expect(tipos(h)).toEqual(["origen", "tu", "len"]);
    expect(h[0]).toMatchObject({ clave: "a:origen", origen: "len", proyecto: "Presupuesto" });
    const enCurso = hiloDesdeElHistorial([turno({ id: "b", userText: "¿Y el tope?", enCurso: true, origen })], 9);
    expect(tipos(enCurso)).toEqual(["origen", "tu"]);
  });
  it("a request of an agent to Len is not labelled on the phone's agent chat (only Len's message to it is)", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "hola", assistantReasoning: "Hecho.", noDocChange: true, origen: { kind: "assistant", assistantId: "a1", assistantName: "Finanzas", message: true } })], 9);
    expect(tipos(h)).toEqual(["tu", "len"]);
  });
  it("the live turn keeps the refs it heard", () => {
    const v = conEvento(turnoNuevo("f1"), ev("action", { tool: "subagent", status: "done", subagent: refs[0] }));
    expect(v.acciones?.[0]?.subagent).toEqual(refs[0]);
    expect(elementosDelTurno(v, 5)).toEqual([{ clave: "vivo:subagentes", t: 5, tipo: "subagentes", fila: "f1", refs: [refs[0]] }]);
  });
});

describe("parrafos", () => {
  it("una burbuja por párrafo, sin marcas de markdown y respetando los saltos de dentro", () => {
    expect(parrafos("**Listo.**\n\n- uno\n- dos\n\n## Siguiente\nMás")).toEqual(["Listo.", "- uno\n- dos", "Siguiente\nMás"]);
  });
  it("texto vacío: ninguna", () => {
    expect(parrafos("  \n\n ")).toEqual([]);
  });
  // Seen on the phone (Jesús, 21/11): Chef Rosa's recipe separated its sections with «---», which became a bubble of its
  // own that looked like someone typing. The gap between bubbles already separates them.
  it("🔴 a separator line is not a bubble; a list item stays", () => {
    expect(parrafos("Uno\n\n---\n\nDos")).toEqual(["Uno", "Dos"]);
    expect(parrafos("Uno\n\n***\n\nDos\n\n___\n\n- - -\n\nTres")).toEqual(["Uno", "Dos", "Tres"]);
    expect(parrafos("Ingredientes\n---\n- uno\n- dos")).toEqual(["Ingredientes\n- uno\n- dos"]);
  });
  // Seen in the paid walk (21/11): Teacher Ana's exercise lost its blank, «She (work) in a hospital».
  it("🔴 a fill-in blank stays; «__» goes only as bold", () => {
    expect(parrafos("**She ____ (work) in a hospital.**")).toEqual(["She ____ (work) in a hospital."]);
    expect(parrafos("I ___ (be) tired and __muy__ cansado.")).toEqual(["I ___ (be) tired and muy cansado."]);
  });
});

describe("the pages Len looked at", () => {
  const sources = [{ url: "https://a.com/p", title: "A" }];
  const action = { tool: "web_search", status: "done" as const, summary: "a", sources };

  it("a stored turn shows them under Len's text, once each", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Busca", assistantReasoning: "Esto vi.", noDocChange: true, appliedAt: 1, actions: [action, action] })], 9);
    expect(tipos(h)).toEqual(["tu", "len", "fuentes"]);
    expect(h[2]).toMatchObject({ fuentes: sources });
  });

  it("a live turn shows them when it ends, cleaned", () => {
    const v = conEvento(turnoNuevo("f"), ev("action", { ...action, sources: [...sources, { url: "javascript:1" }] }));
    expect(elementosDelTurno(v, 5)).toEqual([]);
    expect(elementosDelTurno(conEvento(v, ev("done", {})), 5)).toEqual([{ clave: "vivo:fuentes", t: 5, tipo: "fuentes", fuentes: sources }]);
  });
});

// What Len delivered with `present`, seen in the phone's chat (spec local 2026-10-31-len-movil, §5.1).
describe("delivered files in the thread", () => {
  const deck = { name: "deck.pptx", url: "/api/projects/p1/deliveries/t1/ab12cd34-deck.pptx", size: 900, preview: "/api/projects/p1/deliveries/t1/ef56ab78-deck.pptx.preview.pdf" };

  it("a stored turn shows its delivered files after Len's text", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Hazme la presentación", assistantReasoning: "Aquí la tienes.", noDocChange: true, appliedAt: 1, actions: [{ tool: "present", status: "done", summary: "deck.pptx", delivered: [deck] }] })], 9);
    expect(tipos(h)).toEqual(["tu", "len", "entregado"]);
    expect(h[2]).toMatchObject({ tipo: "entregado", archivos: [deck] });
  });

  it("a live turn shows them as soon as present finishes", () => {
    const v = conEvento(turnoNuevo("f"), ev("action", { tool: "present", status: "done", summary: "deck.pptx", delivered: [deck, { name: "x", url: "https://evil.example/x", size: 1 }] }));
    const s = elementosDelTurno(v, 5);
    expect(s).toEqual([{ clave: "vivo:entregado", t: 5, tipo: "entregado", archivos: [deck] }]);
  });
});

describe("hiloDesdeElHistorial", () => {
  it("los mensajes entre personas van al panel de equipo, sin fingir una respuesta o entrega de Len", () => {
    expect(hiloDesdeElHistorial([turno({ id: "equipo", tipo: "persona", userText: "@Ana revisa", autorId: "otro" })], 1)).toEqual([]);
  });
  it("tu mensaje, lo que dijo Len y «Ver en tu página» si cambió la página", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Pon mi horario", assistantReasoning: "Hecho.\n\nLo puse abajo.", appliedAt: 1000 })], 9999);
    expect(tipos(h)).toEqual(["tu", "len", "len", "verEnTuPagina"]);
    expect(h[0]).toMatchObject({ clave: "a:tu", t: 1000, texto: "Pon mi horario", estado: "ok" });
  });
  it("tu foto va en tu burbuja", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "", attachedImage: { url: "https://x/f.jpg" }, assistantReasoning: "La puse.", appliedAt: 1 })], 9);
    expect(h[0]).toMatchObject({ tipo: "tu", texto: "", fotos: ["https://x/f.jpg"] });
  });
  it("varias fotos de un mensaje van todas en tu burbuja, en su orden", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Estas", attachedImages: [{ url: "https://x/1.jpg" }, { url: "https://x/2.jpg" }], assistantReasoning: "Vistas.", appliedAt: 1 })], 9);
    expect(h[0]).toMatchObject({ tipo: "tu", texto: "Estas", fotos: ["https://x/1.jpg", "https://x/2.jpg"] });
  });
  it("la tarjeta create_assistant de Len en tu espacio trae el fichero del agente y la figura que sugirió", () => {
    const look = DEFAULT_LOOK;
    const summary = "create_assistant " + JSON.stringify({ ...look, agent: "english-teacher", noPage: true });
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Quiero un profe de inglés", assistantReasoning: "Listo.", noDocChange: true, actions: [{ tool: "create_assistant", status: "done", summary }], appliedAt: 1 })], 9);
    const c = h.find((e) => e.tipo === "crearAgente");
    expect(c).toMatchObject({ tipo: "crearAgente", agent: "english-teacher", look: DEFAULT_LOOK });
  });
  it("una respuesta sin cambio en la página no ofrece verla", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "¿Cómo va?", assistantReasoning: "Bien.", noDocChange: true, appliedAt: 1 })], 9);
    expect(tipos(h)).toEqual(["tu", "len"]);
  });
  it("un turno fallido es un fallo, no un cambio", () => {
    expect(tipos(hiloDesdeElHistorial([turno({ id: "a", userText: "x", status: "error", errorText: "proveedor caído", appliedAt: 1 })], 9))).toEqual(["tu", "fallo"]);
  });
  it("un turno deshecho no ofrece verlo", () => {
    expect(tipos(hiloDesdeElHistorial([turno({ id: "a", userText: "x", assistantReasoning: "Hecho.", status: "reverted", appliedAt: 1 })], 9))).toEqual(["tu", "len"]);
  });
  it("un turno en curso sólo pone tu mensaje, a la hora de ahora: lo demás lo pinta el turno en vivo", () => {
    const h = hiloDesdeElHistorial([turno({ id: "a", userText: "Cambia el color", assistantReasoning: "Voy…", enCurso: true })], 777);
    expect(h).toEqual([{ clave: "a:tu", t: 777, tipo: "tu", texto: "Cambia el color", estado: "ok" }]);
  });
});

describe("terminaEnPregunta", () => {
  it("una mención entre personas no borra una pregunta pendiente de Len", () => {
    expect(terminaEnPregunta([turno({ id: "len", actions: [{ tool: "ask_user_question", status: "done", summary: "" }] }), turno({ id: "equipo", tipo: "persona" })])).toBe(true);
  });
  const pregunta = { tool: "preguntar", status: "done" as const, summary: "" };
  it("el último turno cerró con `preguntar`", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [pregunta] })])).toBe(true);
  });
  it("ya le contestaste (hay otro turno detrás)", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [pregunta] }), turno({ id: "b" })])).toBe(false);
  });
  it("sigue trabajando: aún no pregunta", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [pregunta], enCurso: true })])).toBe(false);
  });
  it("reconoce las preguntas actuales guardadas", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [{ ...pregunta, tool: "ask_user_question" }] })])).toBe(true);
  });
  it("una pregunta fallida no espera respuesta", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [{ ...pregunta, status: "error" }] })])).toBe(false);
  });
  it("una pregunta descartada en la web no vuelve a pedir respuesta en el móvil", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [{ ...pregunta, tool: "ask_user_question", dismissed: true }] })])).toBe(false);
  });
  it("una pregunta ya contestada no espera otra respuesta", () => {
    expect(terminaEnPregunta([turno({ id: "a", actions: [{ ...pregunta, tool: "ask_user_question", respuesta: "Azul" }] })])).toBe(false);
  });
});

describe("el turno en vivo", () => {
  it("guarda el id, junta el texto por trozos, sigue la herramienta y termina con «Ver en tu página»", () => {
    let v = turnoNuevo();
    for (const e of [
      ev("turno", { turnoId: "x1" }),
      ev("action", { tool: "Read", status: "running", summary: "" }),
      ev("text", { text: "Ya " }),
      ev("text", { text: "está." }),
      ev("action", { tool: "Edit", status: "running", summary: "" }),
      ev("html", { html: "", page: null }),
    ]) v = conEvento(v, e);
    expect(v).toMatchObject({ turnoId: "x1", texto: "Ya está.", avance: "Edit", cambioLaPagina: true, terminado: false });
    v = conEvento(v, ev("done", { turns: 1, toolCalls: 2 }));
    expect(v.terminado).toBe(true);
    expect(v.avance).toBeNull();
    expect(elementosDelTurno(v, 50)).toEqual([
      { clave: "vivo:len:0", t: 50, tipo: "len", texto: "Ya está." },
      { clave: "vivo:ver", t: 50, tipo: "verEnTuPagina" },
    ]);
  });
  it("una herramienta que acaba no borra la línea: la cambia la siguiente", () => {
    let v = conEvento(turnoNuevo(), ev("action", { tool: "Read", status: "running", summary: "" }));
    v = conEvento(v, ev("action", { tool: "Read", status: "done", summary: "" }));
    expect(v.avance).toBe("Read");
  });
  it("`preguntar` marca la pregunta y quita la línea", () => {
    const v = conEvento(conEvento(turnoNuevo(), ev("action", { tool: "Read", status: "running", summary: "" })), ev("action", { tool: "preguntar", status: "done", summary: "" }));
    expect(v).toMatchObject({ pregunta: true, avance: null });
  });
  it("ask_user_question marca la pregunta actual y quita la línea", () => {
    const v = conEvento(turnoNuevo(), ev("action", { tool: "ask_user_question", status: "done", summary: "¿Qué color?" }));
    expect(v).toMatchObject({ pregunta: true, avance: null });
  });
  it("una pregunta que falla no deja el indicador esperando respuesta", () => {
    let v = conEvento(turnoNuevo(), ev("action", { tool: "preguntar", status: "running" }));
    v = conEvento(v, ev("action", { tool: "preguntar", status: "error" }));
    expect(v.pregunta).toBe(false);
  });
  it("descartar una pregunta actual quita el indicador", () => {
    const v = conEvento(turnoNuevo(), ev("action", { tool: "ask_user_question", status: "done", dismissed: true }));
    expect(v.pregunta).toBe(false);
  });
  it("las tarjetas que prepara: el borrador y «Publicar»", () => {
    let v = conEvento(turnoNuevo(), ev("confirm", { action: "responder", canal: "correo", texto: "Hola" }));
    v = conEvento(v, ev("confirm", { action: "publish", subdominio: "luna", idiomas: ["es", 3], republicar: false }));
    expect(v.tarjetas.map((x) => x.tipo)).toEqual(["respuesta", "publicar"]);
    expect(elementosDelTurno(v, 1).map((e) => e.tipo)).toEqual(["tarjeta", "tarjeta"]);
  });
  it("un error termina el turno con un fallo y sin «Ver en tu página»", () => {
    let v = conEvento(turnoNuevo(), ev("html", { html: "", page: null }));
    v = conEvento(v, ev("error", { message: "plazo" }));
    expect(v).toMatchObject({ error: true, terminado: true });
    expect(tipos(elementosDelTurno(v, 1))).toEqual(["fallo"]);
  });
  it("sin cambio en la página no se ofrece verla", () => {
    const v = conEvento(conEvento(turnoNuevo(), ev("text", { text: "Bien." })), ev("done", {}));
    expect(tipos(elementosDelTurno(v, 1))).toEqual(["len"]);
  });
  it("un evento que no conoce no cambia nada", () => {
    const v = turnoNuevo();
    expect(conEvento(v, ev("otro", {}))).toBe(v);
  });
});

describe("hiloCompleto", () => {
  it("ordena por hora (a la misma hora, en el orden de las partes) y pone un separador por día", () => {
    const DIA = 86_400_000;
    const historia: ElementoDelHilo[] = [
      { clave: "a:tu", t: 1000, tipo: "tu", texto: "hola", estado: "ok" },
      { clave: "a:len:0", t: 1000, tipo: "len", texto: "¡Hola!" },
    ];
    const locales: ElementoDelHilo[] = [
      { clave: "ll", t: 500, tipo: "llamada", segundos: 90 },
      { clave: "x", t: 1000, tipo: "len", texto: "después" },
      { clave: "y", t: DIA + 5, tipo: "len", texto: "mañana" },
    ];
    const h = hiloCompleto([historia, locales], diaUtc);
    expect(h.map((e) => e.clave)).toEqual(["dia:1970-01-01", "ll", "a:tu", "a:len:0", "x", "dia:1970-01-02", "y"]);
  });
});

describe("cualDia", () => {
  it("hoy, ayer (también al cambiar de mes) y otro", () => {
    expect(cualDia("2026-10-01", "2026-10-01")).toBe("hoy");
    expect(cualDia("2026-09-30", "2026-10-01")).toBe("ayer");
    expect(cualDia("2026-09-29", "2026-10-01")).toBe("otro");
  });
});

describe("marcar y sinLoEnviado", () => {
  const ls: ElementoDelHilo[] = [
    { clave: "m1", t: 1, tipo: "tu", texto: "a", estado: "enviando" },
    { clave: "v1", t: 2, tipo: "voz", url: "blob:x", barras: [], segundos: 3, transcripcion: null, estado: "transcribiendo" },
    { clave: "l1", t: 3, tipo: "len", texto: "b" },
  ];
  it("cambia el estado o la transcripción del que toca, y nada más", () => {
    const r = marcar(marcar(ls, "v1", { transcripcion: "hola" }), "m1", { estado: "ok" });
    expect(r[0]).toMatchObject({ estado: "ok" });
    expect(r[1]).toMatchObject({ transcripcion: "hola", estado: "transcribiendo" });
    expect(r[2]).toBe(ls[2]);
  });
  it("marca en qué turno quedó lo que mandaste", () => {
    expect(marcar(ls, "m1", { estado: "ok", fila: "f1" })[0]).toMatchObject({ estado: "ok", fila: "f1" });
    expect(marcar(ls, "v1", { estado: "ok", fila: "f1", correccion: true })[1]).toMatchObject({ fila: "f1", correccion: true });
  });
  it("lo enviado se quita cuando la conversación releída trae SU turno; lo que falló, no", () => {
    const enviados = [...marcar(ls, "m1", { estado: "ok", fila: "f1" }), { clave: "m2", t: 4, tipo: "tu" as const, texto: "c", estado: "noSeEnvio" as const }];
    expect(sinLoEnviado(enviados, [turno({ id: "f1", userText: "a" })]).map((e) => e.clave)).toEqual(["v1", "l1", "m2"]);
  });
  it("🔴 la conversación que se pidió ANTES de tu mensaje no lo trae: tu mensaje se queda (el «1» que desaparecía, 01/10)", () => {
    // El turno anterior acaba → la app relee; mandas «1» antes de que llegue
    // la respuesta, y la respuesta (sin tu turno) llega después.
    const enviado = marcar([{ clave: "m1", t: 1, tipo: "tu", texto: "1", estado: "enviando" }], "m1", { estado: "ok", fila: "f2" });
    expect(sinLoEnviado(enviado, [turno({ id: "f1", userText: "Aquí tienes una foto" })])).toEqual(enviado);
  });
  it("una corrección se queda hasta que su turno se cierra: abierto, la fila aún puede no traerla", () => {
    const corregido = marcar([{ clave: "m1", t: 1, tipo: "tu", texto: "1", estado: "enviando" }], "m1", { estado: "ok", fila: "f2", correccion: true });
    expect(sinLoEnviado(corregido, [turno({ id: "f2", userText: "1", enCurso: true })])).toEqual(corregido);
    expect(sinLoEnviado(corregido, [turno({ id: "f2", userText: "1\n↳ 1" })])).toEqual([]);
  });
});

describe("claveDeAvance", () => {
  it("cada herramienta, su frase; una desconocida, «trabajando»; ninguna, nada", () => {
    expect(claveDeAvance("Edit")).toBe("cambiando");
    expect(claveDeAvance("view_page")).toBe("comprobando");
    // Una fila de antes del 2026-10-06 trae el nombre viejo: la misma frase.
    expect(claveDeAvance("mirar_pagina")).toBe("comprobando");
    expect(claveDeAvance("ver_visitas")).toBe(claveDeAvance("get_visits"));
    expect(claveDeAvance("TodoWrite")).toBe("trabajando");
    expect(claveDeAvance(null)).toBeNull();
  });
});

it("recupera los archivos adjuntos del historial sin perder sus nombres", () => {
  const archivo={url:"https://x/lista.pdf",name:"Lista.pdf",size:20};
  const fila=turno({id:"documento",userText:"Revísalo",attachedFiles:[archivo]} as Parameters<typeof turno>[0]);
  Object.assign(fila,{attachedFiles:[archivo]});
  const e=hiloDesdeElHistorial([fila],Date.now()).find(e=>e.tipo==="tu");
  expect(e && e.tipo==="tu" && e.archivos).toEqual([archivo]);
});

// Len móvil is her app (spec local 2026-11-16-movil-es-tu-asistente, §5.4): each request she passed to Len is a card.
describe("her requests to Len in her thread", () => {
  const pedido = (filaId: string, projectId = "p1") => ({ tool: "ask_len", status: "done" as const, summary: "botón verde", lenRequest: { filaId, projectId } });
  it("her ask_len actions become one Len card per row", () => {
    const h = hiloDesdeElHistorial([turno({ id: "t1", userText: "pon el botón verde", assistantReasoning: "Se lo paso a Len.", actions: [pedido("f1"), pedido("f1"), pedido("f2", "p2")] })], Date.now());
    const card = h.find((e) => e.tipo === "lenPedidos");
    expect(card && card.tipo === "lenPedidos" && card.refs).toEqual([{ filaId: "f1", projectId: "p1" }, { filaId: "f2", projectId: "p2" }]);
  });
  it("a turn with no request to Len has no card", () => {
    expect(tipos(hiloDesdeElHistorial([turno({ id: "t1", userText: "hola", assistantReasoning: "Hola." })], Date.now()))).not.toContain("lenPedidos");
  });
  it("a live ask_len action shows its card before the turn ends", () => {
    const v = conEvento(turnoNuevo("t2"), ev("action", { tool: "ask_len", status: "done", summary: "botón verde", lenRequest: { filaId: "f9", projectId: "p1" } }));
    const card = elementosDelTurno(v, Date.now()).find((e) => e.tipo === "lenPedidos");
    expect(card && card.tipo === "lenPedidos" && card.refs).toEqual([{ filaId: "f9", projectId: "p1" }]);
  });
  it("a malformed request is no card", () => {
    const v = conEvento(turnoNuevo("t2"), ev("action", { tool: "ask_len", status: "done", summary: "x", lenRequest: { filaId: 3 } }));
    expect(tipos(elementosDelTurno(v, Date.now()))).not.toContain("lenPedidos");
  });
});

// Inline visuals in the phone's chat (spec local 2026-11-22-visuales-de-verdad, §1): split on raw text BEFORE parrafos(),
// same clave (`visual:<widgetId>`) live and stored so the frame isn't remounted at the hand-off.
describe("visuals in the phone thread", () => {
  const w1 = { title: "Gasto", loadingMessages: ["Dibujando"], code: "<svg>1</svg>" };
  const w2 = { title: "Ejercicios", loadingMessages: [], code: "<div>2</div>" };

  it("🔴 stored turn: splits raw text BEFORE parrafos() and puts visuals at their offsets with visual:<widgetId>", () => {
    // Raw markdown "**Uno**" is 7 chars; parrafos() strips "**" to "Uno" (3 chars).
    // Cutting after parrafos() would put the visual past the end instead of between Uno and Dos!
    const raw = "**Uno**\n\n**Dos**\n\nTres";
    const offset1 = "**Uno**".length;
    const offset2 = "**Uno**\n\n**Dos**".length;
    const h = hiloDesdeElHistorial(
      [
        turno({
          id: "row-1",
          userText: "Muéstrame",
          assistantReasoning: raw,
          noDocChange: true,
          appliedAt: 100,
          actions: [
            { tool: "show_widget", status: "done", summary: "Gasto", widget: w1, textOffset: offset1 },
            { tool: "show_widget", status: "done", summary: "Ejercicios", widget: w2, textOffset: offset2 },
          ],
        }),
      ],
      999,
    );
    expect(tipos(h)).toEqual(["tu", "len", "visual", "len", "visual", "len"]);
    expect(h[1]).toMatchObject({ tipo: "len", texto: "Uno" });
    expect(h[2]).toEqual({
      clave: `visual:${widgetIdOf("row-1", 0)}`,
      t: 100,
      tipo: "visual",
      widgetId: widgetIdOf("row-1", 0),
      widget: w1,
      final: true,
    });
    expect(h[3]).toMatchObject({ tipo: "len", texto: "Dos" });
    expect(h[4]).toEqual({
      clave: `visual:${widgetIdOf("row-1", 1)}`,
      t: 100,
      tipo: "visual",
      widgetId: widgetIdOf("row-1", 1),
      widget: w2,
      final: true,
    });
    expect(h[5]).toMatchObject({ tipo: "len", texto: "Tres" });
  });

  it("a stored visual without textOffset goes at the end; a failed card without widget draws nothing and keeps k", () => {
    const h = hiloDesdeElHistorial(
      [
        turno({
          id: "row-2",
          assistantReasoning: "Aquí va.",
          noDocChange: true,
          appliedAt: 200,
          actions: [
            { tool: "show_widget", status: "error", summary: "bad args" },
            { tool: "show_widget", status: "done", summary: "Gasto", widget: w1 },
          ],
        }),
      ],
      999,
    );
    expect(tipos(h)).toEqual(["len", "visual"]);
    expect(h[1]).toMatchObject({
      clave: `visual:${widgetIdOf("row-2", 0)}`,
      widgetId: widgetIdOf("row-2", 0),
      widget: w1,
      final: true,
    });
  });

  it("🔴 live turn: widget_preview renders non-final at its raw offset, then its action card finalizes with the exact same clave", () => {
    let v = turnoNuevo("row-live");
    v = conEvento(v, ev("text", { text: "**Antes**" }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "running", summary: "" }));
    v = conEvento(v, ev("widget_preview", { callIndex: 0, title: "Gasto", loadingMessages: ["Dibujando"], code: "<svg>parcial" }));
    const liveItems = elementosDelTurno(v, 50);
    expect(tipos(liveItems)).toEqual(["len", "visual"]);
    expect(liveItems[1]).toEqual({
      clave: `visual:${widgetIdOf("row-live", 0)}`,
      t: 50,
      tipo: "visual",
      widgetId: widgetIdOf("row-live", 0),
      widget: { title: "Gasto", loadingMessages: ["Dibujando"], code: "<svg>parcial" },
      final: false,
    });

    v = conEvento(v, ev("text", { text: "\n\nDespués" }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "done", summary: "Gasto", widget: w1 }));
    const finalItems = elementosDelTurno(v, 60);
    expect(tipos(finalItems)).toEqual(["len", "visual", "len"]);
    expect(finalItems[0]).toMatchObject({ tipo: "len", texto: "Antes" });
    expect(finalItems[1]).toEqual({
      clave: `visual:${widgetIdOf("row-live", 0)}`,
      t: 60,
      tipo: "visual",
      widgetId: widgetIdOf("row-live", 0),
      widget: w1,
      final: true,
    });
    expect(finalItems[2]).toMatchObject({ tipo: "len", texto: "Después" });
  });

  it("a failed show_widget action clears its preview and leaves no visual", () => {
    let v = turnoNuevo("row-fail");
    v = conEvento(v, ev("widget_preview", { callIndex: 0, title: "X", loadingMessages: [], code: "<svg/>" }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "error", summary: "bad" }));
    expect(tipos(elementosDelTurno(v, 10))).toEqual([]);
  });

  it("two parallel show_widget calls keep their order (k = 0, 1) matching the server", () => {
    let v = turnoNuevo("row-par");
    v = conEvento(v, ev("action", { tool: "show_widget", status: "running", summary: "" }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "running", summary: "" }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "done", summary: "Gasto", widget: w1 }));
    v = conEvento(v, ev("action", { tool: "show_widget", status: "done", summary: "Ejercicios", widget: w2 }));
    const items = elementosDelTurno(v, 10);
    expect(items).toEqual([
      { clave: `visual:${widgetIdOf("row-par", 0)}`, t: 10, tipo: "visual", widgetId: widgetIdOf("row-par", 0), widget: w1, final: true },
      { clave: `visual:${widgetIdOf("row-par", 1)}`, t: 10, tipo: "visual", widgetId: widgetIdOf("row-par", 1), widget: w2, final: true },
    ]);
  });
});
