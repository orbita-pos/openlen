import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { tintOf } from "@/lib/figure/tint";
import { BASE } from "../config";
import { plataforma } from "../sesion/plataforma";
import { PantallaPrincipal } from "./principal";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("use-intl", () => ({ useTranslations: () => (s: string) => s }));
const aviso = vi.hoisted(() => ({ recibido: null as null | { titulo: string; cuerpo: string }, abrir: null as null | ((id: string) => void), entregado: null as null | ((id: string, url: string) => void), asistente: null as null | ((id: string, donde: { parte: string; tarjeta: string | null }) => void) }));
vi.mock("../avisos/use-avisos", () => ({ useAvisos: (o: { onAbrirProyecto: (id: string) => void; onAbrirEntregado?: (id: string, url: string) => void; onAbrirAsistente?: (id: string, donde: { parte: string; tarjeta: string | null }) => void }) => { aviso.abrir = o.onAbrirProyecto; aviso.entregado = o.onAbrirEntregado ?? null; aviso.asistente = o.onAbrirAsistente ?? null; return { estado:"noDisponible", recibido: aviso.recibido, abrirRecibido: vi.fn() }; } }));
// Her tab (phase 5) is tested on its own (../asistente/assistant-tab.test.tsx): here, only that it opens, and on what.
const montajes = vi.hoisted(() => ({ n: 0 }));
vi.mock("../asistente/assistant-tab", async () => { const { useEffect } = await import("react"); return { AssistantTab: (p: { asistente: { id: string }; cubierta?: boolean; parte?: string; tarjeta?: string | null; onHablar: () => void; onVerLen: (projectId: string) => void }) => <div data-cubierta={String(!!p.cubierta)} data-assistant-tab={p.asistente.id} data-parte={p.parte ?? ""} data-tarjeta={p.tarjeta ?? ""}><button data-tab-hablar="" onClick={p.onHablar} /><button data-tab-ver-len="" onClick={() => p.onVerLen("p1")} /><Montado /></div> }; function Montado() { useEffect(() => { montajes.n++; }, []); return null; } });
vi.mock("../viewer/phone-viewer", () => ({ PhoneViewer: ({ file }: { file: { name: string; preview?: string } }) => <div data-viewer={file.name} data-preview={file.preview ?? ""} /> }));
vi.mock("../cara", () => ({ Cara: () => null }));
// The welcome creator has its own test (../asistente/welcome-creator.test.tsx): here, when it shows and on what.
const bienvenida = vi.hoisted(() => ({ props: null as null | { projectId: string; onCreated: (id: string) => void; onNotNow: () => void } }));
vi.mock("../asistente/welcome-creator", () => ({ WelcomeCreator: (p: { projectId: string; agente?: { agent: string | null }; onCreated: (id: string) => void; onNotNow: () => void }) => { bienvenida.props = p; return <div data-welcome={p.projectId} data-welcome-agente={p.agente?.agent ?? undefined} />; } }));
// What Len did has its own test (../asistente/len-turn-view.test.tsx): here, which row opens.
vi.mock("../asistente/len-turn-view", () => ({ LenTurnView: (p: { fila: string; projectTitle: string; onAnswer?: (text: string) => void }) => <div data-len-turn={p.fila} data-len-turn-project={p.projectTitle}>{p.onAnswer && <button data-len-turn-answer="" onClick={() => p.onAnswer!("Azul")} />}</div> }));
// Delivered has its own test: here, where «Ver en el chat» leads.
const entregado = vi.hoisted(() => ({ irAlChat: null as null | ((projectId: string, turno: string) => void) }));
vi.mock("../overview/delivered-tab", () => ({ DeliveredTab: (p: { onIrAlChat: (projectId: string, turno: string) => void }) => { entregado.irAlChat = p.onIrAlChat; return <div data-delivered-tab="" />; } }));
vi.mock("../atras", () => ({ useAtras: () => {} }));
vi.mock("../llamada/llamada", () => ({ Llamada: ({ projectId }: { projectId: string }) => <div data-llamada={projectId} /> }));
const chatProps: { ultimo: Record<string, unknown> | null; ella: Record<string, unknown> | null; len: Record<string, unknown> | null; espacio: Record<string, unknown> | null } = { ultimo: null, ella: null, len: null, espacio: null };
// Len's chat in your space (28/11) is told apart by its hint: it never replaces Len's chat of the page.
// The home chat draws its header (the top bar) and its empty state: the bar is how the menu, «Nombre ▾» and the account
// are reached (spec local 2026-11-28-movil-como-gemini).
vi.mock("../chat/chat", () => ({ PantallaChat: (p: Record<string, unknown>) => { if (p.pista) { chatProps.espacio = p; return null; } chatProps.ultimo = p; if (p.asistente) chatProps.ella = p; else chatProps.len = p; return <div data-home-chat="">{p.cabecera as never}{p.vacio as never}</div>; } }));
// The tool's screen is its own test's (tool-screen.test.tsx): here, which tool opened, where, and its `sendPrompt`.
vi.mock("../herramientas/tool-screen", () => ({
  PantallaHerramienta: ({ tool, proyecto, onPrompt, onCerrar }: { tool: { id: string }; proyecto: { id: string } | null; onPrompt: ((d: string) => void) | null; onCerrar: () => void }) => (
    <div data-herr-abierta={tool.id} data-proyecto={proyecto?.id ?? ""}>{onPrompt && <button data-herr-prompt="" onClick={() => onPrompt("> hola\n\n— Reservas\n")} />}<button data-herr-cerrar="" onClick={onCerrar} /></div>
  ),
}));
// Len's hook watches the project on screen; hers talks to her (spec local 2026-11-16-movil-es-tu-asistente, §5.3).
const chats = vi.hoisted(() => ({ lenTrabajando: false, lenPregunta: false, mandarALen: null as null | ((t: string) => void), deElla: null as Record<string, unknown> | null, elementosDeElla: [] as unknown[], abiertaCon: [] as string[] }));
vi.mock("../chat/use-chat", () => ({
  useChat: (o: Record<string, unknown>) => {
    if (o.assistantId) chats.deElla = o;
    return {
      trabajando: o.assistantId ? false : chats.lenTrabajando,
      progreso: [],
      ...(o.assistantId ? { elementos: chats.elementosDeElla, abrirCon: (t: string) => void chats.abiertaCon.push(t) } : { pregunta: chats.lenPregunta, mandar: (t: string) => chats.mandarALen?.(t) }),
    };
  },
}));

let root: Root;
let host: HTMLDivElement;
/** The side menu, from the home bar. */
const abrirMenu = () => act(async () => host.querySelector<HTMLButtonElement>("[data-menu]")!.click());
/** A page's own screen, through the side menu. */
const abrirPagina = async (id: string) => { await abrirMenu(); await act(async () => host.querySelector<HTMLButtonElement>(`[data-menu-pagina="${id}"]`)!.click()); };
/** An entry of the side menu (entregado, tareas, herramientas, temas). */
const entradaDelMenu = async (clave: string) => { await abrirMenu(); await act(async () => host.querySelector<HTMLButtonElement>(`[data-menu-entrada="${clave}"]`)!.click()); };
/** Len's call, from the home chat's header (the chat is mocked: its prop). */
const llamarALen = () => act(async () => (chatProps.len!.onLlamar as () => void)());
afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  localStorage.clear();
});

describe("recuperar la carga de proyectos", () => {
  it.each(["http", "json", "detalle"])("permite reintentar tras fallo de %s", async (fallo) => {
    let falla = true;
    const proyecto = { id: "p1", title: "Mi página", subdomain: null, publishedAt: null, updatedAt: "2026-10-25", chatHistory: [] };
    const pedir = vi.fn(async (ruta: string) => {
      if (ruta === "/api/projects") {
        if (falla && fallo === "http") return new Response("error", { status: 500 });
        if (falla && fallo === "json") return new Response("no es JSON");
        return Response.json({ projects: [proyecto] });
      }
      if (ruta.endsWith("/preview")) return Response.json({ token: "vista", enabled: true });
      if (falla && fallo === "detalle") return new Response("error", { status: 500 });
      return Response.json({ project: proyecto });
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />);
    });
    expect(host.textContent).toContain("reintentar");
    falla = false;
    await act(async () => {
      host.querySelector<HTMLButtonElement>("button")!.click();
    });
    expect(host.textContent).toContain("Mi página");
    expect(host.textContent).not.toContain("reintentar");
  });
});

it("la espera de la lista siempre muestra un estado visible", async () => {
 const pedir = vi.fn(() => new Promise<Response>(() => {}));
 host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
 expect(host.querySelector('[role="status"]')).not.toBeNull();
});
it("una vista previa fallida permite reintentar sin recargar la lista", async () => {
 let falla = true;
 const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-10-29", chatHistory: [] };
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({ projects: [proyecto] }) : ruta.endsWith("/preview") ? (falla ? new Response(null, { status:503 }) : Response.json({ enabled:true, token:"vista" })) : Response.json({ project:proyecto }));
 host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
 const boton = host.querySelector<HTMLButtonElement>('.app-vista-estado button'); expect(boton).not.toBeNull();
 falla = false; await act(async () => boton!.click());
 expect(host.querySelector('iframe.app-vista')).not.toBeNull();
 expect(pedir.mock.calls.filter(([ruta]) => ruta === "/api/projects")).toHaveLength(1);
});

it("cambiar de página no arrastra una llamada ni la reinicia en el proyecto nuevo", async () => {
 let completar!: (r: Response) => void;
 const uno = { id:"p1", title:"Página uno", subdomain:null, publishedAt:null, updatedAt:"2026-10-29", chatHistory:[] };
 const dos = { ...uno, id:"p2", title:"Página dos" };
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({projects:[uno,dos]}) : ruta.endsWith("/preview") ? Response.json({enabled:true,token:"vista"}) : ruta.endsWith("/p2") ? new Promise<Response>(r => { completar = r; }) : Response.json({project:uno}));
 host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{pedir,avisarAlCerrar:vi.fn()}} idioma="es" onSalir={vi.fn()}/>));
 await llamarALen(); expect(host.querySelector('[data-llamada="p1"]')).not.toBeNull();
 await abrirPagina("p2");
 expect(host.querySelector('[data-llamada]')).toBeNull(); expect(host.querySelector('[role="status"]')).not.toBeNull();
 await act(async () => completar(Response.json({project:dos})));
 expect(host.textContent).toContain('Página dos'); expect(host.querySelector('[data-llamada]')).toBeNull();
});

it.each([200, 503])("releer la lista por un aviso de la misma página conserva la llamada montada (%s)", async (status) => {
 const proyecto = { id:"p1", title:"Página", subdomain:null, publishedAt:null, updatedAt:"2026-10-29", chatHistory:[] };
 let lectura = 0, completar!: (r: Response) => void;
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({projects:[proyecto]}) : ruta.endsWith("/preview") ? Response.json({enabled:true,token:"vista"}) : ruta.startsWith("/api/tools?") ? Response.json({tools:[],paid:true,person:{name:""}}) : ruta === "/api/assistants" ? Response.json({assistants:[]}) : ruta.startsWith("/api/themes") ? new Response(null,{status:404}) : (++lectura === 1 ? Response.json({project:proyecto}) : new Promise<Response>(r => { completar = r; })));
 host = document.createElement('div'); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{pedir,avisarAlCerrar:vi.fn()}} idioma="es" onSalir={vi.fn()}/>));
 await llamarALen();
 const llamada = host.querySelector('[data-llamada="p1"]');
 await act(async () => aviso.abrir!('p1'));
 expect(host.querySelector('[data-llamada="p1"]')).toBe(llamada);
 await act(async () => completar(status === 200 ? Response.json({project:proyecto}) : new Response(null, {status})));
 expect(host.querySelector('[data-llamada="p1"]')).toBe(llamada);
});

it("sin páginas ofrece actualizar y descubre las creadas al volver a la app", async () => {
 let disponibles = false;
 const proyecto = {id:"p1",title:"Mi primera página",subdomain:null,publishedAt:null,updatedAt:"2026-10-29",chatHistory:[]};
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({projects:disponibles?[proyecto]:[]}) : ruta.endsWith("/preview") ? Response.json({enabled:true,token:"vista"}) : Response.json({project:proyecto}));
 host = document.createElement('div'); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{pedir,avisarAlCerrar:vi.fn()}} idioma="es" onSalir={vi.fn()}/>));
 expect([...host.querySelectorAll('button')].some(b => b.textContent === 'actualizarPaginas')).toBe(true);
 disponibles = true;
 const visibilidad = vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 try { await act(async () => document.dispatchEvent(new Event('visibilitychange'))); }
 finally { visibilidad.mockRestore(); }
 expect(host.textContent).toContain('Mi primera página');
});

// «Entregado» y «Tareas» siguen accesibles, ahora desde el menú lateral (spec local 2026-11-28-movil-como-gemini).
it("the side menu opens Delivered and Tasks", async () => {
 const proyecto = { id:"p1", title:"Página", subdomain:null, publishedAt:null, updatedAt:"2026-10-29", chatHistory:[] };
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({projects:[proyecto]}) : ruta.endsWith("/preview") ? Response.json({enabled:true,token:"vista"}) : ruta === "/api/movil/tasks" ? Response.json({needsYou:[],working:[],scheduled:[],resolved:[]}) : ruta.startsWith("/api/movil/delivered") ? Response.json({items:[]}) : Response.json({project:proyecto}));
 host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{pedir,avisarAlCerrar:vi.fn()}} idioma="es" onSalir={vi.fn()}/>));
 await abrirMenu();
 const entradas = [...host.querySelectorAll<HTMLButtonElement>("[data-menu-entrada]")].map(b => b.dataset.menuEntrada);
 expect(entradas.slice(0, 2)).toEqual(["entregado", "tareas"]);
 expect(host.querySelector('[data-menu-pagina="p1"]')).not.toBeNull();
 await act(async () => host.querySelector<HTMLButtonElement>('[data-menu-entrada="tareas"]')!.click());
 expect(host.querySelector("#tareas-titulo")).not.toBeNull();
 expect(pedir).toHaveBeenCalledWith("/api/movil/tasks");
});

// The person's tools (spec local 2026-11-04-herramientas-hechas-por-len, §4.14): «Herramientas» beside «Entregado» and
// «Tareas»; with tools switched off on the server the button isn't there.
describe("Herramientas in the side menu", () => {
  const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-11-05", chatHistory: [] };
  async function paint(tools: Response) {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta.startsWith("/api/tools?")
            ? tools.clone()
            : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await abrirMenu();
    return { pedir, botones: () => [...host.querySelectorAll<HTMLButtonElement>("[data-menu-entrada]")] };
  }

  it("opens the tab", async () => {
    const { pedir, botones } = await paint(Response.json({ tools: [], paid: true, person: { name: "Ana" } }));
    const b = botones().find((x) => x.textContent === "titulo");
    expect(b).toBeDefined();
    await act(async () => b!.click());
    expect(host.querySelector("#herramientas-titulo")).not.toBeNull();
    expect(pedir).toHaveBeenCalledWith("/api/tools?locale=es");
  });

  it("tools switched off: no button", async () => {
    const { botones } = await paint(Response.json({ error: "tools_off" }, { status: 404 }));
    expect(botones().some((x) => x.textContent === "titulo")).toBe(false);
    expect(botones().some((x) => x.textContent === "entregado")).toBe(true);
  });
});

// A project's tools beside its chat (§4.14): one button each in the sheet's row; a rail tool is the tab's, not here.
describe("a project's tools beside the chat", () => {
  // Closing a panel animates its exit, which asks matchMedia (jsdom has none).
  beforeEach(() => { chatProps.espacio = null; });
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })));
  afterEach(() => vi.unstubAllGlobals());
  const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-11-05", chatHistory: [] };
  const tool = (id: string, placement: "rail" | "project") => ({ id, projectId: `t-${id}`, title: `Tool ${id}`, description: "", placement, iconUrl: `/api/tools/${id}/icon`, iconTinted: true, frameUrl: "x", frameOrigin: "x", releaseSha: "sha", enabled: true, installedAt: "2026-11-05T10:00:00Z", status: "ok" });
  let herramientas = () => [tool("r", "rail"), tool("q", "project")];
  async function paint() {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta.startsWith("/api/tools?")
            ? Response.json({ tools: herramientas(), paid: true, person: { name: "Ana" } })
            : ruta.startsWith("/api/tools/")
              ? new Response("x", { status: 404 })
              : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    return pedir;
  }
  const lecturas = (pedir: ReturnType<typeof vi.fn>) => pedir.mock.calls.filter((c) => String(c[0]).startsWith("/api/tools?")).length;
  const atajos = () => [...host.querySelectorAll<HTMLButtonElement>(".ini-pagina-acciones button")].map((b) => b.textContent);

  // Final review, Important 1 (Review Focus 3): a tool removed on the web must not stay as a dead button.
  it("closing a tool screen reads the person's tools again: one removed on the web is gone from the row", async () => {
    herramientas = () => [tool("r", "rail"), tool("q", "project")];
    const pedir = await paint();
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>(".ini-pagina-acciones button")].find((b) => b.textContent === "Tool q")!.click());
    herramientas = () => [tool("r", "rail")];
    const antes = lecturas(pedir);
    await act(async () => document.querySelector<HTMLButtonElement>("[data-herr-cerrar]")!.click());
    expect(lecturas(pedir)).toBeGreaterThan(antes);
    expect(atajos()).not.toContain("Tool q");
    herramientas = () => [tool("r", "rail"), tool("q", "project")];
  });

  it("coming back to the app reads the person's tools again", async () => {
    herramientas = () => [tool("r", "rail")];
    const pedir = await paint();
    expect(atajos()).not.toContain("Tool q");
    herramientas = () => [tool("r", "rail"), tool("q", "project")];
    const antes = lecturas(pedir);
    const visibilidad = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    } finally {
      visibilidad.mockRestore();
    }
    expect(lecturas(pedir)).toBeGreaterThan(antes);
    expect(atajos()).toContain("Tool q");
  });

  it("a project tool is a button in the page screen's row and opens in this project; a rail tool isn't there", async () => {
    await paint();
    const row = [...host.querySelectorAll<HTMLButtonElement>(".ini-pagina-acciones button")];
    expect(row.map((b) => b.textContent)).toContain("Tool q");
    expect(row.map((b) => b.textContent)).not.toContain("Tool r");
    await act(async () => row.find((b) => b.textContent === "Tool q")!.click());
    const open = document.querySelector("[data-herr-abierta]");
    expect(open?.getAttribute("data-herr-abierta")).toBe("q");
    expect(open?.getAttribute("data-proyecto")).toBe("p1");
  });

  it("its sendPrompt fills the chat's composer and goes back to the chat", async () => {
    await paint();
    await abrirPagina("p1");
    expect(host.querySelector(".ini-pagina.is-on")).not.toBeNull();
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>(".ini-pagina-acciones button")].find((b) => b.textContent === "Tool q")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[data-herr-prompt]")!.click());
    expect(host.querySelector(".ini-pagina.is-on")).toBeNull();
    expect((chatProps.ultimo?.borrador as { texto: string } | null)?.texto).toBe("> hola\n\n— Reservas\n");
  });

  // A «Crear» card in the chat (§4.10): «Abrir» opens the tool it installed, read again from the person's tools.
  it("a card's «Abrir» opens the installed tool, with the person's tools read again", async () => {
    await paint();
    const onAbrir = chatProps.ultimo?.onAbrirHerramienta as (id: string) => void;
    await act(async () => onAbrir("q"));
    expect(document.querySelector("[data-herr-abierta]")?.getAttribute("data-herr-abierta")).toBe("q");
    expect(document.querySelector("[data-herr-abierta]")?.getAttribute("data-proyecto")).toBe("p1");
  });

  it("the tab's tool opens with no project", async () => {
    await paint();
    await entradaDelMenu("herramientas");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-tool-row]")!.click());
    const open = document.querySelector("[data-herr-abierta]");
    expect(open?.getAttribute("data-herr-abierta")).toBe("r");
    expect(open?.getAttribute("data-proyecto")).toBe("");
    expect(document.querySelector("[data-herr-prompt]")).toBeNull();
  });
});

// A finished task's push opens what Len delivered (spec local 2026-10-31-len-movil, §5.4).
it("the push of a finished task opens the delivered file in the viewer, with its preview", async () => {
 const proyecto = { id:"p1", title:"Página", subdomain:null, publishedAt:null, updatedAt:"2026-10-29", chatHistory:[] };
 const url = "/api/projects/p1/deliveries/t1/ab12cd34-deck.pptx";
 const pedir = vi.fn(async (ruta: string) => ruta === "/api/projects" ? Response.json({projects:[proyecto]}) : ruta.endsWith("/preview") ? Response.json({enabled:true,token:"vista"}) : ruta.startsWith("/api/movil/delivered") ? Response.json({items:[{ id:"d1", projectId:"p1", turnId:"t1", name:"deck.pptx", url, previewUrl:"/api/projects/p1/deliveries/t1/ef56ab78-deck.pptx.preview.pdf", size:9, contentType:"x", description:null, createdAt:"2026-11-10T18:00:00Z", projectTitle:"Página" }]}) : Response.json({project:proyecto}));
 host = document.createElement("div"); document.body.append(host); root = createRoot(host);
 await act(async () => root.render(<PantallaPrincipal cliente={{pedir,avisarAlCerrar:vi.fn()}} idioma="es" onSalir={vi.fn()}/>));
 await act(async () => aviso.entregado!("p1", url));
 const visor = document.body.querySelector("[data-viewer]");
 expect(visor?.getAttribute("data-viewer")).toBe("deck.pptx");
 expect(visor?.getAttribute("data-preview")).toBe("/api/projects/p1/deliveries/t1/ef56ab78-deck.pptx.preview.pdf");
});

// The person's own assistant (spec local 2026-11-06-asistente-propio, §4.6.3, phase 5): a button with her name beside
// «Entregado» and «Tareas», only when she exists; her notices open her tab.
describe("who you talk to: «Nombre ▾» and the side menu", () => {
  // Closing a panel (the list of agents, on choosing one) animates its exit, which asks matchMedia (jsdom has none).
  beforeEach(() => { chatProps.espacio = null; });
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })));
  const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-11-09", chatHistory: [] };
  const LUCIA = { id: "a1", name: "Lucía", slug: "lucia", look: { v: 1, shape: "drop", color: "#f4a48b", eyes: "oval", eyewear: "none", accessory: "none" } as const, color: "#f4a48b", tone: "friendly", projectId: "p1", projectIds: ["p1"] };
  async function paint(asistentes: unknown[], { agents = true }: { agents?: boolean } = {}) {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ enabled: true, agents, assistants: asistentes })
            : ruta.startsWith("/api/tools?")
              ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
              : ruta === "/api/space"
                ? Response.json({ id: "space-1" })
                : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    return { pedir };
  }
  const abrirQuien = () => act(async () => host.querySelector<HTMLButtonElement>("[data-quien]")!.click());
  const opcion = (id: string) => act(async () => host.querySelector<HTMLElement>(`[data-quien-opcion="${id}"]`)!.click());

  it("🔴 her face in the side menu opens her tab", async () => {
    await paint([LUCIA]);
    await abrirMenu();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-menu-ella]")!.click());
    expect(host.querySelector('[data-assistant-tab="a1"]')).not.toBeNull();
  });

  // Len móvil is her app (spec local 2026-11-16-movil-es-tu-asistente, §5.1, §5.2): another one is chosen here.
  it("🔴 choosing another assistant in «Nombre ▾» paints the app her color and keeps her on this phone", async () => {
    const MARTA = { ...LUCIA, id: "a2", name: "Marta", slug: "marta", color: "#3b82f6", look: { ...LUCIA.look, color: "#3b82f6" } };
    await paint([LUCIA, MARTA]);
    expect(document.documentElement.style.getPropertyValue("--her-tint")).toBe(tintOf("#f4a48b")!.tint);
    await abrirQuien();
    await opcion("a2");
    expect(document.documentElement.style.getPropertyValue("--her-tint")).toBe(tintOf("#3b82f6")!.tint);
    expect(localStorage.getItem("len-asistente")).toBe("a2");
    expect(host.querySelector('[data-assistant-tab="a2"]')).toBeNull();
  });

  // Agents for everyone, delivery 4 (spec local 2026-11-19-agentes-para-todos, §6.8): «una lista para elegir con cuál
  // hablar» instead of one button per assistant.
  it("🔴 the side menu lists your agents: the one you tap becomes the app's and her chat is the home", async () => {
    const MARTA = { ...LUCIA, id: "a2", name: "Marta", slug: "marta", color: "#3b82f6", look: { ...LUCIA.look, color: "#3b82f6" } };
    await paint([LUCIA, MARTA]);
    await abrirMenu();
    expect([...host.querySelectorAll<HTMLElement>("[data-menu-agente]")].map((x) => x.dataset.menuAgente)).toEqual(["a1", "a2"]);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-menu-agente="a2"]')!.click());
    expect(localStorage.getItem("len-asistente")).toBe("a2");
    expect(document.documentElement.style.getPropertyValue("--her-tint")).toBe(tintOf("#3b82f6")!.tint);
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Marta" } });
  });

  // 28/11 (Jesús: «no puedo crear agente desde el celular»): it no longer opens the web — Len's chat with your space opens
  // here, and his create_assistant card opens the creator for the agent he wrote.
  it("«Crear un agente» opens Len's chat in your space, and his card opens the creator; with agents off it isn't there", async () => {
    const MARTA = { ...LUCIA, id: "a2", name: "Marta", slug: "marta" };
    const abrir = vi.spyOn(plataforma, "abrirNavegador").mockResolvedValue(undefined);
    const { pedir } = await paint([LUCIA, MARTA]);
    await abrirQuien();
    await act(async () => host.querySelector<HTMLElement>("[data-crear-agente]")!.click());
    expect(abrir).not.toHaveBeenCalled();
    expect(pedir).toHaveBeenCalledWith("/api/space", { method: "POST" });
    expect(chatProps.espacio).toMatchObject({ abierto: true, projectId: "space-1", pista: "espacioPista" });
    expect(chatProps.espacio).not.toHaveProperty("onLlamar");
    await act(async () => (chatProps.espacio!.onCrearAgente as (a: { agent: string }) => void)({ agent: "english-teacher" }));
    expect(host.querySelector('[data-welcome-agente="english-teacher"]')).not.toBeNull();
    act(() => root.unmount());
    host.remove();
    await paint([LUCIA, MARTA], { agents: false });
    await abrirQuien();
    expect(host.querySelector("[data-quien-opcion]")).not.toBeNull();
    expect(host.querySelector("[data-crear-agente]")).toBeNull();
    await abrirMenu();
    expect(host.querySelector("[data-menu-crear-agente]")).toBeNull();
    abrir.mockRestore();
  });

  // Final review of the minors pass: with pages, an agent of the space chosen here still offered «Ver en tu página» after
  // writing in the space, and it closed her chat onto a page she has nothing to do with.
  it("🔴 «Ver en tu página» is offered in her chat only when she lives in the page on screen", async () => {
    const CHEF = { ...LUCIA, id: "a3", name: "Chef Rosa", slug: "chef-rosa", projectId: "space", projectIds: ["space"] };
    localStorage.setItem("len-asistente", "a3");
    await paint([CHEF, LUCIA]);
    expect(chatProps.ella).toMatchObject({ asistente: { name: "Chef Rosa" } });
    expect(chatProps.ella).not.toHaveProperty("onVerPagina");
    act(() => root.unmount());
    host.remove();
    localStorage.setItem("len-asistente", "a1");
    await paint([CHEF, LUCIA]);
    expect(chatProps.ella).toMatchObject({ asistente: { name: "Lucía" } });
    expect(chatProps.ella).toHaveProperty("onVerPagina");
  });

  // Delivery 4's deferred minor M4: a browser that didn't open said nothing; «Abrir OpenLen» shows the no-network screen.
  it("🔴 «Crear un agente» that can't reach your space says so, as «Abrir OpenLen» does", async () => {
    const MARTA = { ...LUCIA, id: "a2", name: "Marta", slug: "marta" };
    const { pedir } = await paint([LUCIA, MARTA]);
    const antes = pedir.getMockImplementation()!;
    pedir.mockImplementation(async (ruta: string) => (ruta === "/api/space" ? new Response(null, { status: 500 }) : antes(ruta)));
    await abrirQuien();
    await act(async () => host.querySelector<HTMLElement>("[data-crear-agente]")!.click());
    await act(async () => {});
    expect(host.textContent).toContain("sinRed");
    expect(chatProps.espacio).toBeNull();
  });

  it("with no assistant, the app keeps Len's orange", async () => {
    await paint([]);
    expect(document.documentElement.style.getPropertyValue("--her-tint")).toBe("");
  });

  it("no assistant (or assistants off): Len is the home, and the menu lists no agents", async () => {
    await paint([]);
    expect(host.querySelector("[data-quien]")!.textContent).toContain("Len");
    await abrirMenu();
    expect(host.querySelector("[data-menu-agente]")).toBeNull();
    expect(host.querySelector('[data-menu-entrada="entregado"]')).not.toBeNull();
  });

  // Len is in «Nombre ▾» (spec local 2026-11-28-movil-como-gemini, decided by Jesús 28/11: «Yes, Len too»).
  it("🔴 choosing Len in «Nombre ▾» keeps Len on this phone and makes his chat of the page the home", async () => {
    await paint([LUCIA]);
    await abrirQuien();
    await opcion("len");
    expect(localStorage.getItem("len-asistente")).toBe("len");
    expect(chatProps.ultimo).toMatchObject({ projectId: "p1", inicio: true });
    expect(chatProps.ultimo).not.toHaveProperty("asistente");
    expect(host.querySelector("[data-quien]")!.textContent).toContain("Página");
  });

  it("🔴 a notice of hers opens her tab on its part and card", async () => {
    await paint([LUCIA]);
    await act(async () => aviso.asistente!("a1", { parte: "pedidos", tarjeta: "c1" }));
    await act(async () => {});
    const tab = host.querySelector('[data-assistant-tab="a1"]');
    expect(tab?.getAttribute("data-parte")).toBe("pedidos");
    expect(tab?.getAttribute("data-tarjeta")).toBe("c1");
  });

  // Review Focus 2: deleted after the notice, she still opens — her tab says she isn't there — never a blank screen.
  it("🔴 a notice of an assistant deleted since still opens her tab, which says so", async () => {
    await paint([LUCIA]);
    await act(async () => aviso.asistente!("a-borrada", { parte: "pedidos", tarjeta: "c1" }));
    await act(async () => {});
    expect(host.querySelector('[data-assistant-tab="a-borrada"]')).not.toBeNull();
  });
});

// Final review (phase 5): her chat is the main screen's, over her tab and outside it (I1); a notice reopens her tab on
// its part (I3); a deleted one's turn notice never opens an empty chat (M2); «Ver a Len» goes to Len's chat (I2).
describe("her chat and her notices", () => {
  const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-11-09", chatHistory: [] };
  const LUCIA = { id: "a1", name: "Lucía", slug: "lucia", look: { v: 1, shape: "drop", color: "#f4a48b", eyes: "oval", eyewear: "none", accessory: "none" } as const, color: "#f4a48b", tone: "friendly", projectId: "p1", projectIds: ["p1"] };
  async function paint() {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ assistants: [LUCIA] })
            : ruta === "/api/assistants/a1/chat"
              ? Response.json({ chatHistory: [] })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    return { pedir };
  }
  const suChat = () => (chatProps.ultimo?.asistente ? chatProps.ultimo : null);

  // Len móvil is her app (spec local 2026-11-16-movil-es-tu-asistente, §5.7): «Hablar» closes her tab and opens THE chat.
  it("🔴 «Hablar» closes her tab and opens her chat, the main screen's one, and reads her conversation", async () => {
    // Closing a panel asks whether motion is reduced (panel-animado.tsx).
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { pedir } = await paint();
    await act(async () => aviso.asistente!("a1", { parte: "conversaciones", tarjeta: null }));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-tab-hablar]")!.click());
    await act(async () => {});
    expect(suChat()).toMatchObject({ abierto: true, projectId: "p1", cardsProjectId: "p1", asistente: { name: "Lucía", color: "#f4a48b", look: { shape: "drop", color: "#f4a48b" } } });
    expect(host.querySelector('[data-assistant-tab="a1"]')).toBeNull();
    expect(pedir).toHaveBeenCalledWith("/api/assistants/a1/chat");
  });

  it("🔴 a turn notice of hers opens her chat", async () => {
    await paint();
    await act(async () => aviso.asistente!("a1", { parte: "hablar", tarjeta: null }));
    await act(async () => {});
    expect(suChat()).toMatchObject({ abierto: true });
  });

  it("🔴 a second notice for her open tab opens it afresh on its part", async () => {
    await paint();
    montajes.n = 0;
    await act(async () => aviso.asistente!("a1", { parte: "conversaciones", tarjeta: null }));
    await act(async () => aviso.asistente!("a1", { parte: "pedidos", tarjeta: "c9" }));
    await act(async () => {});
    const tab = host.querySelector('[data-assistant-tab="a1"]');
    expect(tab?.getAttribute("data-parte")).toBe("pedidos");
    expect(tab?.getAttribute("data-tarjeta")).toBe("c9");
    // Mounted afresh: its views and lists are the notice's, never the ones it had.
    expect(montajes.n).toBe(2);
  });

  // The chat is now always the home (spec local 2026-11-28-movil-como-gemini): her tab covers it, saying she is gone.
  it("🔴 a turn notice of one deleted since opens her tab over the home, never another agent's chat", async () => {
    await paint();
    await act(async () => aviso.asistente!("a-borrada", { parte: "hablar", tarjeta: null }));
    await act(async () => {});
    expect(host.querySelector('[data-assistant-tab="a-borrada"]')).not.toBeNull();
    expect(localStorage.getItem("len-asistente")).not.toBe("a-borrada");
  });
});

describe("Len móvil is her app: her sheet and her chat over your page (spec local 2026-11-16-movil-es-tu-asistente, §5.3)", () => {
  const proyecto = { id: "p1", title: "Página", subdomain: null, publishedAt: null, updatedAt: "2026-11-09", chatHistory: [] };
  const LUCIA = { id: "a1", name: "Lucía", slug: "lucia", look: { v: 1, shape: "drop", color: "#f4a48b", eyes: "oval", eyewear: "none", accessory: "none" } as const, color: "#f4a48b", tone: "friendly", projectId: "p1", projectIds: ["p1"] };
  beforeEach(() => {
    chatProps.ella = null;
    chatProps.len = null;
    chats.lenTrabajando = false;
    chats.lenPregunta = false;
    chats.mandarALen = null;
    chats.deElla = null;
    chats.elementosDeElla = [];
  });
  async function paint(asistentes: unknown[] = [LUCIA]) {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ enabled: true, assistants: asistentes })
            : ruta === "/api/assistants/a1/chat"
              ? Response.json({ chatHistory: [] })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    return { pedir };
  }
  // The home's bar says who is on and what Len is doing (spec local 2026-11-28-movil-como-gemini).
  const barra = () => host.querySelector<HTMLElement>("[data-quien]")!;
  const accionesDeLaPagina = () => [...host.querySelectorAll<HTMLButtonElement>(".ini-pagina-acciones button")];

  it("🔴 one chat: the home is hers, with no call, and the page's «Pídele un cambio» goes back to it", async () => {
    await paint();
    expect(barra().textContent).toContain("Lucía");
    expect(chatProps.ella).toMatchObject({ abierto: true, inicio: true, projectId: "p1", cardsProjectId: "p1", asistente: { name: "Lucía" } });
    await abrirPagina("p1");
    expect(host.querySelector(".ini-pagina.is-on")).not.toBeNull();
    await act(async () => accionesDeLaPagina().find((b) => b.textContent?.includes("pedirCambio"))!.click());
    expect(host.querySelector(".ini-pagina.is-on")).toBeNull();
    expect(chatProps.len).toBeNull();
    expect(chats.deElla).toMatchObject({ assistantId: "a1", projectId: "p1", viewingProjectId: "p1" });
  });

  it("while Len works on the page, her bar says so", async () => {
    chats.lenTrabajando = true;
    await paint();
    expect(barra().textContent).toContain("lenTrabajando");
  });

  // Final review, I2: a Len turn her ask_len started after the page loaded is Len working on this page — the sheet says so.
  it("🔴 Len working on her request for this page: her bar says so", async () => {
    chats.elementosDeElla = [{ clave: "e1:lenPedidos", t: 1, tipo: "lenPedidos", refs: [{ filaId: "f1", projectId: "p1" }] }];
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ enabled: true, assistants: [LUCIA] })
            : ruta.startsWith("/api/assistants/a1/len-requests")
              ? Response.json({ requests: [{ filaId: "f1", status: "running", turn: { id: "f1", userText: "", assistantReasoning: "", status: "applied", enCurso: true, actions: [{ tool: "Edit", status: "running", summary: "" }] } }] })
              : ruta.startsWith("/api/assistants/a1/chat")
                ? Response.json({ chatHistory: [] })
                : ruta.startsWith("/api/tools?")
                  ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                  : Response.json({ project: proyecto }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    await act(async () => {});
    expect(barra().textContent).toContain("lenTrabajando");
    const cards = chatProps.ella?.lenCards as { byFila: ReadonlyMap<string, { status: string }> };
    expect(cards.byFila.get("f1")?.status).toBe("running");
  });

  it("no «Tu Len» and no call with her: Len's face isn't hers", async () => {
    await paint();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-cuenta]")!.click());
    expect(host.querySelector("[data-cuenta-tu-len]")).toBeNull();
    expect(host.querySelector("[data-cuenta-salir]")).not.toBeNull();
    expect(host.querySelector("[data-llamada]")).toBeNull();
  });

  it("her chat's Len cards are titled by their project", async () => {
    await paint();
    const cards = chatProps.ella?.lenCards as { projectTitle: (id: string) => string };
    expect(cards.projectTitle("p1")).toBe("Página");
  });

  it("🔴 a Len card of this page that ends reloads the page (its delivery shows); one of another page doesn't", async () => {
    vi.useFakeTimers();
    try {
      chats.elementosDeElla = [{ clave: "e1:lenPedidos", t: 1, tipo: "lenPedidos", refs: [{ filaId: "f1", projectId: "p1" }, { filaId: "f2", projectId: "p9" }] }];
      let lecturas = 0;
      const pedir = vi.fn(async (ruta: string) =>
        ruta === "/api/projects"
          ? Response.json({ projects: [proyecto] })
          : ruta.endsWith("/preview")
            ? Response.json({ enabled: true, token: "vista" })
            : ruta === "/api/assistants"
              ? Response.json({ enabled: true, assistants: [LUCIA] })
              : ruta.startsWith("/api/assistants/a1/len-requests")
                ? Response.json({ requests: lecturas++ === 0 ? [{ filaId: "f1", status: "running" }, { filaId: "f2", status: "running" }] : [{ filaId: "f1", status: "done" }, { filaId: "f2", status: "running" }] })
                : ruta.startsWith("/api/assistants/a1/chat")
                  ? Response.json({ chatHistory: [] })
                  : ruta.startsWith("/api/tools?")
                    ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                    : Response.json({ project: proyecto }),
      );
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
      await act(async () => {});
      const reads = () => pedir.mock.calls.filter(([r]) => r === "/api/projects/p1").length;
      const before = reads();
      await act(async () => vi.advanceTimersByTime(4000));
      await act(async () => {});
      expect(reads()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("🔴 «Ver lo que hizo Len» on a card opens what he did, never his chat", async () => {
    await paint();
    const cards = chatProps.ella?.lenCards as { onOpen: (r: { filaId: string; projectId: string }) => void };
    await act(async () => cards.onOpen({ filaId: "f1", projectId: "p1" }));
    expect(host.querySelector('[data-len-turn="f1"]')?.getAttribute("data-len-turn-project")).toBe("Página");
    expect(chatProps.len).toBeNull();
  });

  // Deferred minors of the final review: «Antes / Ahora» of a card, a card of a deleted project, Len's question.
  it("🔴 «Antes / Ahora» on a card compares what that card's turn changed", async () => {
    const { pedir } = await paint();
    const cards = chatProps.ella?.lenCards as { onCompare: (r: { filaId: string; projectId: string }) => void };
    await act(async () => cards.onCompare({ filaId: "f1", projectId: "p1" }));
    await act(async () => {});
    expect(pedir).toHaveBeenCalledWith("/api/movil/entrega?project=p1&fila=f1");
  });

  it("🔴 a card of a project no longer in your list: it says so, and opening it leaves you where you are", async () => {
    // Since the final review's I3, «gone» is said once the list, read again, still hasn't it (a new one isn't in it yet).
    chats.elementosDeElla = [{ clave: "t9:lenPedidos", t: 1, tipo: "lenPedidos", refs: [{ filaId: "f2", projectId: "p9" }] }];
    const { pedir } = await paint();
    await act(async () => {});
    const cards = () => chatProps.ella?.lenCards as { projectGone: (id: string) => boolean; onCompare: (r: { filaId: string; projectId: string }) => void };
    expect(cards().projectGone("p1")).toBe(false);
    expect(cards().projectGone("p9")).toBe(true);
    chats.elementosDeElla = [];
    await act(async () => cards().onCompare({ filaId: "f2", projectId: "p9" }));
    await act(async () => {});
    expect(pedir.mock.calls.some(([r]) => String(r).includes("p9"))).toBe(false);
    expect(host.querySelector(".ini-pagina.is-on")).toBeNull();
  });

  it("🔴 answering Len's question from what he did sends it to Len, and closes it", async () => {
    await paint();
    const enviado = vi.fn();
    chats.mandarALen = enviado;
    const cards = chatProps.ella?.lenCards as { onOpen: (r: { filaId: string; projectId: string }) => void };
    await act(async () => cards.onOpen({ filaId: "f1", projectId: "p1" }));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-len-turn-answer]")!.click());
    expect(enviado).toHaveBeenCalledWith("Azul");
    expect(host.querySelector("[data-len-turn]")).toBeNull();
    expect(chatProps.len).toBeNull();
  });

  it("🔴 Len's own turn on this page ended on a question: her bar says so, and the page's «Contestar» opens it", async () => {
    chats.lenPregunta = true;
    const asked = { tool: "ask_user_question", status: "done", summary: "", preguntas: [{ id: "q", question: "¿Azul?" }] };
    const conPregunta = { ...proyecto, chatHistory: [{ id: "f5", userText: "encargo", assistantReasoning: "Una duda:", status: "applied", actions: [asked] }] };
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [proyecto] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ enabled: true, assistants: [LUCIA] })
            : ruta.startsWith("/api/assistants/a1/chat")
              ? Response.json({ chatHistory: [] })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: conPregunta }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    expect(barra().textContent).toContain("lenPregunta");
    await act(async () => accionesDeLaPagina().find((b) => b.textContent === "contestar")!.click());
    expect(host.querySelector('[data-len-turn="f5"]')).not.toBeNull();
  });

  it("🔴 «Ver en el chat» from Entregado opens what Len did, not Len's chat", async () => {
    await paint();
    await entradaDelMenu("entregado");
    await act(async () => entregado.irAlChat!("p1", "f7"));
    await act(async () => {});
    expect(host.querySelector('[data-len-turn="f7"]')).not.toBeNull();
    expect(chatProps.len).toBeNull();
  });

  describe("a project she doesn't serve (§5.6)", () => {
    const CAFE = { id: "p2", title: "Café", subdomain: null, publishedAt: null, updatedAt: "2026-11-08" };
    const TIENDA = { id: "p9", title: "Tienda", subdomain: null, publishedAt: null, updatedAt: "2026-11-07", compartido: { rol: "editor" } };
    async function paintMany(asistentes: unknown[]) {
      const pedir = vi.fn(async (ruta: string, init?: RequestInit) =>
        ruta === "/api/projects"
          ? Response.json({ projects: [proyecto, CAFE, TIENDA] })
          : ruta.endsWith("/preview")
            ? Response.json({ enabled: true, token: "vista" })
            : ruta === "/api/assistants"
              ? Response.json({ enabled: true, assistants: asistentes })
              : ruta === "/api/assistants/a1/projects" && init?.method === "POST"
                ? Response.json({ projectId: "p2" }, { status: 201 })
                : ruta.startsWith("/api/assistants/a1/chat")
                  ? Response.json({ chatHistory: [] })
                  : ruta.startsWith("/api/tools?")
                    ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                    : ruta === "/api/projects/p2"
                      ? Response.json({ project: { ...CAFE, chatHistory: [] } })
                      : ruta === "/api/projects/p9"
                        ? Response.json({ project: { ...TIENDA, chatHistory: [] } })
                        : Response.json({ project: proyecto }),
      );
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
      await act(async () => {});
      await abrirMenu();
      return pedir;
    }
    const fila = (id: string) => host.querySelector<HTMLButtonElement>(`[data-menu-pagina="${id}"]`)!;

    it("abrir un proyecto no cambia su asistente y la asignación se hace desde su hoja", async () => {
      const pedir = await paintMany([LUCIA]);
      expect(fila("p2").textContent).toContain("sinAsistente");
      expect(host.querySelector(".ini-cajon")?.textContent).not.toContain("queLoAtienda");
      await act(async () => fila("p2").click());
      expect(pedir.mock.calls.some(([r, i]) => r === "/api/assistants/a1/projects" && i?.method === "POST")).toBe(false);
      const boton = host.querySelector<HTMLButtonElement>('[data-junto-hoja="p2"] button')!;
      expect(boton.textContent).toBe("queLoAtienda");
      await act(async () => boton.click());
      const post = pedir.mock.calls.find(([r, i]) => r === "/api/assistants/a1/projects" && (i as RequestInit | undefined)?.method === "POST");
      expect(JSON.parse(String((post![1] as RequestInit).body))).toEqual({ projectId: "p2", onPage: false });
      expect(pedir.mock.calls.filter(([r]) => r === "/api/assistants").length).toBeGreaterThan(1);
    });

    it("muestra quién atiende el proyecto y permite cambiar de asistente desde su hoja", async () => {
      const MARTA = { ...LUCIA, id: "a2", name: "Marta", slug: "marta", projectId: "p2", projectIds: ["p2"] };
      await paintMany([LUCIA, MARTA]);
      expect(fila("p2").textContent).toContain("loAtiende");
      await act(async () => fila("p2").click());
      const cambiar = host.querySelector<HTMLButtonElement>('[data-junto-hoja="p2"] button')!;
      expect(cambiar.textContent).toBe("cambiarA");
      await act(async () => cambiar.click());
      expect(localStorage.getItem("len-asistente")).toBe("a2");
    });

    it("someone else's project is only to look at", async () => {
      await paintMany([LUCIA]);
      expect(fila("p9").textContent).toContain("soloParaVer");
      await act(async () => fila("p9").click());
      const junto = host.querySelector<HTMLElement>('[data-junto-hoja="p9"]')!;
      expect(junto.textContent).toBe("soloParaVer");
      expect(junto.querySelector("button")).toBeNull();
    });

    it("🔴 the page screen of a project she doesn't serve offers to take it", async () => {
      localStorage.setItem("len-proyecto", "p2");
      await paintMany([LUCIA]);
      const enLaHoja = host.querySelector<HTMLElement>('.ini-pagina [data-junto-hoja="p2"]');
      expect(enLaHoja?.querySelector("button")?.textContent).toBe("queLoAtienda");
    });

    it("identifica también los proyectos que ya atiende la asistente actual", async () => {
      await paintMany([LUCIA]);
      expect(fila("p1").textContent).toContain("loAtiende");
    });
  });

  it("🔴 a Len push for a project opens that project with HER chat, never his", async () => {
    await paint();
    await act(async () => (aviso.abrir as unknown as (id: string, panel?: string) => void)("p1", "chat"));
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Lucía" } });
    expect(chatProps.len).toBeNull();
  });

  it("her face at the top of the side menu opens her place", async () => {
    await paint();
    await abrirMenu();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-menu-ella]")!.click());
    expect(host.querySelector('[data-assistant-tab="a1"]')).not.toBeNull();
  });

  describe("meeting her (§5.1)", () => {
    it("🔴 without assistants, the creator opens over Len's chat; «Ahora no» leaves it with an invitation among the suggestions", async () => {
      await paint([]);
      expect(host.querySelector('[data-welcome="p1"]')).not.toBeNull();
      await act(async () => bienvenida.props!.onNotNow());
      expect(host.querySelector("[data-welcome]")).toBeNull();
      expect(localStorage.getItem("len-bienvenida")).toBe("1");
      expect(barra().textContent).toContain("Len");
      const invitar = host.querySelector<HTMLButtonElement>('[data-sugerencia="conocer"]');
      expect(invitar?.textContent).toBe("conoceATuAsistente");
      await act(async () => invitar!.click());
      expect(host.querySelector('[data-welcome="p1"]')).not.toBeNull();
    });

    // Final review, I6.
    it("🔴 while her person's assistants can't be read, no welcome: today's app", async () => {
      const pedir = vi.fn(async (ruta: string) =>
        ruta === "/api/projects"
          ? Response.json({ projects: [proyecto] })
          : ruta.endsWith("/preview")
            ? Response.json({ enabled: true, token: "vista" })
            : ruta === "/api/assistants"
              ? new Response("boom", { status: 500 })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: proyecto }),
      );
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
      await act(async () => {});
      expect(host.querySelector("[data-welcome]")).toBeNull();
      expect(barra().textContent).toContain("Len");
    });

    it("🔴 created, the welcome closes even if reading her back fails", async () => {
      let fail = false;
      const pedir = vi.fn(async (ruta: string) =>
        ruta === "/api/projects"
          ? Response.json({ projects: [proyecto] })
          : ruta.endsWith("/preview")
            ? Response.json({ enabled: true, token: "vista" })
            : ruta === "/api/assistants"
              ? fail ? new Response("boom", { status: 500 }) : Response.json({ enabled: true, assistants: [] })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: proyecto }),
      );
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
      await act(async () => {});
      expect(host.querySelector("[data-welcome]")).not.toBeNull();
      fail = true;
      await act(async () => bienvenida.props!.onCreated("a1"));
      expect(host.querySelector("[data-welcome]")).toBeNull();
    });

    it("created, she is the app: chosen on this phone and read again", async () => {
      const { pedir } = await paint([]);
      const reads = () => pedir.mock.calls.filter(([r]) => r === "/api/assistants").length;
      const before = reads();
      await act(async () => bienvenida.props!.onCreated("a1"));
      expect(localStorage.getItem("len-asistente")).toBe("a1");
      expect(reads()).toBe(before + 1);
    });
  });

  it("🔴 the app of today when she isn't there: Len's home chat, with his call", async () => {
    localStorage.setItem("len-bienvenida", "1");
    await paint([]);
    expect(barra().textContent).toContain("Len");
    expect(chatProps.len).toHaveProperty("onLlamar");
    expect(chatProps.len).not.toBeNull();
    expect(chatProps.ella).toBeNull();
  });
});

it("🔴 the creator's home is a project of yours, never a shared one", async () => {
  const COMPARTIDO = { id: "p9", title: "De Ana", subdomain: null, publishedAt: null, updatedAt: "2026-11-10", compartido: { rol: "editor" }, chatHistory: [] };
  const MIO = { id: "p1", title: "Pan", subdomain: null, publishedAt: null, updatedAt: "2026-11-01", chatHistory: [] };
  localStorage.setItem("len-proyecto", "p9");
  const pedir = vi.fn(async (ruta: string) =>
    ruta === "/api/projects"
      ? Response.json({ projects: [COMPARTIDO, MIO] })
      : ruta.endsWith("/preview")
        ? Response.json({ enabled: true, token: "vista" })
        : ruta === "/api/assistants"
          ? Response.json({ enabled: true, assistants: [] })
          : ruta.startsWith("/api/tools?")
            ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
            : Response.json({ project: ruta.endsWith("/p9") ? COMPARTIDO : MIO }),
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
  await act(async () => {});
  expect(host.querySelector("[data-welcome]")?.getAttribute("data-welcome")).toBe("p1");
});

// AGENTS FOR EVERYONE, delivery 4 (spec local 2026-11-19-agentes-para-todos, §1 and §6.8): someone who never made a page
// and made an agent opens the phone. Their agents live in their hidden space, which isn't in the list of pages: the app
// is their agents, not «Aún no tienes páginas».
describe("no pages: your agents are the app", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    chatProps.ella = null;
  });
  const look = { v: 1, shape: "drop", color: "#f4a48b", eyes: "oval", eyewear: "none", accessory: "none" } as const;
  const CHEF = { id: "a3", name: "Chef Rosa", slug: "chef-rosa", look, color: "#f4a48b", tone: "friendly", projectId: "space", projectIds: ["space"] };
  const ANA = { ...CHEF, id: "a4", name: "Teacher Ana", slug: "teacher-ana" };
  const OVERVIEW = { needsYou: [], working: [], scheduled: [], resolved: [], events: [] };
  async function paint(asistentes: (ruta: string) => Response | Promise<Response>, overview: unknown = OVERVIEW, suChat?: (ruta: string) => Response | undefined) {
    const pedir = vi.fn(async (ruta: string) =>
      suChat?.(ruta) ??
      (ruta === "/api/projects"
        ? Response.json({ projects: [] })
        : ruta === "/api/assistants"
          ? asistentes(ruta)
          : ruta === "/api/movil/tasks"
            ? Response.json(overview)
            : ruta.startsWith("/api/tools?")
              ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
              : Response.json({ chatHistory: [] })),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    return { pedir };
  }
  const agents = (list: unknown[], on = true) => () => Response.json({ enabled: true, agents: on, assistants: list });
  // The phone as Gemini (spec local 2026-11-28-movil-como-gemini): with no pages, the app's agent is the home chat and
  // the others are in the side menu.
  const tocarAgente = async (id: string) => { await abrirMenu(); await act(async () => host.querySelector<HTMLButtonElement>(`[data-menu-agente="${id}"]`)!.click()); };

  it("🔴 with no pages and two agents, the home is one of them, the menu lists both, and never «no pages»", async () => {
    await paint(agents([CHEF, ANA]));
    expect(chatProps.ella).toMatchObject({ inicio: true, asistente: { name: "Chef Rosa" } });
    await abrirMenu();
    expect([...host.querySelectorAll<HTMLElement>("[data-menu-agente]")].map((x) => x.dataset.menuAgente)).toEqual(["a3", "a4"]);
    expect(host.querySelector("[data-menu-pagina]")).toBeNull();
    expect(host.textContent).not.toContain("sinPaginas");
  });

  it("🔴 tapping one opens her chat and keeps her on this phone", async () => {
    await paint(agents([CHEF, ANA]));
    await tocarAgente("a4");
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Teacher Ana" }, projectId: "space" });
    expect(localStorage.getItem("len-asistente")).toBe("a4");
    // Delivery 4's deferred minor M2: with no page, her chat has no «Ver en tu página» to offer.
    expect(chatProps.ella).not.toHaveProperty("onVerPagina");
  });

  // Delivery 1 deferred it: opened first on the phone, a new agent's chat stayed empty — her place on the web sends her
  // file's first message by itself, the phone didn't.
  it("🔴 opening a new agent's chat sends her first message, once", async () => {
    chats.abiertaCon = [];
    await paint(agents([CHEF, ANA]), OVERVIEW, (ruta) => (ruta === "/api/assistants/a4/chat" ? Response.json({ chatHistory: [], startsWith: "¡Hola! Empecemos." }) : undefined));
    expect(chats.abiertaCon).toEqual([]);
    await tocarAgente("a4");
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Teacher Ana" } });
    expect(chats.abiertaCon).toEqual(["¡Hola! Empecemos."]);
  });

  // Final review of this pass: the app's agent's opening, read while her chat was closed, went to the next one tapped.
  // The home chat is always open now (spec local 2026-11-28-movil-como-gemini): the app's agent's opening goes when the
  // app opens, to her — and tapping another one sends nothing of hers again.
  it("🔴 one agent's opening never goes to another: tapping a different one sends nothing of hers", async () => {
    chats.abiertaCon = [];
    await paint(agents([CHEF, ANA]), OVERVIEW, (ruta) => (ruta === "/api/assistants/a3/chat" ? Response.json({ chatHistory: [], startsWith: "Hola, soy Chef Rosa." }) : undefined));
    expect(chats.abiertaCon).toEqual(["Hola, soy Chef Rosa."]);
    await tocarAgente("a4");
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Teacher Ana" } });
    expect(chats.abiertaCon).toEqual(["Hola, soy Chef Rosa."]);
  });

  it("🔴 a turn notice of an agent opens her chat with no pages", async () => {
    await paint(agents([CHEF, ANA]));
    await act(async () => aviso.asistente!("a3", { parte: "hablar", tarjeta: null }));
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Chef Rosa" } });
  });

  it("🔴 assistants not read yet: loading, never «no pages»; their read failed: today's empty screen", async () => {
    await paint(() => new Promise<Response>(() => {}));
    expect(host.textContent).toContain("cargandoPaginas");
    expect(host.textContent).not.toContain("sinPaginas");
    expect(host.querySelector("[data-agente]")).toBeNull();
    act(() => root.unmount());
    host.remove();
    await paint(() => new Response("no", { status: 500 }));
    expect(host.textContent).toContain("sinPaginas");
  });

  it("no pages and no agents: today's screen, with «Crear un agente» only when agents are on", async () => {
    await paint(agents([]));
    expect(host.textContent).toContain("sinPaginas");
    expect(host.querySelector("[data-crear-agente]")).not.toBeNull();
    act(() => root.unmount());
    host.remove();
    await paint(agents([], false));
    expect(host.textContent).toContain("sinPaginas");
    expect(host.querySelector("[data-crear-agente]")).toBeNull();
  });

  it("🔴 in «Tareas», an agent's run opens her chat", async () => {
    const run = { kind: "run", projectId: "space", projectTitle: "Chef Rosa", agentName: "Chef Rosa", agentSlug: "chef-rosa", text: "Receta", at: "2026-11-21T15:00:00.000Z", open: "chat", outcome: "done" };
    await paint(agents([CHEF, ANA]), { ...OVERVIEW, resolved: [run] });
    await entradaDelMenu("tareas");
    await act(async () => {});
    const fila = [...host.querySelectorAll<HTMLButtonElement>(".resumen-fila")].find((b) => b.textContent?.includes("Receta"))!;
    await act(async () => fila.click());
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Chef Rosa" } });
  });

  // Delivery 4's deferred minor M3: an agent made on the web after the app read its list has her runs in «Tareas»; her
  // row closed the panel and opened nothing. The list is read again and her chat opens.
  it("🔴 in «Tareas», the run of an agent made since the app opened: the list is read again and her chat opens", async () => {
    const LUIS = { ...CHEF, id: "a5", name: "Coach Luis", slug: "coach-luis" };
    const run = { kind: "run", projectId: "space", projectTitle: "Coach Luis", agentName: "Coach Luis", agentSlug: "coach-luis", text: "Rutina", at: "2026-11-21T15:00:00.000Z", open: "chat", outcome: "done" };
    let lecturas = 0;
    await paint(() => (++lecturas === 1 ? Response.json({ enabled: true, agents: true, assistants: [CHEF, ANA] }) : Response.json({ enabled: true, agents: true, assistants: [LUIS, CHEF, ANA] })), { ...OVERVIEW, resolved: [run] });
    await entradaDelMenu("tareas");
    await act(async () => {});
    const fila = [...host.querySelectorAll<HTMLButtonElement>(".resumen-fila")].find((b) => b.textContent?.includes("Rutina"))!;
    await act(async () => fila.click());
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Coach Luis" } });
  });

  // Final review I3: with no pages, an agent's `ask_len` starts Len in a new project, which the list read at opening
  // doesn't have. Its card must not say «Esa página ya no está en tu lista»; the list is read again, the app goes to
  // that page, and her chat stays open.
  it("🔴 a Len card of hers for a project not in the list yet: the list is read again, it isn't «gone», her chat stays open", async () => {
    chats.elementosDeElla = [];
    let lecturas = 0;
    const NUEVO = { id: "p-nuevo", title: "Tarjetas", subdomain: null, publishedAt: null, updatedAt: "2026-11-21", chatHistory: [] };
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: lecturas++ === 0 ? [] : [NUEVO] })
        : ruta === "/api/assistants"
          ? Response.json({ enabled: true, agents: true, assistants: [CHEF] })
          : ruta.endsWith("/preview")
            ? Response.json({ enabled: true, token: "vista" })
            : ruta === "/api/projects/p-nuevo"
              ? Response.json({ project: NUEVO })
              : ruta.startsWith("/api/tools?")
                ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ chatHistory: [] }),
    );
    const cliente = { pedir, avisarAlCerrar: vi.fn() };
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={cliente} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    await tocarAgente("a3");
    // Her turn passed something to Len, who started in a new project.
    chats.elementosDeElla = [{ clave: "t1:lenPedidos", t: 1, tipo: "lenPedidos", refs: [{ filaId: "f1", projectId: "p-nuevo" }] }];
    await act(async () => root.render(<PantallaPrincipal cliente={cliente} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    await act(async () => {});
    expect(pedir.mock.calls.filter(([ruta]) => ruta === "/api/projects").length).toBe(2);
    const lenCards = chatProps.ella!.lenCards as { projectGone: (pid: string) => boolean };
    expect(lenCards.projectGone("p-nuevo")).toBe(false);
    expect(chatProps.ella).toMatchObject({ abierto: true, asistente: { name: "Chef Rosa" } });
    chats.elementosDeElla = [];
  });

  // Final review I2: «Crear un agente» sends the person to the web; coming back, the agent they made is there.
  it("🔴 coming back to the app reads the agents again: one made on the web shows", async () => {
    let mine: unknown[] = [];
    await paint(() => Response.json({ enabled: true, agents: true, assistants: mine }));
    expect(host.textContent).toContain("sinPaginas");
    mine = [CHEF];
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => {});
    expect(chatProps.ella).toMatchObject({ asistente: { name: "Chef Rosa" } });
  });

  it("«Tareas» opens from your agents", async () => {
    const { pedir } = await paint(agents([CHEF]));
    await entradaDelMenu("tareas");
    await act(async () => {});
    expect(pedir.mock.calls.some(([ruta]) => ruta === "/api/movil/tasks")).toBe(true);
  });
});

// THE PHONE AS GEMINI (spec local 2026-11-28-movil-como-gemini): the plan's Review Focus, one test each.
describe("the home is the chat (Review Focus)", () => {
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })));
  afterEach(() => vi.unstubAllGlobals());
  const uno = { id: "p1", title: "Página uno", subdomain: null, publishedAt: null, updatedAt: "2026-11-28", chatHistory: [] };
  const dos = { ...uno, id: "p2", title: "Página dos" };
  async function paint() {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects"
        ? Response.json({ projects: [uno, dos] })
        : ruta.endsWith("/preview")
          ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants"
            ? Response.json({ enabled: true, agents: true, assistants: [] })
            : ruta.startsWith("/api/tools?")
              ? Response.json({ tools: [], paid: true, person: { name: "Jesús Bernal" } })
              : ruta.endsWith("/p2")
                ? Response.json({ project: dos })
                : Response.json({ project: uno }),
    );
    localStorage.setItem("len-bienvenida", "1");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
    return { pedir };
  }

  it("🔴 Len's chat follows the page you open, and «Nombre ▾» names it", async () => {
    await paint();
    expect(chatProps.len).toMatchObject({ inicio: true, projectId: "p1" });
    expect(host.querySelector("[data-quien]")!.textContent).toContain("Página uno");
    await abrirPagina("p2");
    await act(async () => {});
    expect(chatProps.len).toMatchObject({ projectId: "p2" });
    expect(host.querySelector("[data-quien]")!.textContent).toContain("Página dos");
    expect(host.querySelector(".ini-pagina.is-on")).not.toBeNull();
  });

  it("🔴 a push for «Publicar» opens the page screen with the panel over it", async () => {
    await paint();
    await act(async () => (aviso.abrir as unknown as (id: string, panel?: string) => void)("p1", "gestion"));
    await act(async () => {});
    expect(host.querySelector(".ini-pagina.is-on")).not.toBeNull();
    expect(host.querySelector("#gestion-titulo")).not.toBeNull();
  });

  it("🔴 nothing lost: the page screen has ask, publish, before/now and team; the account has notices and sign out", async () => {
    await paint();
    const acciones = [...host.querySelectorAll<HTMLElement>(".ini-pagina-acciones [data-pedir-cambio], .ini-pagina-acciones [data-pagina-gestion], .ini-pagina-acciones [data-pagina-comparar], .ini-pagina-acciones [data-pagina-equipo]")];
    expect(acciones).toHaveLength(4);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-cuenta]")!.click());
    expect(host.querySelector("[data-cuenta-salir]")).not.toBeNull();
    expect(host.querySelector("[data-cuenta-tu-len]")).not.toBeNull();
    expect(host.querySelector("[data-cuenta]")!.textContent).toBe("J");
  });

  it("the empty chat greets you by name; «Cambia algo de mi página» fills the box, never sends", async () => {
    chats.mandarALen = vi.fn();
    await paint();
    expect(host.querySelector("[data-vacio-del-chat] h2")!.textContent).toBe("saludo");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-sugerencia="pagina"]')!.click());
    expect((chatProps.len!.borrador as { texto: string }).texto).toBe("sugCambiarPaginaTexto");
    expect(chats.mandarALen).not.toHaveBeenCalled();
  });
});

// Final whole-branch review (28/11): what the reviewer found, each pinned before its fix.
describe("final review of the home as Gemini", () => {
  beforeEach(() => vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} })));
  afterEach(() => { vi.unstubAllGlobals(); aviso.recibido = null; });
  const uno = { id: "p1", title: "Página uno", subdomain: null, publishedAt: null, updatedAt: "2026-11-28", chatHistory: [] };
  const LUCIA = { id: "a1", name: "Lucía", slug: "lucia", look: { v: 1, shape: "drop", color: "#f4a48b", eyes: "oval", eyewear: "none", accessory: "none" } as const, color: "#f4a48b", tone: "friendly", projectId: "p1", projectIds: ["p1"] };
  async function paint(asistentes: unknown[]) {
    const pedir = vi.fn(async (ruta: string) =>
      ruta === "/api/projects" ? Response.json({ projects: [uno] })
        : ruta.endsWith("/preview") ? Response.json({ enabled: true, token: "vista" })
          : ruta === "/api/assistants" ? Response.json({ enabled: true, agents: false, assistants: asistentes })
            : ruta.startsWith("/api/assistants/a1/chat") ? Response.json({ chatHistory: [] })
              : ruta.startsWith("/api/tools?") ? Response.json({ tools: [], paid: true, person: { name: "Ana" } })
                : Response.json({ project: uno }),
    );
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<PantallaPrincipal cliente={{ pedir, avisarAlCerrar: vi.fn() }} idioma="es" onSalir={vi.fn()} />));
    await act(async () => {});
  }

  it("🔴 I1: a notice received with the app open shows on the home, not only inside the account menu", async () => {
    aviso.recibido = { titulo: "Len terminó", cuerpo: "Tu página" };
    await paint([LUCIA]);
    expect(host.querySelector(".ini-aviso-recibido .len-avisos-recibido")?.textContent).toContain("Len terminó");
  });

  it("🔴 I2: her tab over the home chat is not covered (her figure moves)", async () => {
    await paint([LUCIA]);
    await abrirMenu();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-menu-ella]")!.click());
    expect(host.querySelector('[data-assistant-tab="a1"]')!.getAttribute("data-cubierta")).toBe("false");
  });

  it("🔴 I4: a push that names a page and no panel opens that page's screen", async () => {
    await paint([LUCIA]);
    await act(async () => aviso.abrir!("p1"));
    await act(async () => {});
    expect(host.querySelector(".ini-pagina.is-on")).not.toBeNull();
  });

  it("🔴 I5: «Conoce a tu asistente» stays in the side menu while the welcome was set aside", async () => {
    localStorage.setItem("len-bienvenida", "1");
    await paint([]);
    await abrirMenu();
    expect(host.querySelector('[data-menu-entrada="conocer"]')).not.toBeNull();
  });
});
