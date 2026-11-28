import { archivosDelHistorial, tipoArchivo, type ArchivoAdjunto } from "./chat/archivos";
// SÓLO DEV: un cliente de mentira con datos fijos, para revisar las pantallas
// en el navegador sin entrar, sin servidor y sin gastar (`?muestra=1`). Nunca
// se empaqueta: main.tsx sólo lo usa con `import.meta.env.DEV`.
// Pieza 2: una conversación de varios días y un turno de mentira que «trabaja»
// (eventos con esperas, como el de verdad) y se guarda al acabar.
import type { ClienteDeOpenLen } from "@/components/llamada/cliente";
import type { StoredChatTurn } from "@/lib/projects/types";
import type { DatosEquipo, AccionEquipo } from "./equipo/tipos";

/** Multiplica las esperas del turno de mentira; las pruebas lo ponen a 0. */
export const RITMO = { x: 1 };

const HORA = 3_600_000;
const FOTO =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="360" height="264"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#FFB86B"/><stop offset="1" stop-color="#E8560A"/></linearGradient></defs><rect width="360" height="264" fill="url(#g)"/><circle cx="180" cy="132" r="60" fill="#FFE4CC"/></svg>');

// «Entregado» y «Tareas» de la muestra: un PDF hecho aquí (texto pequeño y rayas finas, para ver si el zoom
// lo dibuja nítido) que Len entregó en el primer turno y otra vez en la última ejecución de una tarea.
// `?tareasFallan` hace que pausar y borrar fallen, para ver el aviso.
function pdfDeMuestra(): Uint8Array {
  const rayas = Array.from({ length: 60 }, (_, i) => `${40 + i * 8.5} 300 m ${40 + i * 8.5} 700 l`).join(" ");
  const letra = Array.from({ length: 30 }, (_, i) => `BT /F1 6 Tf 40 ${280 - i * 8} Td (Linea ${i + 1}: la letra pequena se lee nitida con zoom.) Tj ET`).join("\n");
  const contenido = `BT /F1 28 Tf 40 740 Td (Menu de otono) Tj ET\n0.3 w ${rayas} S\n${letra}`;
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${contenido.length} >>\nstream\n${contenido}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const posiciones = objetos.map((o, i) => {
    const en = pdf.length;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return en;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posiciones.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
const PDF = pdfDeMuestra();
const ENTREGA = { name: "menu-otono.pdf", url: "/api/projects/m1/deliveries/t1/ab12cd34-menu-otono.pdf", size: PDF.byteLength, description: "El menú para imprimir" };
const tareasFallan = () => new URLSearchParams(location.search).has("tareasFallan");
let tareaEnPausa = false;
const tareasDeMuestra = () => ({
  needsYou: [],
  working: [],
  scheduled: [{
    id: "s1", kind: "weekly", title: "Menú de la semana", prompt: "Haz el PDF del menú", scheduledAt: new Date(Date.now() + 3 * 24 * HORA).toISOString(),
    scheduledAtLocal: "", state: "scheduled", time: "09:00:00.000", timeZone: "America/Mexico_City", weekdays: [1], deliveryMode: "session",
    projectId: "m1", projectTitle: "Panadería Luna", recurring: true, ...(tareaEnPausa ? { paused: true } : {}),
    lastRun: { at: new Date(Date.now() - 2 * 24 * HORA).toISOString(), outcome: "done", reason: null, files: [{ ...ENTREGA, previewUrl: null }] },
  }],
  resolved: [{ kind: "run", projectId: "m1", projectTitle: "Panadería Luna", text: "Menú de la semana", at: new Date(Date.now() - 2 * 24 * HORA).toISOString(), open: "chat", outcome: "done" }],
});

const PROYECTOS = [{ id: "m1", title: "Panadería Luna", subdomain: "panaderia-luna", publishedAt: "2026-09-29T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" }];
// Len móvil is her app (spec local 2026-11-16-movil-es-tu-asistente): blue, so the sample shows the app taking her color.
const ASISTENTE_DE_MUESTRA = { id: "am1", name: "Lucía", slug: "lucia", look: { v: 1, shape: "drop", color: "#3b82f6", eyes: "oval", eyewear: "none", accessory: "none" } as const, color: "#3b82f6", tone: "friendly" as const, projectId: "m1", projectIds: ["m1"] };
const HISTORIAL: StoredChatTurn[] = [
  { id: "t1", userText: "Hazme una página para mi panadería", assistantReasoning: "¡Ya quedó tu página!\n\nLe puse tus panes, un formulario para encargar pasteles y cómo llegar.", status: "applied", appliedAt: Date.now() - 26 * HORA,
    actions: [{ tool: "present", status: "done", summary: "menu-otono.pdf", delivered: [ENTREGA] }] },
  { id: "t2", userText: "Pon esta foto en la portada", attachedImage: { url: FOTO }, assistantReasoning: "Puse tu foto en la portada, grande y con el nombre encima.", status: "applied", appliedAt: Date.now() - 2 * HORA },
  { id: "t3", userText: "¿Cómo va?", assistantReasoning: "Esta semana entraron 312 personas.\n\n6 de cada 10 llegan de Instagram.", status: "applied", noDocChange: true, appliedAt: Date.now() - HORA },
];
const VISITAS = { vistas: 312, personas: 241, hoy: 27, porDia: [31, 38, 44, 71, 52, 48, 27].map((v, i) => ({ dia: `2026-09-${23 + i}`, vistas: v })), origen: { origen: "Instagram", deCadaDiez: 6 } };
const pagina = (antes: boolean) => `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#fff9ed;color:#392518;font:16px Georgia,serif}header{padding:22px;border-bottom:1px solid #d5b990;display:flex;justify-content:space-between;font:12px system-ui}main{padding:45px 26px}small{font:11px system-ui;letter-spacing:.2em;text-transform:uppercase}h1{font-size:49px;line-height:1.05;font-weight:400;margin:18px 0}p{line-height:1.6}figure{margin:26px 0;border-radius:80px 80px 10px 10px;background:#dcb57c;padding:50px 20px;text-align:center;font-size:80px}button{background:#573723;color:#fff;border:0;padding:14px 22px;border-radius:25px;font:13px system-ui}.nota{background:#e5eccf;padding:16px;border-radius:12px}</style><header><b>LUNA · PANADERÍA</b><span>Desde 1998</span></header><main><small>Hecho aquí, cada mañana</small><h1>${antes ? "El pan de cada día." : "Un buen día empieza con pan."}</h1><p>Pan de masa madre, café recién hecho y algo dulce para compartir.</p><figure aria-label="Pan artesanal">🥐</figure>${antes ? "" : '<p class="nota">También por la tarde · de 17:00 a 20:00</p>'}<button>Encargar para mañana ↗</button><p style="font:11px system-ui;opacity:.55;margin-top:35px">Muestra de Len · datos de ejemplo</p></main></html>`;
let objetivo: StoredChatTurn["goal"] | undefined;
let actualizado = false;
const equipoMuestra: DatosEquipo = {
  yo: "ana", rol: "dueno", puedeLen: true,
  personas: [{ userId: "ana", nombre: "Ana", rol: "dueno" }, { userId: "luis", nombre: "Luis Pérez", rol: "editor" }],
  mensajes: [{ id: "eq-m1", autorId: "luis", autor: "Luis Pérez", texto: "@Ana ya revisé el horario. ¿Te parece si añadimos los sábados?", fecha: Date.now() - HORA, fotos: [] }],
  hilos: [{ id: "eq-h1", ruta: "/index.html", linea: 24, codigo: '<h2 class="horario">De lunes a viernes, de 8:00 a 20:00</h2>', estado: "abierto", creadoPor: "luis", createdAt: new Date(Date.now() - HORA).toISOString(), sinVer: 1,
    mensajes: [{ id: "eq-r1", autorId: "luis", autor: "Luis Pérez", texto: "@Ana ¿abrimos también el sábado por la mañana?", filaId: null, createdAt: new Date(Date.now() - HORA).toISOString() }] }],
};

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms * RITMO.x));

/** Lo que le escribes al turno que corre; va a su fila con «↳», como en el servidor. */
let correcciones: string[] = [];

function turnoDeMentira(prompt: string, foto?: string, turnId?: string, goal?: "create" | "resume", archivos: readonly ArchivoAdjunto[] = []): Response {
  // Con una foto, Len pregunta dónde la pone antes de ponerla (Jesús, 01/10):
  // mira la página, pregunta, y no la cambia.
  const dicho = foto
    ? "¡Buena foto! Puede ir en la portada, en lugar de la que hay, o en «Visítanos», junto al mapa.\n\n¿Dónde la pongo?"
    : `Listo: ${prompt.charAt(0).toLowerCase()}${prompt.slice(1, 80)}.\n\nYa lo ves en tu página.`;
  const eventos: [string, unknown, number][] = foto
    ? [
        ["turno", { turnoId: "muestra-vivo" }, 60],
        ["action", { tool: "Read", status: "running", summary: "" }, 900],
        ["action", { tool: "view_page", status: "running", summary: "" }, 1200],
        ["text", { text: dicho }, 500],
        ["action", { tool: "preguntar", status: "done", summary: "" }, 50],
        ["done", { turns: 1, toolCalls: 3 }, 100],
      ]
    : [
        ["turno", { turnoId: "muestra-vivo" }, 60],
        ["action", { tool: "Read", status: "running", summary: "" }, 500],
        ["action", { tool: "Edit", status: "running", summary: "" }, 1300],
        ["html", { html: "", page: null }, 300],
        ["action", { tool: "view_page", status: "running", summary: "" }, 1300],
        ["text", { text: dicho.slice(0, 20) }, 500],
        ["text", { text: dicho.slice(20) }, 250],
        ["done", { turns: 1, toolCalls: 3 }, 100],
      ];
  const enc = new TextEncoder();
  const cuerpo = new ReadableStream<Uint8Array>({
    async start(c) {
      for (const [nombre, datos, ms] of eventos) {
        await espera(ms);
        c.enqueue(enc.encode(`event: ${nombre}\ndata: ${JSON.stringify(datos)}\n\n`));
      }
      HISTORIAL.push({
        // Como el servidor: la fila lleva el id que mandó la app.
        id: turnId ?? `t${HISTORIAL.length + 1}`,
        // Como el servidor: lo que se le mandó a Len es tu mensaje (con la foto sola, lo que la app le pidió de tu parte).
        userText: [prompt, ...correcciones.map((c) => `↳ ${c}`)].join("\n"),
        ...(foto ? { attachedImage: { url: foto }, noDocChange: true, actions: [{ tool: "preguntar", status: "done" as const, summary: "" }] } : {}),
        ...(archivos.length ? {attachedFiles: [...archivos]} : {}),
        assistantReasoning: dicho,
        status: "applied",
        appliedAt: Date.now(),
      });
      correcciones = [];
      if (goal) objetivo = { id: "objetivo-muestra", revision: 1, objective: prompt, phase: "paused", maxGoalRounds: 5, roundsStarted: 1, activation: "disarmed" };
      actualizado = true;
      c.close();
    },
  });
  return new Response(cuerpo, { headers: { "content-type": "text/event-stream" } });
}

// HER CHAT IN THE SAMPLE: one request she already passed to Len (his row t2, done), and what you say to her next.
const SU_HISTORIAL: StoredChatTurn[] = [
  { id: "e1", userText: "Pon esta foto en la portada", assistantReasoning: "Se lo paso a Len.", status: "applied", noDocChange: true, appliedAt: Date.now() - 2 * HORA - 60_000,
    actions: [{ tool: "ask_len", status: "done", summary: "Pon esta foto en la portada", lenRequest: { filaId: "t2", projectId: "m1" } }] },
];

/** Her turn in the sample: she passes it to Len, and Len's card is done at once (his row is the page's last). */
function turnoDeElla(prompt: string, turnId?: string): Response {
  const filaDeLen = `len-${SU_HISTORIAL.length + 1}`;
  const accion = { tool: "ask_len", status: "done" as const, summary: prompt.slice(0, 80), lenRequest: { filaId: filaDeLen, projectId: "m1" } };
  const eventos: [string, unknown, number][] = [
    ["turno", { turnoId: "muestra-ella" }, 60],
    ["action", accion, 700],
    ["text", { text: "Se lo paso a Len." }, 300],
    ["done", { turns: 1, toolCalls: 1 }, 100],
  ];
  const enc = new TextEncoder();
  const cuerpo = new ReadableStream<Uint8Array>({
    async start(c) {
      for (const [nombre, datos, ms] of eventos) {
        await espera(ms);
        c.enqueue(enc.encode(`event: ${nombre}\ndata: ${JSON.stringify(datos)}\n\n`));
      }
      SU_HISTORIAL.push({ id: turnId ?? `e${SU_HISTORIAL.length + 1}`, userText: prompt, assistantReasoning: "Se lo paso a Len.", status: "applied", noDocChange: true, appliedAt: Date.now(), actions: [accion] });
      c.close();
    },
  });
  return new Response(cuerpo, { headers: { "content-type": "text/event-stream" } });
}

// Themes of OpenLen in the sample (28/11): two of the gallery, its real scenes, a pick kept in memory.
const escenasDeLaGaleria = import.meta.glob<string>("../../lib/themes/bundled/*.svg", { query: "?raw", import: "default" });
// Read lazily guarded: the sample's own test runs with no browser (no `location`).
let temaDeMuestra: string | null = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("tema")?.replace(/^bundled:/, "") ?? null;
const TEMAS_DE_MUESTRA = [
  { id: "duck-pond", window: "light" as const, title: "Duck Pond", tint: "#e8ecd9" },
  { id: "dither-dunes", window: "light" as const, title: "Dither Dunes", tint: "#f2e6d0", twin: "dither-dunes-night" },
  { id: "dither-dunes-night", window: "dark" as const, title: "Dither Dunes (night)", tint: "#1c1a2b", twin: "dither-dunes" },
];
const resueltoDeMuestra = (id: string) => {
  const x = TEMAS_DE_MUESTRA.find((t) => t.id === id)!;
  return { ref: `bundled:${x.id}`, window: x.window, ...(x.twin ? { twinRef: `bundled:${x.twin}` } : {}), sceneUrl: `/api/themes/scene?ref=bundled:${x.id}`, stillUrl: `/api/themes/scene?ref=bundled:${x.id}&still=1`, glass: { blur: 16, opacity: 0.6, tint: x.tint }, heavy: false, title: x.title };
};

export const clienteDeMuestra: ClienteDeOpenLen = {
  async pedir(ruta, init) {
    if (ruta.startsWith("/api/themes/scene")) {
      const id = new URL(ruta, location.origin).searchParams.get("ref")?.split(":")[1] ?? "";
      const cargar = escenasDeLaGaleria[`../../lib/themes/bundled/${id}.svg`];
      return cargar ? new Response(await cargar(), { headers: { "content-type": "image/svg+xml" } }) : new Response(null, { status: 404 });
    }
    if (ruta.startsWith("/api/themes")) {
      if (init?.method === "PUT") { temaDeMuestra = (JSON.parse(String(init.body)) as { themeRef: string | null }).themeRef?.split(":")[1] ?? null; return Response.json({ ok: true }); }
      const r = temaDeMuestra ? resueltoDeMuestra(temaDeMuestra) : null;
      const twin = r && "twinRef" in r && r.twinRef ? resueltoDeMuestra(r.twinRef.split(":")[1]!) : null;
      return Response.json({ applied: { project: null, everywhere: temaDeMuestra ? `bundled:${temaDeMuestra}` : null }, resolved: r, twin, available: TEMAS_DE_MUESTRA.map((x) => ({ ref: `bundled:${x.id}`, title: x.title, blurb: "", window: x.window, ...(x.twin ? { twinRef: `bundled:${x.twin}` } : {}), stillUrl: `/api/themes/scene?ref=bundled:${x.id}&still=1`, source: "bundled" })) });
    }
    if (ruta.startsWith("/api/movil/equipo")) {
      const params = new URLSearchParams(location.search);
      if (params.has("equipoSinServidor")) return new Response("Not found", { status: 404 });
      if (!init?.method || init.method === "GET") {
        const lector = params.has("equipoLector");
        return Response.json({ ...equipoMuestra, rol: lector ? "lector" : "dueno", puedeLen: !lector });
      }
      const b = JSON.parse(String(init.body ?? "{}")) as AccionEquipo & { projectId: string };
      if (b.accion !== "vistas" && params.has("equipoError")) return new Response(null, { status: 503 });
      if (b.accion === "mensaje") {
        const id = `eq-m-${Date.now()}`;
        equipoMuestra.mensajes.push({ id, autorId: "ana", autor: "Ana", texto: b.texto, fecha: Date.now(), fotos: [] });
        HISTORIAL.push({ id, tipo: "persona", autorId: "ana", autor: "Ana", userText: b.texto, assistantReasoning: "", status: "applied", appliedAt: Date.now() });
        return Response.json({ id });
      }
      if (b.accion === "respuesta") {
        const h = equipoMuestra.hilos.find(h => h.id === b.hiloId);
        if (!h) return Response.json({ error: "not_found" }, { status: 404 });
        h.estado = "abierto";
        h.mensajes.push({ id: `eq-r-${Date.now()}`, autorId: "ana", autor: "Ana", texto: b.texto, filaId: null, createdAt: new Date().toISOString() });
      }
      if (b.accion === "estado") { const h = equipoMuestra.hilos.find(h => h.id === b.hiloId); if (h) h.estado = b.estado; }
      if (b.accion === "vistas") equipoMuestra.hilos.forEach(h => { if (b.hilos?.includes(h.id)) h.sinVer = 0; });
      return Response.json({ ok: true });
    }
    // The person's own assistant's tab (phase 5): one assistant, Lucía, at home in the bakery.
    if (ruta === "/api/assistants") return Response.json({ enabled: true, assistants: [ASISTENTE_DE_MUESTRA] });
    if (ruta === "/api/assistants/am1/chat") return Response.json({ chatHistory: SU_HISTORIAL });
    if (ruta.startsWith("/api/agent/turno/")) {
      // What Len did, as `GET /api/agent/turno/<fila>` gives it: one of the page's rows (her requests' rows are its last).
      const fila = decodeURIComponent(ruta.slice("/api/agent/turno/".length));
      const turno = HISTORIAL.find((t) => t.id === fila) ?? (fila.startsWith("len-") ? { ...HISTORIAL.at(-1)!, id: fila } : null);
      return turno ? Response.json({ turno }) : Response.json({ error: "turno_no_encontrado" }, { status: 404 });
    }
    if (ruta.startsWith("/api/assistants/am1/len-requests")) {
      // Every request to Len in the sample is done: his row is the page's last one.
      const filas = (new URL(ruta, "https://muestra.local").searchParams.get("filas") ?? "").split(",").filter(Boolean);
      return Response.json({ requests: filas.map((filaId) => ({ filaId, status: "done", turn: { ...(HISTORIAL.find((t) => t.id === filaId) ?? HISTORIAL.at(-1)!), id: filaId } })) });
    }
    if (ruta === "/api/assistants/am1/visits") {
      const at = new Date(Date.now() - 3 * HORA).toISOString();
      return Response.json({ visits: [{ id: "vm1", projectId: "m1", projectTitle: "Panadería Luna", startedAt: at, lastAt: at, messageCount: 2, handedOff: false, lines: [{ role: "visitor", text: "¿Tienen pan sin gluten?", at }, { role: "assistant", text: "Sí, los jueves.", at }] }] });
    }
    if (ruta === "/api/assistants/am1/requests") return Response.json({ cards: [] });
    if (ruta.startsWith("/api/assistants/am1/requests/")) return Response.json({ status: "dismissed" });
    if (ruta === "/api/projects") return Response.json({ projects: PROYECTOS });
    if (ruta.startsWith("/api/projects/m1/preview")) return Response.json({ enabled: true, token: "muestra", __muestraHtml: pagina(false) });
    if (ruta === "/api/projects/m1") {
      const historia = HISTORIAL.map((t, i) => ({ ...t, ...(objetivo && i === HISTORIAL.length - 1 ? { goal: objetivo } : {}) }));
      return Response.json({ project: { ...PROYECTOS[0], rol: "dueno", deployUrl: "https://panaderia-luna.example/", hasUnpublishedChanges: actualizado, chatHistory: historia } });
    }
    if (ruta.startsWith("/api/movil/entrega")) return Response.json({ comparacion: { antes: { html: pagina(true), fecha: "2026-10-01T12:00:00Z" }, ahora: { html: pagina(false), fecha: new Date().toISOString() } } });
    if (ruta.startsWith("/api/movil/delivered")) return Response.json({ items: [{ id: "d1", projectId: "m1", turnId: "t1", ...ENTREGA, previewUrl: null, contentType: "application/pdf", createdAt: new Date(Date.now() - 26 * HORA).toISOString(), projectTitle: "Panadería Luna" }] });
    if (ruta === "/api/movil/tasks") return Response.json(tareasDeMuestra());
    if (ruta === ENTREGA.url) return new Response(PDF.slice(), { headers: { "content-type": "application/pdf" } });
    if (ruta.startsWith("/api/projects/m1/scheduled-tasks/s1")) {
      if (tareasFallan()) return new Response(null, { status: 503 });
      if (ruta.endsWith("/pause")) tareaEnPausa = (JSON.parse(String(init?.body ?? "{}")) as { paused?: boolean }).paused === true;
      return Response.json({ ok: true });
    }
    if (ruta === "/api/subdomains/check") return Response.json({ available: true });
    if (ruta === "/api/projects/m1/publish") { actualizado = false; return Response.json({ url: "https://panaderia-luna.example/", publishedAt: new Date().toISOString() }); }
    if (ruta === "/api/agent/encargo") { objetivo = undefined; return Response.json({ ok: true }); }
    if (ruta === "/api/agent/cancelar") return Response.json({ ok: true });
    if (ruta.startsWith("/api/voz/visitas")) return Response.json(VISITAS);
    if (ruta === "/api/agent") {
      const b = JSON.parse(String(init?.body ?? "{}")) as { prompt?: unknown; attachedImages?: { url?: unknown }[]; attachedFiles?: unknown; turnId?: unknown; goal?: "create" | "resume"; assistantId?: unknown };
      if (b.assistantId === "am1") return turnoDeElla(String(b.prompt ?? ""), typeof b.turnId === "string" ? b.turnId : undefined);
      return turnoDeMentira(
        String(b.prompt ?? ""),
        typeof b.attachedImages?.[0]?.url === "string" ? b.attachedImages[0].url : undefined,
        typeof b.turnId === "string" ? b.turnId : undefined,
        b.goal,
        archivosDelHistorial(b.attachedFiles),
      );
    }
    if (ruta === "/api/agent/dirigir") {
      const b = JSON.parse(String(init?.body ?? "{}")) as { texto?: unknown };
      correcciones.push(String(b.texto ?? ""));
      return Response.json({ ok: true, maximo: 2000 });
    }
    if (ruta === "/api/upload") {
      const form=init?.body instanceof FormData?init.body:null;
      const file=form?.get("file");
      if(file instanceof File && tipoArchivo(file.name)) return Response.json({url:`https://uploads.example.test/uploads/${form?.get("generationId")??"m1"}/${encodeURIComponent(file.name)}`,size:file.size});
      return Response.json({url:FOTO});
    }
    if (ruta === "/api/voz/nota") {
      await espera(900);
      return Response.json({ texto: "Pon el horario de la tarde, de cinco a ocho." });
    }
    return new Response(null, { status: 404 });
  },
  avisarAlCerrar() {},
};
