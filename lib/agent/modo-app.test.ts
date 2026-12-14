// @vitest-environment node
// LEN EN UNA APP WEB (F3 de la spec local 2026-10-07-apps): lo que lee cuando el
// proyecto es una app, y que lo de una página no se mueve por ello.
import { describe, expect, it, vi } from "vitest";
import { buildAgentSystemPrompt, buildFunctionDeclarations } from "./catalog";
import { buildManualDeLaPlataforma, documentosDeLaPlataforma, textoDeLaPlataforma } from "./manual-de-la-plataforma";
import { GUIA_DE_LA_APP, HERRAMIENTAS_QUE_CAMBIAN_EN_UNA_APP, promptDeLaApp } from "./modo-app";
import { CARPETA_AGENTES, CARPETA_SKILLS, RUTA_GUIA, RUTA_LIBRERIAS, RUTA_MANUAL } from "./ficheros/manual";
import { summarizeProjectState } from "./tools";
import { CATALOGO_ACTUAL, catalogo } from "@/lib/apps/dependencias";
import { RESOURCE_TOOL_NAMES } from "@/lib/mcp-connectors/turn";

const APP = { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.jsx" };
const ENV = { OPENLEN_TERMINAL: "0", OPENLEN_UNIFIED_PROJECT: "0" };

describe("el prompt de sistema de una app", () => {
  const pagina = buildAgentSystemPrompt(ENV);
  const app = buildAgentSystemPrompt(ENV, "len", APP);

  it("sin app, el de siempre: byte a byte", () => {
    expect(buildAgentSystemPrompt(ENV, "len", null)).toBe(pagina);
  });

  it("dice que es una app, y deja de decir lo que en una app es falso", () => {
    expect(app).toMatch(/THIS project is a web app: React code in \/src/);
    expect(app).toMatch(/THE APP IS FILES:/);
    expect(app).not.toMatch(/each project is a site made of HTML files/);
    expect(app).not.toMatch(/THE SITE IS FILES/);
    expect(app).not.toMatch(/A new page is a Write to \/<slug>\/index\.html/);
    expect(app).not.toMatch(/What a page can do is not limited/);
    expect(app).toMatch(/Screens are hash routes \(\/#\/sales\)/);
    expect(app).toMatch(/Never a \/<slug>\/index\.html/);
    expect(app).toMatch(/<script type="module" src="\/src\/main\.jsx">/);
    expect(app).toMatch(/supabase\.rpc/);
  });

  // Desde los planes 02 (empaquetador) y 04 (pruebas) hay paquete, npm test y
  // npm run build: el prompt de la app decía «There is no npm and no build to
  // run» (visto el 10/10 tras el ensayo de caja).
  it("🔴 no dice que no hay npm ni build: hay empaquetador, y npm test / npm run build corren de verdad", () => {
    expect(app).not.toMatch(/There is no npm and no build/);
    expect(app).not.toMatch(/compiles each one as it is served/);
    expect(app).toMatch(/npm test/);
    expect(app).toMatch(/npm run build/);
  });

  it("🔴 la conducta es la MISMA: TONO, la memoria y lo que lees es dato, enteros", () => {
    const seccion = (texto: string, desde: string, hasta: string) => texto.slice(texto.indexOf(desde), texto.indexOf(hasta, texto.indexOf(desde)));
    expect(seccion(app, "TONE:", "HOW TO WORK:")).toBe(seccion(pagina, "TONE:", "HOW TO WORK:"));
    expect(app.slice(app.indexOf("MEMORY IS TWO FILES"))).toBe(pagina.slice(pagina.indexOf("MEMORY IS TWO FILES")));
    // Y las viñetas de CÓMO TRABAJAR que no hablan de la página.
    for (const v of ["- You don't ask permission for what you were already asked to do", "- A single response can carry several tool calls."]) {
      expect(app).toContain(v);
    }
  });

  it("sus datos no se inventan: se piden o se meten desde la app", () => {
    expect(app).toMatch(/never invented or guessed/);
    expect(app).toMatch(/obviously examples/);
  });

  it("si el prompt de la página cambia de redacción, LANZA en vez de mandar uno a medias", () => {
    expect(() => promptDeLaApp("You are Len.", APP)).toThrow(/la marca/);
  });
});

describe("el manual de una app con el catálogo 2026-11 (apps 2026-11, tarea 6)", () => {
  const nuevo = buildManualDeLaPlataforma(ENV, "len", { catalogo: "2026-11", entrada: "/src/main.jsx" });
  const viejo = buildManualDeLaPlataforma(ENV, "len", { catalogo: "2026-10", entrada: "/src/main.jsx" });

  it("nombra radix-ui y shadcn, y no lista los @radix-ui sueltos", () => {
    expect(nuevo).toContain("· radix-ui — ");
    // Cómo se usa shadcn aquí, no sólo su nombre (que ya sale en la línea de radix-ui).
    expect(nuevo).toMatch(/shadcn\/ui works as usual[^\n]*\/src\/components\/ui[^\n]*cn\(\)/);
    expect(nuevo).not.toMatch(/· @radix-ui\/react-dialog — /);
  });

  it("dice que una hoja puede usar @layer y @apply, y que el tailwind.config es datos, sin require ni plugins", () => {
    expect(nuevo).toMatch(/@layer and @apply/);
    expect(nuevo).toMatch(/no require\(\) and no plugins/);
    expect(nuevo).toMatch(/tailwindcss-animate is not available/);
  });

  it("🔴 dice que es Tailwind 3: el CSS de shadcn v4 (@import \"tailwindcss\", @theme) no funciona aquí", () => {
    expect(nuevo).toMatch(/Tailwind CSS 3/);
    expect(nuevo).toMatch(/@theme/);
    expect(nuevo).toMatch(/@import "tailwindcss"/);
  });

  it("con 2026-10 no promete shadcn (no tiene sus paquetes)", () => {
    expect(viejo).not.toMatch(/shadcn\/ui works as usual/);
    expect(viejo).not.toContain("· radix-ui — ");
  });
});

// 🔴 LOS NOMBRES, LOS DE ESA APP (Jesús, 10/10): las apps nacen en TSX, y las que
// ya existen (Holi) siguen en JSX. Lo que lee Len nombra los ficheros que tiene.
describe("los ficheros que nombran el prompt y el manual: los de ESA app", () => {
  const TSX = { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" };
  it("una app que nació en TSX lee App.tsx y supabase.ts", () => {
    for (const t of [buildAgentSystemPrompt(ENV, "len", TSX), buildManualDeLaPlataforma(ENV, "len", TSX)]) {
      expect(t).toContain("/src/App.tsx");
      expect(t).toContain("/src/lib/supabase.ts");
      expect(t).not.toMatch(/App\.jsx|supabase\.js\b/);
    }
  });
  it("una que nació en JSX sigue leyendo App.jsx y supabase.js", () => {
    for (const t of [buildAgentSystemPrompt(ENV, "len", APP), buildManualDeLaPlataforma(ENV, "len", APP)]) {
      expect(t).toContain("/src/App.jsx");
      expect(t).toContain("/src/lib/supabase.js");
      expect(t).not.toMatch(/App\.tsx|supabase\.ts\b/);
    }
  });
});

describe("el manual de una app (/AGENTS.md)", () => {
  const manual = buildManualDeLaPlataforma(ENV, "len", APP);

  it("dice cómo se escriben y se corren las pruebas (plan 04)", () => {
    expect(manual).toMatch(/TESTS: vitest and Testing Library/);
    expect(manual).toMatch(/npm test/);
    expect(manual).toMatch(/vi\.mock/);
    expect(manual).not.toMatch(/there is no npm test yet/);
  });

  it("dice que tipos y lint llegan solos, y cómo correrlos (plan 03)", () => {
    expect(manual).toMatch(/TYPES AND LINT/);
    expect(manual).toMatch(/npx tsc --noEmit/);
    expect(manual).toMatch(/npm run lint/);
    expect(manual).toMatch(/don't stop the app or the publish/);
  });

  it("🔴 no dice que no hay empaquetador ni npm, y las pruebas de /tests son de vitest, no de Playwright", () => {
    expect(manual).not.toMatch(/There is no bundler/);
    expect(manual).not.toMatch(/the browser joins them through their imports/);
    expect(manual).not.toMatch(/there is no npm here/);
    expect(manual).not.toMatch(/Playwright/);
    expect(manual).toMatch(/\/tests holds tests too \(vitest/);
  });

  it("dice que la app va empaquetada y qué hace npm run build (plan 02)", () => {
    expect(manual).toMatch(/BUILD: the app is served as ONE bundle/);
    expect(manual).toMatch(/npm run build/);
  });

  it("nombra cada paquete de SU catálogo, y nada de las librerías de las páginas", () => {
    for (const d of catalogo(APP.catalogo)!.dependencias) {
      // Los `@radix-ui/react-*` sueltos no: el manual nombra `radix-ui`.
      if (d.hiddenFromManual) expect(manual).not.toContain(`· ${d.especificador} — `);
      else expect(manual).toContain(`· ${d.especificador} — `);
    }
    expect(manual).not.toMatch(/libs\.openlen\.com|cdn\.jsdelivr\.net\/npm\/@supabase/);
    expect(manual).not.toContain(RUTA_LIBRERIAS);
  });

  it("🔴 no dice lo que en una app es falso: «un solo <!doctype html>», «sin JSX», «cada <form> se conecta solo»", () => {
    expect(manual).not.toMatch(/No JSX/);
    expect(manual).not.toMatch(/ONE complete, self-contained/);
    expect(manual).not.toMatch(/^- Forms work:/m);
    // Un formulario de la app llega a la bandeja si su código lo manda a la URL
    // que pone OpenLen (lib/apps/form-url.ts); nadie lo reescribe al publicar.
    expect(manual).toMatch(/import.meta.env.VITE_OPENLEN_FORM_URL/);
    expect(manual).not.toMatch(/An app's forms don't reach the user's email/);
  });

  it("el backend es la sección de la página entera, con supabase-js importado de /src/lib/supabase.js", () => {
    const deLaPagina = buildManualDeLaPlataforma(ENV);
    const backend = (t: string) => t.slice(t.indexOf("THE BACKEND (Supabase):"), t.indexOf("\n\n", t.indexOf("- You work on the TEST database")));
    expect(backend(manual)).toContain('import { supabase } from "@/lib/supabase"');
    expect(backend(manual)).not.toContain("<script src=");
    // El resto de la sección, igual palabra por palabra.
    const sinLaLinea = (t: string) => backend(t).split("\n").filter((l) => !/^- In the (page|app)/.test(l)).join("\n");
    expect(sinLaLinea(manual)).toBe(sinLaLinea(deLaPagina));
  });

  it("las clases de Tailwind enteras, las pantallas por hash y los errores con su línea", () => {
    expect(manual).toMatch(/written WHOLE/);
    expect(manual).toMatch(/The address is \/#\/sales/);
    expect(manual).toMatch(/comes back in <new-diagnostics> with its file and line/);
  });

  it("Read de /AGENTS.md y de la guía devuelve los de la app; la de librerías no existe en una app", () => {
    expect(textoDeLaPlataforma(RUTA_MANUAL, "len", APP)).toBe(buildManualDeLaPlataforma(process.env, "len", APP));
    // Con las skills encendidas, la guía de la app es la skill frontend-design (spec local
    // 2026-10-27-len-five-skills): /.openlen/docs no sirve nada.
    expect(textoDeLaPlataforma("/.openlen/skills/frontend-design/SKILL.md", "len", APP)).toContain(GUIA_DE_LA_APP);
    // Ni los tipos de subagente de OpenLen (/.openlen/agents, b120f64d4), que se sirven con las skills.
    expect(Object.keys(documentosDeLaPlataforma(APP)).filter((r) => !r.startsWith(`${CARPETA_SKILLS}/`) && !r.startsWith(`${CARPETA_AGENTES}/`))).toEqual([]);
    // Con ellas apagadas, como siempre.
    vi.stubEnv("OPENLEN_SKILLS", "0");
    try {
      expect(textoDeLaPlataforma(RUTA_GUIA, "len", APP)).toBe(GUIA_DE_LA_APP);
      expect(textoDeLaPlataforma(RUTA_LIBRERIAS, "len", APP)).toBeNull();
      expect(Object.keys(documentosDeLaPlataforma(APP)).filter((r) => !r.startsWith(`${CARPETA_AGENTES}/`))).toEqual([RUTA_GUIA]);
      expect(textoDeLaPlataforma(RUTA_LIBRERIAS)).not.toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("las herramientas en una app", () => {
  const pagina = buildFunctionDeclarations(ENV);
  const app = buildFunctionDeclarations(ENV, {}, "len", APP);
  const de = (lista: Record<string, unknown>[], nombre: string) => lista.find((d) => d.name === nombre) as {
    description: string;
    parameters: { properties: Record<string, unknown> };
  };

  it("las MISMAS herramientas, en el mismo orden, menos convert_to_app (una app ya lo es)", () => {
    expect(app.map((d) => d.name)).toEqual(pagina.map((d) => d.name).filter((n) => n !== "convert_to_app"));
    expect(pagina.map((d) => d.name)).toContain("convert_to_app");
  });

  it("mirar y usar abren una PANTALLA (#/ruta), no una página", () => {
    for (const n of ["view_page", "use_page"]) {
      expect(de(app, n).parameters.properties).toHaveProperty("screen");
      expect(de(app, n).parameters.properties).not.toHaveProperty("file_path");
      expect(de(pagina, n).parameters.properties).toHaveProperty("file_path");
    }
  });

  it("deshacer es el turno anterior entero, sin fichero que elegir", () => {
    expect(de(app, "undo_last_change").description).toMatch(/Undoes your PREVIOUS turn whole/);
    expect(de(app, "undo_last_change").parameters.properties).toEqual({});
  });

  it("publish no acepta idiomas (languages): una app no se traduce sola", () => {
    expect(de(app, "publish").parameters.properties).not.toHaveProperty("languages");
    expect(de(app, "publish").description).toMatch(/without translations/);
    expect(de(pagina, "publish").parameters.properties).toHaveProperty("languages");
  });

  it("sin app, las de siempre", () => {
    expect(buildFunctionDeclarations(ENV, {}, "len", null)).toEqual(pagina);
  });

  it("🔴 bash, en una app: npm test, npm run build, npm run lint y npx tsc existen, y /tests es de vitest; en una página, como siempre", () => {
    const CON_TERMINAL = { OPENLEN_TERMINAL: "1", OPENLEN_UNIFIED_PROJECT: "0" };
    const bashApp = de(buildFunctionDeclarations(CON_TERMINAL, {}, "len", APP), "bash").description;
    const bashPagina = de(buildFunctionDeclarations(CON_TERMINAL), "bash").description;
    expect(bashApp).not.toMatch(/no node, npm, pip or git/);
    expect(bashApp).toMatch(/no node or pip \(in this app, npm install, npm uninstall, npm test, npm run build, npm run lint and npx tsc are OpenLen's real ones: \/AGENTS\.md says how\), but git/);
    expect(bashApp).toMatch(/npm test, npm run build, npm run lint and npx tsc/);
    expect(bashApp).not.toMatch(/Playwright/);
    expect(bashApp).toMatch(/\/tests holds the app's tests \(vitest\)/);
    expect(bashPagina).toMatch(/no node, npm or pip, but git/);
    expect(bashPagina).toMatch(/Playwright/);
    // NPM ABIERTO: el /node_modules que se lee, sólo en una app.
    expect(bashApp).toMatch(/- \/node_modules: the installed packages, read-only: each one's package\.json and its type declarations/);
    expect(bashApp).toMatch(/\n- \/tmp: scratch space/);
    expect(bashPagina).not.toMatch(/node_modules/);
  });

  it("bash in an app without git: the old sentence still gets its npm clause", () => {
    const bashApp = de(buildFunctionDeclarations({ OPENLEN_TERMINAL: "1", OPENLEN_GIT: "0", OPENLEN_UNIFIED_PROJECT: "0" }, {}, "len", APP), "bash").description;
    expect(bashApp).toMatch(/no node, pip or git \(in this app, npm install/);
  });
});

describe("el estado del proyecto en una app", () => {
  const fila = {
    title: "Caja",
    subdomain: null,
    publishedAt: null,
    data: { html: "<div id=root></div>", app: APP },
    ficherosDeLaCarpeta: ["/src/main.jsx", "/src/App.jsx", "/LEN.md", "/.len/memory/tono.md", "/supabase/migrations/1_a.sql"],
  };

  it("lista el código de la app y dice que es una app; sin «página abierta»", () => {
    const estado = summarizeProjectState(fila);
    expect(estado.ficheros).toEqual(["/index.html", "/src/App.jsx", "/src/main.jsx", "/supabase/migrations/1_a.sql"]);
    expect(estado.app).toEqual({ entrada: "/src/main.jsx", catalogo: CATALOGO_ACTUAL });
    expect(estado).not.toHaveProperty("abierta_en_el_editor");
  });

  it("en una página, el estado de siempre (la carpeta no entra)", () => {
    vi.stubEnv("OPENLEN_UNIFIED_PROJECT", "0");
    try {
      const estado = summarizeProjectState({ ...fila, data: { html: "<p>hola</p>" } });
      expect(estado.ficheros).toEqual(["/index.html"]);
      expect(estado.abierta_en_el_editor).toBe("/index.html");
      expect(estado).not.toHaveProperty("app");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// 🔴 LOS NOMBRES QUE USA. El modo app reconoce herramientas POR SU NOMBRE y las
// nombra en su prompt y su manual. Si el catálogo las renombra (hay una rama
// que las pasa al inglés) y esto no, nada falla: la app recibe la herramienta
// de una página y Len lee nombres que no existen. Estas dos pruebas lo cazan.
describe("los nombres que usa el modo app", () => {
  const app = buildFunctionDeclarations(ENV, {}, "len", APP);
  const declaradas = new Set(app.map((d) => String(d.name)));

  it("cada herramienta que cambia en una app existe en el catálogo (con la terminal encendida, como en producción: bash sólo existe con ella)", () => {
    const conTerminal = new Set(buildFunctionDeclarations({ OPENLEN_TERMINAL: "1", OPENLEN_UNIFIED_PROJECT: "0" }, {}, "len", APP).map((d) => String(d.name)));
    for (const n of HERRAMIENTAS_QUE_CAMBIAN_EN_UNA_APP) expect(conTerminal.has(n), n).toBe(true);
  });

  it("todo lo que parece el nombre de una herramienta en su prompt, su manual y su guía existe", () => {
    const texto = [
      buildAgentSystemPrompt(ENV, "len", APP),
      buildManualDeLaPlataforma(ENV, "len", APP),
      // Sin las skills: su código (Python) está lleno de nombres con guiones bajos que no son herramientas. Ni los
      // tipos de subagente (/.openlen/agents): su `disallowedTools` nombra las de una página (convert_to_app) a propósito.
      ...Object.entries(documentosDeLaPlataforma(APP))
        .filter(([r]) => !r.startsWith(`${CARPETA_SKILLS}/`) && !r.startsWith(`${CARPETA_AGENTES}/`))
        .map(([, t]) => t),
      ...app.map((d) => String(d.description ?? "")),
    ].join("\n");
    // Lo que tiene forma de nombre y NO es una herramienta: un parámetro, un
    // valor, un identificador de Postgres o un campo del estado del proyecto
    // (`env_vars`). Si una herramienta se renombra, su
    // nombre viejo cae aquí y la prueba lo dice.
    // `in_progress`: un estado de `todo_write` (la lista de progreso).
    // `store_domain`, `storefront_api`: fields of PROJECT STATE's `shopify`.
    // `agent_preset`: the `subagent` tool's parameter (spec local 2026-11-01-subagentes-de-len).
    // `after_seconds`, `every_seconds`: parameters of `schedule_create` (spec local 2026-10-29-tareas-programadas).
    // `doc_id`: a parameter of `artifact_data` (spec local 2026-11-22-artifacts-de-len).
    const NO_SON_HERRAMIENTAS = new Set(["doc_id", "blocked_reason", "sign_in_as", "postgres_changes", "supabase_realtime", "search_path", "by_date", "output_mode", "env_vars", "in_progress", "store_domain", "storefront_api", "agent_preset", "after_seconds", "every_seconds", "widget_id", "widget_ids"]);
    // Tools that exist only once the person has a connected MCP server (lib/mcp-connectors/turn.ts): the
    // manual names them for that case (3a69721b5), and a catalog built with no server doesn't declare them.
    // Taken from their source, so a rename there still shows up here.
    const CON_UN_SERVIDOR_MCP: ReadonlySet<string> = new Set(RESOURCE_TOOL_NAMES);
    const sueltos = [...new Set([...texto.matchAll(/\b[a-z]+(?:_[a-z0-9]+)+\b/g)].map((m) => m[0]))].filter(
      (t) => !declaradas.has(t) && !NO_SON_HERRAMIENTAS.has(t) && !CON_UN_SERVIDOR_MCP.has(t),
    );
    expect(sueltos).toEqual([]);
  });
});

describe("las variables de entorno en una app (spec local 2026-10-10)", () => {
  const manual = buildManualDeLaPlataforma(ENV, "len", APP);

  it("el manual dice de dónde salen, cuál manda y que nada es secreto", () => {
    expect(manual).toMatch(/import\.meta\.env works as in Vite, public values only/);
    expect(manual).toMatch(/env_vars in PROJECT STATE/);
    expect(manual).toMatch(/only \/\.env, only VITE_ names/);
    expect(manual).toMatch(/ask the owner to add it in Environment variables/);
  });

  // 🔴 Medido en un turno real (10/10): con «MODE, DEV and PROD» a secas, Len
  // supuso lo de Vite y le dijo al dueño que el lienzo va en «development». Aquí
  // es «production» en todas partes (`objetoEntorno`, lib/apps/compilador.ts).
  it("🔴 dice que MODE es production en todas partes, también en el lienzo", () => {
    expect(manual).toMatch(/MODE is "production", DEV false and PROD true everywhere, the canvas included/);
  });

  it("el estado nombra las del dueño con sus entornos, sin valores; sin ninguna o en una página, nada", () => {
    const fila = {
      title: "Caja",
      subdomain: null,
      publishedAt: null,
      data: { html: "", app: APP },
      envVars: { VITE_STRIPE: ["draft", "production"] as const },
    };
    expect(summarizeProjectState(fila).env_vars).toEqual({ VITE_STRIPE: ["draft", "production"] });
    expect(summarizeProjectState({ ...fila, envVars: {} })).not.toHaveProperty("env_vars");
    expect(summarizeProjectState({ ...fila, data: { html: "" } })).not.toHaveProperty("env_vars");
  });
});

describe("modo Diseño de las apps", () => {
  it("el manual de una app explica los cambios del panel de diseño; el de una página no", () => {
    const m = buildManualDeLaPlataforma(ENV, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" });
    expect(m).toContain("DESIGN CHANGES FROM THE CANVAS:");
    expect(m).toContain("with the app's own Tailwind classes");
    expect(m).toContain("goes where it is USED");
    expect(m).toContain("add its Google Fonts stylesheet to the shell's <head>");
    expect(m).toContain("say where it is changed");
    expect(m).toContain("view_page on that screen");
    expect(buildManualDeLaPlataforma(ENV)).not.toContain("DESIGN CHANGES FROM THE CANVAS:");
  });
});

describe("open npm in Len's manual", () => {
  it("🔴 says any npm package works, how it installs, and the gate's numbers; no longer that nothing else can be installed", () => {
    const m = buildManualDeLaPlataforma(ENV, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" });
    expect(m).toContain("Any other npm package works too");
    expect(m).toContain("npm install");
    expect(m).toContain("published in the last 7 days");
    expect(m).toContain("younger than 30 days");
    expect(m).not.toContain("Nothing else can be installed");
    expect(m).not.toContain("npm install isn't needed");
    expect(m).not.toContain("Nothing gets installed");
  });
});

// NOTIFICATIONS OF AN APP ON THE DESKTOP (spec local 2026-11-27-notificaciones-del-escritorio, §6): one paragraph in the
// app's manual, only while the desktop apps AND their notifications are both on, and never in a page's.
describe("desktop notifications in Len's manual", () => {
  const manual = (env: Record<string, string>, app: typeof APP | null = APP) => buildManualDeLaPlataforma({ ...ENV, ...env }, "len", app);
  const MARKER = "NOTIFICATIONS ON THE DESKTOP:";

  it("🔴 the paragraph appears with both switches on and not with either off", () => {
    const on = manual({});
    expect(on).toContain(MARKER);
    expect(on).toContain("window.openlenApp?.");
    expect(on).toContain('<script id="openlen-app-manifest" type="application/json">{"permissions":["notifications"]}</script>');
    expect(on).toContain('window.openlenApp?.permissions.request(["notifications"])');
    expect(on).toContain("window.openlenApp?.notification.show({ body })");
    // Each switch alone takes it away; only the literal "0" does.
    expect(manual({ OPENLEN_DESKTOP_APPS: "0" })).not.toContain(MARKER);
    expect(manual({ OPENLEN_DESKTOP_NOTIFICATIONS: "0" })).not.toContain(MARKER);
    expect(manual({ OPENLEN_DESKTOP_APPS: "0", OPENLEN_DESKTOP_NOTIFICATIONS: "0" })).not.toContain(MARKER);
    expect(manual({ OPENLEN_DESKTOP_APPS: "1", OPENLEN_DESKTOP_NOTIFICATIONS: "no" })).toContain(MARKER);
  });

  it("with a switch off the manual is the app's manual byte for byte: the paragraph is the only difference", () => {
    const on = manual({});
    const off = manual({ OPENLEN_DESKTOP_NOTIFICATIONS: "0" });
    const start = on.indexOf(MARKER);
    const end = on.indexOf("\n\n", start);
    expect(on.slice(0, start) + on.slice(end + 2)).toBe(off);
  });

  it("is short: the manual is cached, so it costs a few lines", () => {
    const on = manual({});
    const start = on.indexOf(MARKER);
    expect(start).toBeGreaterThan(-1);
    const paragraph = on.slice(start, on.indexOf("\n\n", start));
    expect(paragraph.split("\n").length).toBeLessThanOrEqual(6);
    expect(paragraph.length).toBeLessThan(1200);
  });

  // The facts, not the sentences: the wording may change, what it tells Len may not.
  const paragraph = () => {
    const on = manual({});
    const start = on.indexOf(MARKER);
    return on.slice(start, on.indexOf("\n\n", start));
  };

  it("it says where it works: the desktop window only while open (a tab of its page too), undefined everywhere else", () => {
    const p = paragraph();
    expect(p).toMatch(/only while its window is open/);
    expect(p).toMatch(/browser tab/);
    for (const elsewhere of ["canvas", "eyes", "published"]) expect(p).toContain(elsewhere);
    expect(p).toMatch(/undefined/);
    for (const code of ["EPERM", "EINVAL", "ENOTSUP"]) expect(p).toContain(code);
  });

  it("it says what an update does to the answer, as it is: a yes is asked again, a no stays", () => {
    const p = paragraph();
    expect(p).toMatch(/yes[^.]*asked again[^.]*updated/);
    expect(p).toMatch(/no stays no/);
  });

  it("a page's manual and the doc for converting a page never carry it", () => {
    expect(manual({}, null)).not.toContain("openlenApp");
    expect(Object.values(documentosDeLaPlataforma(null, ENV)).join("\n")).not.toContain("openlenApp");
  });
});

describe("A/B testing is for static pages (review item 1)", () => {
  const ON = { ...ENV, OPENLEN_AB_TESTING: "1" };
  const names = (d: Record<string, unknown>[]) => d.map((x) => String(x.name));

  it("🔴 with the flag on, a page is offered create_ab_variant and an app (or game, or tool: all are apps) is not", () => {
    expect(names(buildFunctionDeclarations(ON, {}, "len", null))).toContain("create_ab_variant");
    expect(names(buildFunctionDeclarations(ON, {}, "len", APP))).not.toContain("create_ab_variant");
  });

  it("with the flag off neither has it: the declarations are the ones people who don't use A/B always had", () => {
    expect(names(buildFunctionDeclarations(ENV, {}, "len", null))).not.toContain("create_ab_variant");
    expect(names(buildFunctionDeclarations(ENV, {}, "len", APP))).not.toContain("create_ab_variant");
  });
});
