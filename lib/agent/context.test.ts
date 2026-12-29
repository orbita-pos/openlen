import { ASSISTANT_SPARK_GUIDANCE, MINI_TURN_GUIDANCE } from "./len-mini";
import { SUSTITUIDAS_POR_LA_TERMINAL } from "./terminal/declaracion";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOKENS_POR_FOTO, assembleTurnMessages, avisosDelTurno, buildAgentContext, buildAgentMessages, estimateContextTokens, gitStatusBlock } from "./context";
import { buildFunctionDeclarations } from "./catalog";
import { esAdjuntoDelManual } from "./ficheros/manual";
import { historialDesdeLaBase, type MensajeDelHistorial } from "./transcripcion";
import { todayLine } from "@/lib/ai/today-line";
import { fechaLocal } from "@/lib/resultados/zona";

// Las nueve conductas `data-ol-*`, retiradas el 2026-10-04. Ningún prompt puede
// volver a enseñarlas.
const MARCADORES_DE_CONDUCTAS = ["data-ol-countdown", "data-ol-filter", "data-ol-lightbox", "data-ol-copy", "data-ol-autoplay", "data-ol-theme", "data-ol-sticky", "data-ol-tab", "data-ol-calc"];

// El bloque HOY se compone desde `todayLine`, la fuente unica. Fijarlo como
// literal es lo que dejo al Agente y a la puerta de generar diciendo cosas
// distintas sobre la misma fecha.
const HOY = (now: Date) =>
  `${todayLine(now).trimEnd()} Also: any date you write (countdowns, events, deadlines) has to be AFTER today, unless the user explicitly asks for a past one.

`;

describe("buildAgentContext", () => {
  // LEN 2.0: EL SITIO SON FICHEROS. El documento con `data-op-id` ya no viaja
  // en el contexto: Len lo lee con Read, como Claude Code, que no recibe los
  // ficheros del proyecto pegados al mensaje. Lo que sí recibe es qué hay
  // (`ficheros` en el ESTADO) y qué tiene abierto el dueño.
  // LEN.md (plans/len-md): el brief del proyecto (/LEN.md) ya no va aquí: es el
  // mensaje duradero de la conversación (`memoryMessage`, más abajo).
  it("lleva el ESTADO, y NINGÚN documento, id ni brief inyectado", () => {
    const s = buildAgentContext({
      state: { publicado: false, ficheros: ["/index.html"], modulos: { members: false } },
    });
    expect(s).toContain("PROJECT STATE");
    expect(s).toContain('"members": false');
    expect(s).toContain('"/index.html"');
    expect(s).not.toContain("PROJECT BRIEF");
    expect(s).not.toContain("DOCUMENTO");
    expect(s).not.toContain("data-op-id");
  });

  it("adds an attached-image block with the URL verbatim when attachedImage is set", () => {
    const s = buildAgentContext({
      state: {},
      attachedImages: [{ url: "https://images.openlen.com/foo.webp", alt: "Foto de taco" }],
    });
    expect(s).toContain("IMAGE ATTACHED BY THE USER");
    expect(s).toContain("https://images.openlen.com/foo.webp");
    expect(s).toContain("Foto de taco");
    expect(s).toContain("Use the image as context for the conversation.");
    expect(s).toContain("Add it to the page only when the user asks for that.");
    // Se coloca cambiando un `src` en el fichero. Mandarlo a una herramienta
    // retirada (`editar_atributos`) es mandarlo a una llamada que falla, y desde
    // F4 tampoco nombra Edit: en el brazo «sólo terminal» se escribe con bash.
    expect(s).toContain("place it using this EXACT URL");
    expect(s).not.toContain("editar_atributos");
    expect(s).not.toMatch(/\bEdit\b/);
  });

  /**
   * Y NO SE JUZGA LA URL — la escribió NUESTRO subidor, no el usuario.
   *
   * MEDIDO el 2026-08-27: Jesús adjuntó una foto suya y el Agente se NEGÓ a
   * colocarla, explicándole que esa dirección «sólo existe en tu máquina». En
   * desarrollo no hay almacenamiento en la nube, así que nuestro propio subidor
   * devuelve `localhost` — y el Agente lo leyó como un error del usuario.
   *
   * Tenía razón en el fondo mientras el publicador no supo hornear esa ruta
   * (ver `image-bake.ts`, misma fecha). Arreglado eso, la negativa es sólo una
   * foto perdida, y el remedio que ofrecía —«súbela desde el tab Contenido»—
   * era el MISMO subidor dando la MISMA dirección.
   */
  it("le dice que NO juzgue la URL de la imagen adjunta", () => {
    const s = buildAgentContext({
      state: {},
      attachedImages: [{ url: "http://localhost:3000/api/projects/p1/assets/casa.png" }],
    });
    expect(s).toContain("http://localhost:3000/api/projects/p1/assets/casa.png");
    expect(s).toContain("OpenLen's uploader wrote the URL and publishing handles it, even if it starts with localhost.");
    expect(s).toContain("place it using this EXACT URL");
    expect(s).toContain("replace that element with the <img>");
  });

  it("her turn from the phone names the project on screen right after the hour; without it, nothing changes", () => {
    const now = new Date("2026-11-16T12:00:00.000Z");
    const line = "Your owner is looking at «Café» (p2) on their phone. A request that names no project goes to it.";
    const s = buildAgentContext({ state: {}, now, timeContext: "THE HOUR", assistantViewing: line });
    expect(s).toContain(`THE HOUR\n\n${line}\n\n`);
    expect(buildAgentContext({ state: {}, now, timeContext: "THE HOUR" })).toBe(buildAgentContext({ state: {}, now, timeContext: "THE HOUR", assistantViewing: null }));
    expect(buildAgentContext({ state: {}, now, timeContext: "THE HOUR" })).not.toContain("looking at");
  });

  // Len and the agent talk (spec local 2026-11-21-len-y-el-agente-conversan, §1): in a project with agents related to it,
  // Len's turn names who he may write to — in his turn's context, never in his prompt.
  it("🔴 Len's turn names the agents he may write to right after the hour; without them, nothing changes", () => {
    const now = new Date("2026-11-21T12:00:00.000Z");
    const line = "Agents of this project you can write to with message_agent: Lucía (it serves this project).";
    const s = buildAgentContext({ state: {}, now, timeContext: "THE HOUR", relatedAgents: line });
    expect(s).toContain(`THE HOUR\n\n${line}\n\n`);
    expect(buildAgentContext({ state: {}, now, timeContext: "THE HOUR" })).toBe(buildAgentContext({ state: {}, now, timeContext: "THE HOUR", relatedAgents: null }));
    expect(buildAgentContext({ state: {}, now, timeContext: "THE HOUR" })).not.toContain("message_agent");
  });

  it("buildAgentMessages carries the line into the context block, not the system prompt", () => {
    const line = "Agents of this project you can write to with message_agent: Lucía (it serves this project).";
    const built = buildAgentMessages({ state: {}, prompt: "hola", history: [], maxPromptTokens: 1_000_000, relatedAgents: line });
    expect(built.contextBlock).toContain(line);
    expect(built.systemPrompt).not.toContain("message_agent");
  });

  // P1 (spec local 2026-12-19-len-mini-fase-2-hallazgos): Len mini's guidance rides the turn's context, never the
  // system prompt, so switching between Len and Len mini in one chat keeps the cached prefix.
  it("a Len mini turn carries MINI_TURN_GUIDANCE in its context block and keeps Len's system prompt", () => {
    const args = { state: {}, prompt: "hola", history: [], maxPromptTokens: 1_000_000 };
    const mini = buildAgentMessages({ ...args, mode: "mini" });
    const len = buildAgentMessages({ ...args, mode: "len" });
    if (!mini.ok || !len.ok) throw new Error("not ok");
    expect(mini.contextBlock).toContain(MINI_TURN_GUIDANCE);
    expect(mini.systemPrompt).toBe(len.systemPrompt);
  });

  it("🔴 the person's own assistant reads its own guidance: not Len Spark, no eyes to build with, no subagents", () => {
    const her = buildAgentMessages({ state: {}, prompt: "hola", history: [], maxPromptTokens: 1_000_000, mode: "mini", assistant: true });
    if (!her.ok) throw new Error("not ok");
    expect(her.contextBlock).toContain(ASSISTANT_SPARK_GUIDANCE);
    expect(her.contextBlock).not.toContain(MINI_TURN_GUIDANCE);
    expect(ASSISTANT_SPARK_GUIDANCE).not.toMatch(/spark|subagent|MultiEdit/i);
  });

  // Lever A2 (spec local 2026-12-21-len-mini-mas-barato-hallazgos): with the terminal on, Grep and Glob are not
  // declared (`SUSTITUIDAS_POR_LA_TERMINAL`), and in 7 of 48 runs mini checked the page with a server and a
  // browser script of its own in the box instead of its eyes.
  it("the mini guidance names no tool the terminal replaces, and points at the eyes for checking", () => {
    for (const gone of SUSTITUIDAS_POR_LA_TERMINAL) expect(MINI_TURN_GUIDANCE).not.toMatch(new RegExp(`\\b${gone}\\b`));
    expect(MINI_TURN_GUIDANCE).toContain("view_page");
    expect(MINI_TURN_GUIDANCE).toContain("use_page");
  });

  it("BRAZO DE CONTROL: Len's context block has no mini guidance and is the same with or without the mode", () => {
    const args = { state: {}, prompt: "hola", history: [], maxPromptTokens: 1_000_000 };
    const len = buildAgentMessages({ ...args, mode: "len" });
    const sinModo = buildAgentMessages(args);
    if (!len.ok || !sinModo.ok) throw new Error("not ok");
    expect(len.contextBlock).not.toContain(MINI_TURN_GUIDANCE);
    expect(len.contextBlock).toBe(sinModo.contextBlock);
  });

  it("omits the attached-image block when attachedImage is absent", () => {
    const s = buildAgentContext({ state: {} });
    expect(s).not.toContain("IMAGE ATTACHED BY THE USER");
  });

  // Crear es Len: hasta 4 fotos por mensaje, cada una con su dirección y su
  // etiqueta, y la regla de Crear de no promediarlas.
  it("con varias fotos las nombra una a una, por su etiqueta, y no las promedia", () => {
    const s = buildAgentContext({
      state: {},
      attachedImages: [
        { url: "https://images.openlen.com/logo.png", alt: "Logo", visible: true },
        { url: "https://images.openlen.com/local.jpg", visible: true },
      ],
    });
    expect(s).toContain("IMAGES ATTACHED BY THE USER (2)");
    expect(s).toContain("Image 1: https://images.openlen.com/logo.png (alt text: Logo)");
    expect(s).toContain("Image 2: https://images.openlen.com/local.jpg");
    expect(s).toContain("you CAN SEE THEM");
    expect(s).toContain("they are NOT averaged");
    expect(s).toContain("Use the images as context for the conversation.");
    expect(s).toContain("Add them to the page only when the user asks for that.");
    expect(s).not.toContain("IMAGE ATTACHED BY THE USER:");
  });

  // F5 — los píxeles viajan adjuntos: el bloque lo dice SOLO con visible=true.
  it("visible=true adds the PUEDES VERLA line; without it the text is the F2 shape", () => {
    const base = { state: {} };
    const seen = buildAgentContext({
      ...base,
      attachedImages: [{ url: "https://images.openlen.com/foo.webp", visible: true }],
    });
    expect(seen).toContain("CAN SEE IT");
    const blind = buildAgentContext({
      ...base,
      attachedImages: [{ url: "https://images.openlen.com/foo.webp" }],
    });
    expect(blind).not.toContain("CAN SEE IT");
    expect(blind).toContain("IMAGE ATTACHED BY THE USER");
  });

  // LO QUE EL DUEÑO SEÑALÓ EN EL LIENZO, como lo cuenta Claude Code cuando el
  // usuario selecciona líneas en su IDE: fichero, líneas y el texto, dentro de un
  // `<system-reminder>`, y «puede que tenga que ver o no». Antes era un op-id
  // («Ancla tu edición principal en este data-op-id»), que Len 2.0 no ve.
  it("la selección anclada llega como las líneas de un fichero, dentro de un <system-reminder> como en Claude Code", () => {
    const s = buildAgentContext({
      state: {},
      seleccion: { ruta: "/menu/index.html", desde: 8, hasta: 10, contenido: "<h1>\n  Tacos\n</h1>" },
    });
    expect(s).toContain(
      "<system-reminder>\nOn the canvas, the user pointed at lines 8-10 of /menu/index.html:\n<h1>\n  Tacos\n</h1>\n\nIt may or may not matter for what you are doing now.\n</system-reminder>",
    );
    expect(s).not.toContain("PIN");
  });

  it("el texto de la selección se corta a 2.000 caracteres, como en Claude Code", () => {
    const largo = "x".repeat(2500);
    const s = buildAgentContext({
      state: {},
      seleccion: { ruta: "/index.html", desde: 1, hasta: 1, contenido: largo },
    });
    expect(s).toContain(`${"x".repeat(2000)}\n[cut here]\n\nIt may or may not`);
    expect(s).not.toContain("x".repeat(2001));
  });

  // Claude Code no tiene una selección SIN líneas: en un IDE siempre las hay.
  // Aquí puede no anclarse (el elemento pintado no está tal cual en el
  // fichero), y entonces se dice lo que se sabe —el fichero y la pista— sin
  // inventar líneas. Decisión nuestra, dicha en voz alta en `context.ts`.
  it("sin líneas, dice el fichero y la pista, y no inventa números de línea", () => {
    const s = buildAgentContext({
      state: {},
      seleccion: { ruta: "/index.html", pista: "h1 — 'Bienvenidos'" },
    });
    expect(s).toContain(
      "<system-reminder>\nOn the canvas, the user pointed at an element of /index.html: h1 — 'Bienvenidos'\n\nIt may or may not matter for what you are doing now.\n</system-reminder>",
    );
    expect(s).not.toContain("pointed at lines");
  });

  it("sin selección no se gasta un byte", () => {
    const base = { state: {}, now: new Date("2026-09-24T12:00:00Z") };
    expect(buildAgentContext({ ...base, seleccion: null })).toBe(buildAgentContext(base));
    expect(buildAgentContext(base)).not.toContain("system-reminder");
  });

  // El contexto, pinchado carácter a carácter: el bloque HOY primero —el
  // modelo no sabe qué día es— y después el ESTADO. (El brief se fue al mensaje
  // duradero de la memoria del proyecto: plans/len-md.)
  it("pinchado: HOY y ESTADO, en ese orden y nada más", () => {
    const state = { publicado: true };
    const esperado = `${HOY(new Date("2026-08-18T12:00:00Z"))}PROJECT STATE (real, read from the server just now):\n${JSON.stringify(state, null, 2)}\n\n`;
    expect(buildAgentContext({ state, now: new Date("2026-08-18T12:00:00Z") })).toBe(esperado);
  });

  // MEDIDO el 30/09 (corridas/2026-10-01-resultados-humo): a las 19:25 de
  // México el HOY decía el 1 de octubre (UTC) y Len llamó «ayer» a un mensaje
  // de ese día. La zona del turno manda.
  it("HOY es el día del usuario, con su zona", () => {
    const now = new Date("2026-10-01T01:25:00Z");
    expect(buildAgentContext({ state: {}, now, zona: "America/Mexico_City" })).toContain("TODAY IS 2026-09-30");
  });
  it("buildAgentMessages hace llegar la zona hasta el HOY", () => {
    // Una zona cuya fecha NO sea la de UTC ahora mismo, o la prueba no prueba
    // nada: UTC+14 va un día por delante desde las 10:00 UTC y UTC−11 uno por
    // detrás hasta las 11:00 UTC; entre las dos cubren las 24 horas.
    const utc = new Date().toISOString().slice(0, 10);
    const zona = fechaLocal(new Date(), "Pacific/Kiritimati") !== utc ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
    expect(fechaLocal(new Date(), zona)).not.toBe(utc);
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, zona });
    expect(JSON.stringify(r)).toContain(`TODAY IS ${fechaLocal(new Date(), zona)}`);
  });

  // ENSAYO DE CAJA DEL 09/10: en el primer turno de una app (largo, con el
  // manual, el estado y las salidas de los comandos en inglés delante) Len narró
  // sus nueve pasos en inglés a un dueño que escribía en español; sólo el cierre
  // salió en español. Como el `language` de Claude Code: el idioma, por su nombre.
  it("🔴 el idioma de la interfaz va nombrado, para las notas entre pasos y para el cierre", () => {
    const c = buildAgentContext({ state: {}, idioma: "es" });
    expect(c).toContain("LANGUAGE: the user's interface is in Spanish.");
    expect(c).toMatch(/Spanish unless they write in another/);
    expect(c).toMatch(/notes between your steps/);
  });
  it("sin idioma (un turno que no sale del panel), el contexto es el de siempre; y uno que no conocemos no se nombra", () => {
    const sin = buildAgentContext({ state: {}, now: new Date("2026-10-01T12:00:00Z") });
    expect(sin).not.toContain("LANGUAGE:");
    expect(buildAgentContext({ state: {}, now: new Date("2026-10-01T12:00:00Z"), idioma: "xx" })).toBe(sin);
  });
  // LOS VISUALES (spec local 2026-10-16-len-inline-visuals): `read_me` pide la
  // plataforma, y Len sólo puede decir «mobile» si sabe que lee en un teléfono.
  it("LOS VISUALES: en un teléfono, el contexto lo dice justo después del idioma", () => {
    const c = buildAgentContext({ state: {}, idioma: "es", dispositivo: "mobile" });
    expect(c).toContain("Code, file names and identifiers stay as they are.\n\nDEVICE: the user is reading on a phone (about 360px wide).\n\n");
  });
  it("LOS VISUALES: en un ordenador, o sin saberlo, el contexto es byte a byte el de siempre", () => {
    const sin = buildAgentContext({ state: {}, now: new Date("2026-10-01T12:00:00Z"), idioma: "es" });
    expect(buildAgentContext({ state: {}, now: new Date("2026-10-01T12:00:00Z"), idioma: "es", dispositivo: "desktop" })).toBe(sin);
    expect(sin).not.toContain("DEVICE:");
  });
  it("LOS VISUALES: buildAgentMessages hace llegar el dispositivo hasta el contexto", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, dispositivo: "mobile" });
    expect(JSON.stringify(r)).toContain("DEVICE: the user is reading on a phone");
  });
  // A screen that can't draw them (spec local 2026-11-22-visuales-de-verdad, §1): an old phone app or the voice call.
  it("VISUALS: on a screen that can't show them, the context says so, right after the device", () => {
    const c = buildAgentContext({ state: {}, idioma: "es", dispositivo: "mobile", visualsHidden: true });
    expect(c).toContain("DEVICE: the user is reading on a phone (about 360px wide).\n\nVISUALS: this screen can't show visuals: answer in text, without show_widget.\n\n");
  });
  it("VISUALS: without it, the context is byte for byte what it was", () => {
    const sin = buildAgentContext({ state: {}, now: new Date("2026-10-01T12:00:00Z"), idioma: "es" });
    expect(sin).not.toContain("VISUALS:");
    expect(JSON.stringify(buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, visualsHidden: true }))).toContain("this screen can't show visuals");
  });
  it("buildAgentMessages hace llegar el idioma hasta el contexto", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, idioma: "pt" });
    expect(JSON.stringify(r)).toContain("the user's interface is in Portuguese");
  });
  // HOLI, 10/10: interfaz en inglés, escribe en español. Con «the user's
  // interface is in English» delante, Len contestó en inglés a un mensaje en
  // español. Lo que se nombra es el idioma en que ESCRIBE; el de la interfaz
  // queda para cuando no se sabe (`userWritingLanguage` → null).
  it("🔴 con el idioma en que escribe, se nombra ése, y el de la interfaz no", () => {
    const c = buildAgentContext({ state: {}, idioma: "en", writingLanguage: "es" });
    expect(c).toContain("LANGUAGE: the user writes in Spanish.");
    expect(c).toMatch(/notes between your steps/);
    expect(c).not.toContain("English");
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, idioma: "en", writingLanguage: "es" });
    expect(JSON.stringify(r)).toContain("the user writes in Spanish");
  });
});

describe("lo que ya se sabe roto", () => {
  const args = {
    state: {},
    now: new Date("2026-08-22T12:00:00Z"),
  };

  // El diagnóstico existía escrito y el Agente empezaba a ciegas: quien decía
  // «los botones no funcionan» arrancaba sin lo que el sistema ya sabía.
  it("le llega el diagnóstico CONCRETO, no el código", () => {
    const s = avisosDelTurno({
      degradaciones: [
        { code: "broken_controls", detail: ['el botón data-ol-filter="tacos" no tiene rejilla que filtrar'] },
      ],
    });
    expect(s).toContain("data-ol-filter");
    expect(s).toContain("WHAT IS ALREADY KNOWN TO BE BROKEN");
  });

  // Un código a secas no dice qué tocar, y del recuento ya se entera el usuario
  // por otra vía. Pagar tokens por «scripts, 12» no compra nada.
  it("una degradación sin detalle no gasta ni una línea", () => {
    // Contra `avisosDelTurno`, no contra el contexto: desde que el bloque se
    // mudó al final del mensaje, preguntárselo al contexto daba verde sin
    // comprobar nada — nunca lo lleva.
    expect(avisosDelTurno({ degradaciones: [{ code: "scripts" }] })).toBe("");
  });

  // El invariante de este módulo: una capacidad que no se usa no cuesta un byte,
  // y la caché de prefijo no se invalida para quien nunca perdió nada.
  it("sin degradaciones no se gasta un byte", () => {
    // El invariante del módulo, ahora en su sitio: el contexto es idéntico
    // —nunca las llevó desde la tarea 4— y el bloque de avisos sale vacío, así
    // que el turno limpio no paga por una capacidad que no usa.
    expect(buildAgentContext({ ...args, degradaciones: [] })).toBe(buildAgentContext(args));
    expect(avisosDelTurno({ degradaciones: [] })).toBe("");
    expect(avisosDelTurno({ degradaciones: undefined })).toBe("");
    expect(avisosDelTurno({})).toBe("");
  });

  it("se acota a ocho", () => {
    const muchas = Array.from({ length: 20 }, (_, i) => ({ code: "x", detail: [`fallo-${i}`] }));
    const s = avisosDelTurno({ degradaciones: muchas });
    expect(s).toContain("fallo-7");
    expect(s).not.toContain("fallo-8");
  });
});

describe("H07 · lo que el dueño cambió a mano llega al modelo", () => {
  const args = {
    state: {},
    now: new Date("2026-09-22T12:00:00Z"),
  };

  it("🔴 el contexto dice qué cambió el dueño y que NO lo hizo Len", () => {
    const s = buildAgentContext({ ...args, cambiosDelDueno: ["«Clínica Vitalvet» → «Vitalvet · Urgencias 24h»"] });
    expect(s).toContain("THE OWNER CHANGED THE PAGE BY HAND");
    expect(s).toContain("«Clínica Vitalvet» → «Vitalvet · Urgencias 24h»");
    expect(s).toContain("you did NOT do this");
  });

  it("…y también por `buildAgentMessages`, que es lo que llaman la ruta y el arnés", () => {
    const r = buildAgentMessages({
      ...args,
      prompt: "¿qué cambió?",
      history: [],
      cambiosDelDueno: ["«A» → «B»"],
      maxPromptTokens: 240_000,
    });
    expect(r.ok).toBe(true);
    expect(JSON.stringify(r.ok ? r.messages : [])).toContain("THE OWNER CHANGED THE PAGE BY HAND");
  });

  it("BRAZO DE CONTROL: sin cambios del dueño, el contexto sale byte a byte igual", () => {
    expect(buildAgentContext({ ...args, cambiosDelDueno: [] })).toBe(buildAgentContext(args));
  });
});

// A11: con la conversación entera ya no hay «palabras que se cayeron» ni nota de
// ventana; el contexto no las pinta aunque alguien las pase.
describe("A11 · sin la ventana, el contexto no habla de turnos perdidos", () => {
  const args = { state: {}, now: new Date("2026-09-22T12:00:00Z") };
  it("🔴 ni el bloque de lo dicho antes ni la nota de conversación recortada", () => {
    const viejo = { conversacionRecortada: { visibles: 12, totales: 14 }, dichoAntes: ["todos los precios con MXN"] };
    const s = buildAgentContext({ ...args, ...(viejo as object) } as Parameters<typeof buildAgentContext>[0]);
    expect(s).not.toContain("WHAT THE OWNER TOLD YOU EARLIER");
    expect(s).not.toContain("NOTE ABOUT THE CONVERSATION");
  });
});


describe("estimateContextTokens", () => {
  it("scales with combined content length (~chars/3.5, ceil'd)", () => {
    const userContent = "a".repeat(35);
    const systemPrompt = "b".repeat(35);
    // (35 + 35) / 3.5 = 20 exactly
    expect(estimateContextTokens(userContent, systemPrompt)).toBe(20);
  });

  it("rounds up fractional token counts", () => {
    // (1 + 0) / 3.5 = 0.2857... -> ceil to 1
    expect(estimateContextTokens("a", "")).toBe(1);
  });
});

describe("buildAgentMessages", () => {
  // RETIRADA con el interruptor: no hay decisión que recibir ni env que
  // volver a leer. El prompt del Agente es uno solo.

  // H4, parte 3: desde que el historial trae los resultados enteros, el techo
  // tiene que contarlos. Contaba sólo el `content`, y una respuesta de Read va
  // en `functionResponses`: el techo no la veía.
  it("🔴 el techo cuenta los resultados de herramientas del historial, no sólo el texto", () => {
    const base = { state: {}, prompt: "sigue", maxPromptTokens: 60_000 };
    const conResultado = (n: number) => [
      { role: "user" as const, content: "lee la portada" },
      { role: "assistant" as const, content: "", functionCalls: [{ name: "Read", args: { file_path: "/index.html" } }] },
      { role: "user" as const, content: "", functionResponses: [{ name: "Read", response: { ok: true, tool_result: "x".repeat(n) } }] },
    ];
    expect(buildAgentMessages({ ...base, history: conResultado(1_000) })).not.toHaveProperty("compactFirst"); // brazo de control
    expect(buildAgentMessages({ ...base, history: conResultado(400_000) })).toMatchObject({ ok: true, compactFirst: true });
  });

  // A (2026-10-01): las fotos viajan pegadas a tu mensaje en todas las vueltas
  // y ocupan contexto como en Claude Code; el techo las cuenta (~945 tokens una
  // foto de 1672×941, medido en Fireworks).
  it("cada foto de la conversación cuenta para el techo", () => {
    const base = { state: {}, prompt: "sigue", maxPromptTokens: 60_000 };
    const foto = { mimeType: "image/jpeg", dataBase64: "A" };
    expect(buildAgentMessages({ ...base, history: [{ role: "user", content: "x", images: [foto] }] }).ok).toBe(true); // brazo de control
    const muchas = Array.from({ length: Math.ceil(60_000 / TOKENS_POR_FOTO) + 1 }, () => foto);
    expect(buildAgentMessages({ ...base, history: [{ role: "user", content: "x", images: muchas }] })).toMatchObject({ ok: true, compactFirst: true });
  });

  // 🔴 Lo pensado de turnos viejos vuelve en el historial y cuenta para el techo (H15 fase 2, 02/10). Con
  // presión NO se poda: ni el arnés de DeepSeek ni Claude Code quitan lo pensado para caber —los dos
  // compactan—, y quitarlo reescribía el historial desde su mensaje más viejo justo antes de un resumen que
  // lo habría leído de la caché.
  it("🔴 con presión no se poda lo pensado: el historial viaja entero y el bucle resume antes de empezar", () => {
    const base = { state: {}, prompt: "sigue", maxPromptTokens: 60_000 };
    const history: MensajeDelHistorial[] = [
      { role: "user", content: "primero" },
      { role: "assistant", content: "hecho 1", reasoning: "v".repeat(220_000) },
      { role: "user", content: "luego" },
      { role: "assistant", content: "hecho 2", reasoning: "NUEVO-PENSADO" },
    ];
    const r = buildAgentMessages({ ...base, history });
    expect(r).toMatchObject({ ok: true, compactFirst: true });
    if (!r.ok) return;
    const deLen = r.messages.filter((m) => m.role === "assistant");
    expect(deLen[0]).toEqual({ role: "assistant", content: "hecho 1", reasoning: "v".repeat(220_000) });
    expect(deLen[1]).toEqual({ role: "assistant", content: "hecho 2", reasoning: "NUEVO-PENSADO" });
  });

  it("sin presión, lo pensado viaja entero", () => {
    const base = { state: {}, prompt: "sigue", maxPromptTokens: 60_000 };
    const r = buildAgentMessages({ ...base, history: [{ role: "user", content: "x" }, { role: "assistant", content: "y", reasoning: "VIEJO-PENSADO" }] });
    expect(r.ok && r.messages.find((m) => m.role === "assistant")?.reasoning).toBe("VIEJO-PENSADO");
  });

  it("🔴 A11: si no cabe, no hay 413: el bucle resume antes de empezar (compactFirst)", () => {
    const base = { state: {}, prompt: "sigue", maxPromptTokens: 60_000 };
    const history: MensajeDelHistorial[] = [
      { role: "user", content: "x".repeat(400_000) },
      { role: "assistant", content: "y", reasoning: "z".repeat(10_000) },
    ];
    expect(buildAgentMessages({ ...base, history })).toMatchObject({ ok: true, compactFirst: true });
  });

  it("el mensaje system real de Len le ofrece el JavaScript", () => {
    // ⚰️ Aquí se encendía además `OPENLEN_MODEL_JS`, borrado el 2026-08-26 y sin
    // ningún lector en producción: la prueba ya afirmaba lo que afirma hoy —que
    // el system de Len ofrece el JavaScript— sin que ese `env` cambiara nada.
    // `OPENLEN_DOC_OPS` se queda: ése sí lo lee `lib/publish/kill-switches.ts`.
    const previoDocOps = process.env.OPENLEN_DOC_OPS;
    process.env.OPENLEN_DOC_OPS = "1";
    try {
      const result = buildAgentMessages({
        state: { publicado: false },
        prompt: "Añade un filtro interactivo",
        history: [],
        maxPromptTokens: 100_000,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("el fixture no debe exceder el presupuesto");

      const sentSystem = result.messages[0];
      expect(sentSystem).toEqual({ role: "system", content: result.systemPrompt });
      // El JavaScript es de la plataforma: desde el paso 7 de 2.5 va en el
      // manual (/AGENTS.md) que el arnés adjunta detrás del system. Lo que el
      // modelo lee son los dos, así que lo que NO debe decir se mira en ambos.
      const manual = result.messages[1];
      expect(manual.role).toBe("user");
      expect(esAdjuntoDelManual(manual.content)).toBe(true);
      // F4: el «antes de tu propio <script>» de las librerías se mudó a /.openlen/docs;
      // lo que se mira es que el manual adjunto ofrezca el JavaScript.
      expect(manual.content).toContain("You can write the page's JavaScript");
      const loQueLee = `${sentSystem.content}\n${manual.content}`;
      // POR SUSTANCIA, NO POR ENCABEZADO. Esto afirmaba
      // `INTERACTIVIDAD — la escribes TÚ`, que es el TÍTULO de la cláusula
      // `conductas` — la que sustituye un bloque que el contrato mínimo ya no
      // tiene. Al cablear el mínimo aquí (2026-09-01) ese encabezado desaparece
      // y la sustancia se queda, que es lo que importa: que el modelo sepa que
      // su JavaScript sobrevive y que tiene que escribir las DOS mitades.
      // Sin «usa `addEventListener`, no `onclick`» desde el 2026-09-29: el
      // editor ya no borra los `on*` (lib/publish/el-on-del-modelo.test.ts).
      expect(loQueLee).not.toContain("addEventListener");
      // «LAS DOS MITADES» se movió al diagnóstico `clase-sin-estilo` el
      // 2026-09-29 (ver prompts-superficies.test.ts): ya no va en el prompt.
      expect(loQueLee).not.toContain("BOTH HALVES");
      expect(loQueLee).not.toContain("data-ol-sticky");

      // Len 2.0: el JavaScript ya no tiene herramienta propia (`editar_runtime`
      // pedía «el código COMPLETO»); se edita como cualquier trozo del fichero,
      // con Edit. Lo que el modelo lee es el system más las descripciones.
      const descripciones = buildFunctionDeclarations()
        .map((declaration) => String((declaration as { description?: unknown }).description ?? ""))
        .join("\n");
      const inputEfectivo = `${loQueLee}\n${descripciones}`;
      expect(inputEfectivo).not.toContain("CONDUCTA (data-ol-calc y las demás)");
      for (const marcador of MARCADORES_DE_CONDUCTAS) {
        expect(inputEfectivo, `quedó el marcador declarativo ${marcador}`).not.toContain(marcador);
      }
      expect(inputEfectivo).not.toContain("código COMPLETO");
      expect(inputEfectivo).not.toContain("prueba_js");
    } finally {
      if (previoDocOps === undefined) delete process.env.OPENLEN_DOC_OPS;
      else process.env.OPENLEN_DOC_OPS = previoDocOps;
    }
  });

  // ─── EL TURNO DE ASSISTANT FABRICADO (el sobre, tarea 1) ────────────────
  //
  // El último mensaje de assistant que veía el modelo antes de generar era
  // `Entendido. Tengo el estado y el documento. ¿Qué hacemos?` — prosa
  // charlatana, acabada en pregunta, que no llama a ninguna herramienta. En la
  // posición de más peso del turno, eso es un one-shot de la conducta
  // equivocada: le enseñábamos a contestar en vez de actuar.
  //
  // MATIZ: fabricar turnos de assistant no es el pecado. OpenCode también lo
  // hace (`prompt.ts:1279-1282` inyecta MAX_STEPS_PROMPT; `transform.ts:285-296`
  // inyecta "Done." para Mistral). Lo que nunca fabrica es uno que DEMUESTRE
  // charla en lugar de acción. El defecto no es fabricar: es qué se fabrica.
  it("no fabrica ningún turno de assistant cuando no hay historial", () => {
    const result = buildAgentMessages({
      state: { publicado: false },
      prompt: "Añade un filtro interactivo",
      history: [],
      maxPromptTokens: 100_000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("el fixture no debe exceder el presupuesto");

    expect(result.messages.some((m) => m.role === "assistant")).toBe(false);
  });

  // EL MENSAJE DEL DUEÑO VA SOLO, Y EL ÚLTIMO, como en DeepSeek (su contexto
  // de entorno es OTRO mensaje: `agent.ts`, `runtimeContext.project`) y en
  // Claude Code. Antes iba pegado detrás del contexto, todo en inglés, con
  // «WHAT THE USER ASKS YOU NOW:» en medio, y en el primer turno de un proyecto
  // —sin historia en su idioma— Len empezaba a narrar en inglés a un dueño que
  // escribía en español (ensayo de caja de crear-es-len, 06/10). El contexto va
  // justo antes; la petición sigue pegada al punto de generación.
  it("la petición del dueño es el último mensaje, sola; el contexto, el de antes", () => {
    const result = buildAgentMessages({
      state: { publicado: false },
      prompt: "Añade un filtro interactivo",
      history: [],
      maxPromptTokens: 100_000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("el fixture no debe exceder el presupuesto");

    const ultimo = result.messages[result.messages.length - 1];
    expect(ultimo).toEqual({ role: "user", content: "Añade un filtro interactivo" });
    const contexto = result.messages[result.messages.length - 2];
    expect(contexto.role).toBe("user");
    expect(contexto.content).toBe(result.contextBlock);
    // Los mensajes de usuario: el manual, el contexto y la petición.
    const usuario = result.messages.filter((m) => m.role === "user");
    expect(usuario).toHaveLength(3);
    expect(esAdjuntoDelManual(usuario[0].content)).toBe(true);
    expect(usuario[0].content).not.toContain(result.contextBlock);
  });

  // EL MANUAL DE LA PLATAFORMA (/AGENTS.md, paso 7 de 2.5): justo detrás del
  // system y ANTES del historial, como Claude Code sus ficheros de
  // instrucciones. Así no cambia entre peticiones y se lee de caché; el
  // contexto, que sí cambia, sigue en el último mensaje.
  it("adjunta el manual detrás del system, igual en cada petición", () => {
    const pedir = (prompt: string, history: MensajeDelHistorial[]) =>
      buildAgentMessages({ state: { publicado: false }, prompt, history, maxPromptTokens: 100_000 });
    const a = pedir("Añade un filtro", []);
    const b = pedir("Ahora ponlo en dos columnas", [
      { role: "user", content: "Añade un filtro" },
      { role: "assistant", content: "Filtro añadido." },
    ]);
    if (!a.ok || !b.ok) throw new Error("el fixture no debe exceder el presupuesto");
    expect(a.messages[1]).toEqual(b.messages[1]);
    expect(a.messages[1].content).toContain("/AGENTS.md (the platform manual, managed by OpenLen; read-only):");
    expect(a.messages[1].content).toContain("THE BACKEND (Supabase)");
    expect(a.systemPrompt).not.toContain("THE BACKEND (Supabase)");
  });

  // El historial conserva su orden y sigue estando ANTES de la petición nueva.
  it("mantiene el historial entre el system y el mensaje del turno", () => {
    const result = buildAgentMessages({
      state: { publicado: false },
      prompt: "Ahora ponlo en dos columnas",
      history: [
        { role: "user", content: "Añade un filtro" },
        { role: "assistant", content: "Filtro añadido." },
      ],
      maxPromptTokens: 100_000,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("el fixture no debe exceder el presupuesto");

    // system, el manual, el historial, el contexto y la petición.
    expect(result.messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "user",
      "assistant",
      "user",
      "user",
    ]);
    expect(esAdjuntoDelManual(result.messages[1].content)).toBe(true);
    expect(result.messages[2].content).toBe("Añade un filtro");
    expect(result.messages[3].content).toBe("Filtro añadido.");
    expect(result.messages[4].content).toBe(result.contextBlock);
    expect(result.messages[5].content).toBe("Ahora ponlo en dos columnas");
  });
});

// ─── LA RUTA YA NO LE MANDA EL DOCUMENTO ─────────────────────────────────────
//
// Len 2.0 (plans/len-2/ficheros-plan.md, T8c): la vista recortada por pin, el
// plano B del índice y el documento etiquetado eran tres formas de meterle el
// HTML con ids en el contexto. Con Read, Grep y Glob lo lee él, entero o por
// trozos, como Claude Code. Estas guardas leen la ruta de verdad: si alguien
// vuelve a colar el documento, saltan.
describe("la ruta del Agente no le manda el documento al modelo", () => {
  const src = readFileSync(path.join(process.cwd(), "app/api/agent/route.ts"), "utf8");

  it("ni recorte por pin, ni índice, ni documento etiquetado", () => {
    expect(src).not.toContain("buildScopedView");
    expect(src).not.toContain("buildOutline");
    expect(src).not.toContain("soloIndice");
    expect(src).not.toContain("entroACiegas");
  });

  it("lo que el dueño señaló viaja como selección de líneas de un fichero", () => {
    const ctx = src.slice(src.indexOf("const argsDelTurno = {"));
    const cuerpo = ctx.slice(0, ctx.indexOf("maxPromptTokens"));
    expect(cuerpo).toContain("seleccion");
    expect(cuerpo).not.toContain("taggedHtml");
    expect(src).toContain("seleccionDelLienzo(");
  });
});

// ─── LOS AVISOS, PEGADOS AL PUNTO DE GENERACIÓN (el sobre, tarea 4) ─────────
//
// Los avisos POR TURNO —«tu turno anterior no llamó a ninguna herramienta»,
// «esto ya se sabe roto en esta página»— vivían al PRINCIPIO del bloque de
// contexto: por delante del documento, del estado y del brief, o sea a unos
// 35.000 caracteres del punto donde el modelo empieza a generar. Un aviso
// sobre el turno que acaba de pasar, enterrado detrás de todo el documento.
//
// OpenCode los cuelga como parte sintética del ÚLTIMO mensaje de usuario
// (`reminders.ts:28-35`) y los reaplica en cada step del bucle
// (`prompt.ts:1180-1184`), y sus prompts base avisan de que esos bloques
// existen y mandan (`default.txt:78`). Aquí van al final del mismo mensaje que
// lleva la petición, detrás de las palabras del usuario, y marcados para que
// no se confundan con ellas.
describe("los avisos del turno van al final, no enterrados", () => {
  const base = {
    state: { publicado: false },
    prompt: "Ponme el titular en azul",
    history: [] as { role: "user" | "assistant"; content: string }[],
    maxPromptTokens: 100_000,
  };
  const ultimo = (r: ReturnType<typeof buildAgentMessages>) => {
    if (!r.ok) throw new Error("el fixture no debe exceder el presupuesto");
    return r.messages[r.messages.length - 1].content;
  };

  // ⚰️ El aviso de turno mudo («your previous turn did NOT call any tool») se
  // retiró el 2026-10-17; los avisos que quedan son lo ya sabido roto y la lista.
  const roto = {
    degradaciones: [{ code: "broken_controls", detail: ["el botón de reservar no hace nada"] }],
  };

  it("lo que ya se sabe roto va DESPUÉS de la petición del usuario", () => {
    const c = ultimo(buildAgentMessages({
      ...base,
      degradaciones: [
        { code: "broken_controls", detail: ['el botón data-ol-filter="tacos" no tiene rejilla que filtrar'] },
      ],
    }));
    expect(c).toContain("WHAT IS ALREADY KNOWN TO BE BROKEN");
    expect(c).toContain("data-ol-filter");
    expect(c.indexOf("Ponme el titular en azul")).toBeLessThan(c.indexOf("WHAT IS ALREADY KNOWN TO BE BROKEN"));
  });

  it("y se devuelven aparte, para guardarlos con el turno (el historial los repone)", () => {
    const r = buildAgentMessages({ ...base, ...roto });
    if (!r.ok) throw new Error("el fixture no debe exceder el presupuesto");
    expect(r.avisos).toContain("WHAT IS ALREADY KNOWN TO BE BROKEN");
    expect(ultimo(r).endsWith(r.avisos)).toBe(true);
    const sin = buildAgentMessages(base);
    expect(sin.ok && sin.avisos).toBe("");
  });

  it("van MARCADOS: el usuario no escribió eso", () => {
    // Sin la marca, el modelo los lee como parte de la petición y contesta al
    // aviso en vez de al usuario.
    const c = ultimo(buildAgentMessages({ ...base, ...roto }));
    expect(c).toContain("SYSTEM (the user did NOT write this)");
    expect(c.indexOf("SYSTEM (the user did NOT write this)")).toBeGreaterThan(
      c.indexOf("Ponme el titular en azul"),
    );
  });

  it("y ya no viajan enterrados delante del contexto", () => {
    const c = ultimo(buildAgentMessages({ ...base, ...roto }));
    // Si el aviso está antes que el ESTADO, es que sigue donde estaba.
    expect(c.indexOf("PROJECT STATE")).toBeLessThan(c.indexOf("WHAT IS ALREADY KNOWN TO BE BROKEN"));
  });

  it("sin avisos, el mensaje sigue acabando en las palabras del usuario", () => {
    // El invariante que dejó la tarea 1: una capacidad que no se usa no cuesta
    // un byte, y el turno limpio queda byte a byte como estaba.
    const c = ultimo(buildAgentMessages(base));
    expect(c.endsWith("Ponme el titular en azul")).toBe(true);
    expect(c).not.toContain("SYSTEM (the user did NOT write this)");
  });

  it("el contexto ya no los lleva dentro", () => {
    const ctx = buildAgentContext({
      state: {},
      degradaciones: [{ code: "broken_controls", detail: ["algo"] }],
      now: new Date("2026-09-03T12:00:00Z"),
    });
    expect(ctx).not.toContain("WHAT IS ALREADY KNOWN TO BE BROKEN");
  });
});

// ⚰️ «la referencia por URL» (26/10): el bloque `<visual-direction>` se fue con
// la ficha de una URL; la ruta lo prueba (un cliente viejo que aún lo mande).

describe("el chat del equipo en el contexto", () => {
  it("🔴 la regla del equipo sólo con miembros; sin ella el contexto es el de siempre", () => {
    const base = { state: {}, now: new Date(Date.UTC(2026, 9, 7)) };
    expect(buildAgentContext(base)).toBe(buildAgentContext({ ...base, equipo: false }));
    expect(buildAgentContext({ ...base, equipo: true }).startsWith("THIS PROJECT IS SHARED.")).toBe(true);
  });
});

// LEN.md (plans/len-md): lo del PROYECTO es un mensaje duradero, como DeepSeek
// (lib/agent/memory/memory-messages.ts), justo antes del contexto del turno; lo
// PERSONAL va dentro del contexto, con su ruta, porque la conversación es compartida.
describe("LEN.md en los mensajes del turno", () => {
  it("el mensaje de memoria va antes del contexto; lo personal, dentro del contexto con su ruta", () => {
    const r = buildAgentMessages({
      state: {},
      prompt: "hola",
      history: [],
      maxPromptTokens: 60_000,
      userMemory: "Háblame de tú",
      memoryMessage: "<system-reminder>\nM\n</system-reminder>\n",
    });
    if (!r.ok) throw new Error("no cupo");
    const contenidos = r.messages.map((m) => String(m.content));
    const iMem = contenidos.indexOf("<system-reminder>\nM\n</system-reminder>\n");
    expect(iMem).toBeGreaterThan(1);
    expect(contenidos[iMem + 1]).toBe(r.contextBlock);
    expect(r.contextBlock).toMatch(/\/home\/user\/\.len\/LEN\.md/);
    expect(r.contextBlock).not.toMatch(/PROJECT BRIEF/);
  });

  it("sin mensaje de memoria, el array es el de siempre", () => {
    const r = buildAgentMessages({ state: {}, prompt: "hola", history: [], maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.messages.map((m) => m.role)).toEqual(["system", "user", "user", "user"]);
  });
});

describe("the git status block in the turn's context", () => {
  const STATE = { ficheros: ["/index.html"] };
  it("goes after the change log, as given; absent ⇒ the context is byte-identical", () => {
    const without = buildAgentContext({ state: STATE, now: new Date(0) });
    const withBlock = buildAgentContext({ state: STATE, now: new Date(0), gitStatus: "This is the git status at the start of this turn." });
    expect(withBlock).toBe(`${without}This is the git status at the start of this turn.\n\n`);
    expect(gitStatusBlock(null)).toBe("");
  });
});

describe("avisosDelTurno — la lista de progreso (spec local 2026-10-15)", () => {
  it("con la línea de la lista, la añade marcada como del sistema", () => {
    const a = avisosDelTurno({ todoRestore: "Your task list from earlier…\n1. [pending] Galería" });
    expect(a).toContain("SYSTEM (the user did NOT write this):");
    expect(a).toContain("1. [pending] Galería");
  });

  it("BRAZO DE CONTROL: sin línea y sin nada más, no hay avisos", () => {
    expect(avisosDelTurno({})).toBe("");
  });
});

// «CREAR» CARDS (spec local 2026-11-04-herramientas-hechas-por-len, §4.10): what changed on Len's cards since he last
// heard reaches his next request, behind the person's words, marked as the system's — never a turn of its own.
describe("avisosDelTurno — the status of Len's «Crear» cards", () => {
  const status = 'Latest status of action cards from user actions and background work.\n\n[{"action":"create_tool"}]';

  it("goes in the system's notices", () => {
    const a = avisosDelTurno({ toolCardStatus: status });
    expect(a).toContain("SYSTEM (the user did NOT write this):");
    expect(a).toContain('[{"action":"create_tool"}]');
  });

  it("reaches the turn's last message, after the person's words", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, toolCardStatus: status });
    const last = r.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect(last.content.indexOf("hola")).toBeLessThan(last.content.indexOf("Latest status of action cards"));
  });

  it("without it, the message is byte for byte as before", () => {
    const base = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000 });
    const none = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000, toolCardStatus: null });
    expect(none.messages).toEqual(base.messages);
  });
});

// LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1, §5.2): las escenas reales
// arman sus turnos con `assembleTurnMessages`; tiene que ser el MISMO orden.
describe("assembleTurnMessages", () => {
  it("buildAgentMessages assembles through assembleTurnMessages (same output as before)", () => {
    const history: MensajeDelHistorial[] = [
      { role: "user", content: "antes", opensTurn: true },
      { role: "assistant", content: "hecho" },
    ];
    const r = buildAgentMessages({ state: {}, history, prompt: "hola", memoryMessage: "MEMORIA", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.messages.map((m) => m.content)).toEqual([r.systemPrompt, r.messages[1]!.content, "antes", "hecho", "MEMORIA", r.contextBlock, `hola${r.avisos}`]);
    expect(
      assembleTurnMessages({
        systemPrompt: r.systemPrompt,
        manual: r.messages[1]!.content,
        history,
        memoryMessage: "MEMORIA",
        contextBlock: r.contextBlock,
        prompt: `hola${r.avisos}`,
      }),
    ).toEqual(r.messages);
  });

  // SKILLS (spec local 2026-10-26-len-skills, §4.3): the catalog is its own durable message, after
  // the memory and before the context, as DeepSeek injects it; the speaker's own skills ride the context.
  it("the skill catalog goes after the memory, before the context", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", memoryMessage: "MEMORIA", skillCatalogMessage: "CATALOGO", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.messages.map((m) => m.content)).toEqual([r.systemPrompt, r.messages[1]!.content, "MEMORIA", "CATALOGO", r.contextBlock, `hola${r.avisos}`]);
  });

  it("the speaker's own skills go at the end of the context", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", personalSkills: "<system-reminder>\nMIAS\n</system-reminder>\n", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.contextBlock.endsWith("<system-reminder>\nMIAS\n</system-reminder>\n")).toBe(true);
  });

  it("context carries the connectors block after personal skills (spec local 2026-11-06-conectores-mcp §5.5)", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", personalSkills: "SKILLS\n", connectors: "<system-reminder>\nSERVERS\n</system-reminder>\n", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.contextBlock.endsWith("SKILLS\n<system-reminder>\nSERVERS\n</system-reminder>\n")).toBe(true);
    const without = buildAgentMessages({ state: {}, history: [], prompt: "hola", personalSkills: "SKILLS\n", maxPromptTokens: 60_000 });
    if (!without.ok) throw new Error("no cupo");
    expect(without.contextBlock.endsWith("SKILLS\n")).toBe(true);
  });

  it("🔴 the next turn rebuilds the catalog in its place, byte for byte", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", memoryMessage: "MEMORIA", skillCatalogMessage: "CATALOGO", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    const rehecho = historialDesdeLaBase([
      {
        userText: "hola",
        assistantReasoning: "",
        transcript: { mensajes: [], leidos: [], memoria: "MEMORIA", skills: "CATALOGO", contexto: r.contextBlock, ...(r.avisos ? { avisos: r.avisos } : {}) },
      },
    ]);
    expect(rehecho.map((m) => m.content)).toEqual(r.messages.slice(2).map((m) => m.content));
  });

  // 🔴 La escena «photo-turn»: el turno con foto mandaba tu mensaje sin la nota
  // y el historial lo reconstruía con ella; el turno siguiente pagaba el de la
  // foto entero sin caché.
  it("🔴 a photo turn sends your message exactly as the next turn's history rebuilds it", () => {
    const foto = { url: "https://uploads.openlen.com/p/foto.webp", alt: "portada" };
    const r = buildAgentMessages({ state: {}, history: [], prompt: "pon esta foto", attachedImages: [{ ...foto, visible: true }], maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    const pixeles = { mimeType: "image/webp", dataBase64: "AAAA" };
    const [rehecho] = historialDesdeLaBase(
      [{ userText: "pon esta foto", assistantReasoning: "", transcript: { mensajes: [], leidos: [], ...(r.avisos ? { avisos: r.avisos } : {}) }, attachedImage: foto }],
      undefined,
      new Map([[foto.url, pixeles]]),
    );
    expect(r.messages.at(-1)!.content).toBe(rehecho!.content);
    expect(r.messages.at(-1)!.content).toContain(`[Attached photo: ${foto.url} — «portada»]`);
  });

  // A PDF (26/10): the same rule as the photo — the note this turn sends is the
  // one the next turn's history rebuilds, or that turn pays it all uncached.
  it("🔴 a PDF turn sends your message exactly as the next turn's history rebuilds it", () => {
    const file = { url: "https://uploads.openlen.com/uploads/p1/abc123.pdf", name: "menu.pdf", size: 2048 };
    const r = buildAgentMessages({ state: {}, history: [], prompt: "pon mi menú", attachedFiles: [file], maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    const [rehecho] = historialDesdeLaBase(
      [{ userText: "pon mi menú", assistantReasoning: "", transcript: { mensajes: [], leidos: [], ...(r.avisos ? { avisos: r.avisos } : {}) }, attachedFiles: [file] }],
      undefined,
      new Map(),
    );
    expect(r.messages.at(-1)!.content).toBe(rehecho!.content);
    expect(r.messages.at(-1)!.content).toContain("[Attached file: /.openlen/attachments/abc123/menu.pdf (PDF, 2KB)]");
  });

  it("BRAZO DE CONTROL: without a photo the message is the prompt and its notices, byte for byte", () => {
    const r = buildAgentMessages({ state: {}, history: [], prompt: "hola", maxPromptTokens: 60_000 });
    if (!r.ok) throw new Error("no cupo");
    expect(r.messages.at(-1)!.content).toBe(`hola${r.avisos}`);
  });
});

// THE CHAT'S «@» (spec local 2026-10-27, §6.8): one IDE-selection block per
// element mention, in message order, and a mentioned file as Read shows it.
describe("the «@» mentions in the context", () => {
  it("one selection block per mention, each with the line it already had", () => {
    const s = buildAgentContext({
      state: {},
      selecciones: [
        { ruta: "/index.html", desde: 4, hasta: 4, contenido: "<h1>Pan</h1>" },
        { ruta: "/contacto/index.html", desde: 9, hasta: 10, contenido: "<a>\n  Ir</a>" },
      ],
    });
    expect(s.match(/<system-reminder>/g)).toHaveLength(2);
    expect(s.match(/It may or may not matter for what you are doing now\./g)).toHaveLength(2);
    expect(s.indexOf("lines 4-4 of /index.html")).toBeLessThan(s.indexOf("lines 9-10 of /contacto/index.html"));
  });

  it("a single legacy selection reads exactly as before", () => {
    const sel = { ruta: "/index.html", desde: 4, hasta: 4, contenido: "<h1>Pan</h1>" };
    expect(buildAgentContext({ state: {}, selecciones: [sel] })).toBe(buildAgentContext({ state: {}, seleccion: sel }));
  });

  it("a mentioned file comes numbered like Read, from line 1", () => {
    const s = buildAgentContext({ state: {}, mentionedFiles: [{ ruta: "/LEN.md", contenido: "Tono cercano.\nSin precios." }] });
    expect(s).toContain("/LEN.md");
    expect(s).toMatch(/1\tTono cercano\.\n\s*2\tSin precios\./);
  });
});

describe("the «@» mentioned files keep Read's limits", () => {
  it("a file past Read's size limit is not attached, Len is told to read it in parts", () => {
    const huge = "x".repeat(300_000);
    const s = buildAgentContext({ state: {}, mentionedFiles: [{ ruta: "/big.html", contenido: huge }] });
    expect(s.length).toBeLessThan(5_000);
    expect(s).toContain("/big.html");
    expect(s).toMatch(/offset and limit/);
  });

  it("all the mentioned files together stay within one Read's token budget", () => {
    const fifteenK = Array.from({ length: 1500 }, (_, i) => `line ${i} ${"y".repeat(30)}`).join("\n");
    const s = buildAgentContext({
      state: {},
      mentionedFiles: [
        { ruta: "/a.md", contenido: fifteenK },
        { ruta: "/b.md", contenido: fifteenK },
      ],
    });
    expect(s).toContain("1\tline 0");
    expect(s.match(/\tline 0 /g)).toHaveLength(1);
    expect(s).toMatch(/\/b\.md[\s\S]*offset and limit/);
  });
});

describe("a mentioned file that does not exist", () => {
  it("reaches Len with Read's own words, not silence", () => {
    const s = buildAgentContext({ state: {}, mentionedFiles: [{ ruta: "/nada.md", contenido: "", missing: "There is no file at /nada.md. Paths start at the site root, /." }] });
    expect(s).toContain("The user mentioned /nada.md");
    expect(s).toContain("There is no file at /nada.md.");
  });
});

describe("a selection with a note", () => {
  it("adds the note after the selected lines", () => {
    const s = buildAgentContext({ state: {}, selecciones: [{ ruta: "/src/App.tsx", desde: 4, hasta: 4, contenido: "<li>x</li>", nota: "On the canvas it repeats 12 times, on screen #/ventas." }] });
    expect(s).toMatch(/<li>x<\/li>\nOn the canvas it repeats 12 times, on screen #\/ventas\./);
  });
});
