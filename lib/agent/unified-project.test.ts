// lib/agent/unified-project.test.ts — Bloque 1: Unified Project (HTML + React/TS) verification
// (spec local docs/superpowers/specs/2026-12-11-proyecto-unificado-design.md, §7).
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAgentSystemPrompt, buildFunctionDeclarations } from "@/lib/agent/catalog";
import { buildManualDeLaPlataforma } from "@/lib/agent/manual-de-la-plataforma";
import { bundledSkills } from "@/lib/agent/skills/bundled";
import { collectPathRules } from "@/lib/agent/ficheros/path-rules";
import { decideAppShapeTransition } from "@/lib/agent/sync-app-shape";
import { guardarLoDeLaTerminal, toolRead, toolWrite } from "@/lib/agent/herramientas-de-ficheros";
import { summarizeProjectState, type AgentDeps, type AgentSession } from "@/lib/agent/tools";
import { CATALOGO_ACTUAL } from "@/lib/apps/dependencias";
import { bundleApp } from "@/lib/apps/bundler/bundle-app";
import { cambiosDelTurnoParaDeshacer, conForma, planearDeshacer } from "@/lib/projects/deshacer-turno-plan";
import type { ProjectData } from "@/lib/projects/types";

const UNIFIED_ENV = { OPENLEN_UNIFIED_PROJECT: "1", OPENLEN_MULTI_LANG: "0", OPENLEN_SKILLS: "1" } as const;
const LEGACY_ENV = { OPENLEN_UNIFIED_PROJECT: "0", OPENLEN_SKILLS: "1" } as const;
const APP = { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" } as const;

const VALID_SHELL = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Demo</title><script src="https://cdn.tailwindcss.com"></script></head>
<body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>
</html>`;

const PLAIN_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Bakery</title></head>
<body><h1>Fresh Bread</h1></body>
</html>`;

const VALID_MAIN_TSX = `import { createRoot } from "react-dom/client";
createRoot(document.getElementById("root")!).render(<h1>Hello</h1>);
`;

const BROKEN_MAIN_TSX = `import { createRoot } from "react-dom/client";
createRoot(document.getElementById("root")!).render(<h1>Unclosed);
`;

afterEach(() => {
  delete process.env.OPENLEN_UNIFIED_PROJECT;
});

describe("decideAppShapeTransition (pure §6.1 state machine)", () => {
  it("activates immediately on a blank project when /index.html loads /src/...", () => {
    const res = decideAppShapeTransition({
      data: { html: "" },
      newHtml: VALID_SHELL,
      folder: {},
    });
    expect(res).toEqual({
      kind: "activate-blank",
      nextApp: { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" },
    });
  });

  it("keeps blank/html projects without /src module in HTML mode", () => {
    expect(decideAppShapeTransition({ data: { html: "" }, newHtml: PLAIN_HTML, folder: {} })).toEqual({ kind: "keep" });
    expect(decideAppShapeTransition({ data: { html: PLAIN_HTML }, newHtml: PLAIN_HTML, folder: {} })).toEqual({ kind: "keep" });
  });

  it("uses compiler-gated activate-from-html when an existing HTML site switches to /src", () => {
    const res = decideAppShapeTransition({
      data: { html: PLAIN_HTML, pages: { menu: { html: PLAIN_HTML }, contact: { html: PLAIN_HTML } } },
      newHtml: VALID_SHELL,
      folder: { "/src/main.tsx": VALID_MAIN_TSX },
    });
    expect(res).toEqual({
      kind: "activate-from-html",
      nextApp: { catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" },
      previousPages: ["contact", "menu"],
    });
  });

  it("updates entry while preserving a frozen catalog on existing apps", () => {
    const res = decideAppShapeTransition({
      data: { html: VALID_SHELL, app: { catalogo: "2026-10", entrada: "/src/main.jsx" } },
      newHtml: VALID_SHELL,
      folder: { "/src/main.tsx": VALID_MAIN_TSX },
    });
    expect(res).toEqual({
      kind: "update-entry",
      nextApp: { catalogo: "2026-10", entrada: "/src/main.tsx" },
    });
  });

  it("keeps data.app when /index.html loses the script tag while /src still has source files (broken shell protection)", () => {
    const res = decideAppShapeTransition({
      data: { html: VALID_SHELL, app: APP },
      newHtml: PLAIN_HTML,
      folder: { "/src/main.tsx": VALID_MAIN_TSX },
    });
    expect(res).toEqual({ kind: "keep" });
  });

  it("deactivates data.app back to HTML when /src has no compilable files left", () => {
    const res = decideAppShapeTransition({
      data: { html: VALID_SHELL, app: APP },
      newHtml: PLAIN_HTML,
      folder: { "/img/logo.png": "x" },
    });
    expect(res).toEqual({ kind: "deactivate-to-html" });
  });

  it("never alters games, tools, themes or spaces", () => {
    expect(decideAppShapeTransition({ data: { html: VALID_SHELL, app: APP, game: { bornAt: "2026-12-11" } }, newHtml: PLAIN_HTML, folder: {} })).toEqual({ kind: "keep" });
    expect(decideAppShapeTransition({ data: { html: VALID_SHELL, app: APP, tool: { bornAt: "2026-12-11" } }, newHtml: PLAIN_HTML, folder: {} })).toEqual({ kind: "keep" });
    expect(decideAppShapeTransition({ data: { html: "", theme: { bornAt: "2026-12-11" } }, newHtml: VALID_SHELL, folder: {} })).toEqual({ kind: "keep" });
    expect(decideAppShapeTransition({ data: { html: "", space: { bornAt: "2026-12-11" } }, newHtml: VALID_SHELL, folder: {} })).toEqual({ kind: "keep" });
  });
});

describe("unified prompt, manual, tools, skills & KV cache stability", () => {
  it("produces BYTE-IDENTICAL system prompt, /AGENTS.md, tool declarations and bundled skills for blank/HTML vs React", () => {
    const promptHtml = buildAgentSystemPrompt(UNIFIED_ENV, "len", null);
    const promptReact = buildAgentSystemPrompt(UNIFIED_ENV, "len", APP);
    expect(promptReact).toBe(promptHtml);
    expect(promptHtml).toContain("THE PROJECT IS FILES:");
    expect(promptHtml).toContain("react-app");
    expect(promptHtml).not.toContain("convert_to_app");

    const manualHtml = buildManualDeLaPlataforma(UNIFIED_ENV, "len", null, false);
    const manualReact = buildManualDeLaPlataforma(UNIFIED_ENV, "len", APP, false);
    expect(manualReact).toBe(manualHtml);
    expect(manualHtml).toContain("PROJECT MODES (HTML SITES OR REACT /src APPS):");
    expect(manualHtml).toContain("`react-app` skill");

    const toolsHtml = buildFunctionDeclarations(UNIFIED_ENV, {}, "len", null);
    const toolsReact = buildFunctionDeclarations(UNIFIED_ENV, {}, "len", APP);
    expect(toolsReact).toEqual(toolsHtml);
    const names = toolsHtml.map((t) => String(t.name));
    expect(names).not.toContain("convert_to_app");
    expect(names).toContain("view_page");
    expect(names).toContain("use_page");

    const skillsHtml = bundledSkills({ app: null, env: UNIFIED_ENV }).map((s) => s.skill.name);
    const skillsReact = bundledSkills({ app: APP, env: UNIFIED_ENV }).map((s) => s.skill.name);
    expect(skillsReact).toEqual(skillsHtml);
    expect(skillsHtml).toContain("react-app");
    expect(skillsHtml).toContain("frontend-design");
    expect(skillsHtml).not.toContain("convert-to-app");
  });

  it("keeps specialized postures (game, tool, theme, space, dynamis/odyssey) working cleanly under OPENLEN_UNIFIED_PROJECT=1", () => {
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "len", APP, false, true)).toContain("GAME POSTURE");
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "len", APP, true, false)).toContain("TOOL POSTURE");
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "len", null, false, false, false, true)).toContain("THEME POSTURE");
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "len", null, false, false, true, false)).toContain("SPACE POSTURE");
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "dynamis", null)).toContain("Architectural Creation Posture");
    expect(buildAgentSystemPrompt(UNIFIED_ENV, "dynamis", APP, false, true)).toContain("GAME POSTURE");
  });

  it("keeps legacy behavior byte-identical when OPENLEN_UNIFIED_PROJECT is off", () => {
    const promptPage = buildAgentSystemPrompt(LEGACY_ENV, "len", null);
    const promptApp = buildAgentSystemPrompt(LEGACY_ENV, "len", APP);
    expect(promptPage).not.toBe(promptApp);
    expect(promptPage).toContain("convert_to_app");
    expect(bundledSkills({ app: null, env: LEGACY_ENV }).map((s) => s.skill.name)).toContain("convert-to-app");
    expect(bundledSkills({ app: null, env: LEGACY_ENV }).map((s) => s.skill.name)).not.toContain("react-app");
  });
});

describe("just-in-time path rule builtin:react-src", () => {
  it("fires once per turn on /src/**/*.{tsx,ts,jsx,js} only when OPENLEN_UNIFIED_PROJECT=1, and stays silent on HTML", () => {
    expect(collectPathRules("/src/App.tsx", new Set(), LEGACY_ENV)).toBeNull();

    const seen = new Set<string>();
    expect(collectPathRules("/index.html", seen, UNIFIED_ENV)).toBeNull();
    expect(collectPathRules("/js/app.js", seen, UNIFIED_ENV)).toBeNull();

    const first = collectPathRules("/src/App.tsx", seen, UNIFIED_ENV);
    expect(first).toContain("OpenLen React/TS app rules (/src):");
    expect(first).toContain("HashRouter");
    expect(first).toContain("react-app");

    // Second /src file in the same turn does not repeat.
    expect(collectPathRules("/src/screens/Sales.tsx", seen, UNIFIED_ENV)).toBeNull();
  });
});

describe("summarizeProjectState project_mode", () => {
  it("reports blank, html and react modes under OPENLEN_UNIFIED_PROJECT=1", () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const base = { title: "Demo", subdomain: null, publishedAt: null };
    expect(summarizeProjectState({ ...base, data: { html: "" } }).project_mode).toBe("blank");
    expect(summarizeProjectState({ ...base, data: { html: PLAIN_HTML } }).project_mode).toBe("html");
    expect(summarizeProjectState({ ...base, data: { html: VALID_SHELL, app: APP } }).project_mode).toBe("react");
  });
});

describe("herramientas-de-ficheros auto-sync integration under OPENLEN_UNIFIED_PROJECT=1", () => {
  function makeHarness(initialData: ProjectData, initialFiles: Record<string, string> = {}) {
    let data: ProjectData = structuredClone(initialData);
    const files: Record<string, string> = { ...initialFiles };
    const snapshots: Array<{ page: string | null; label: string }> = [];
    const installCalls: number[] = [];

    const deps: Partial<AgentDeps> = {
      loadProject: async () => ({
        id: "p1",
        userId: "u1",
        title: "Demo",
        subdomain: null,
        publishedAt: null,
        userBrief: null,
        data,
      }),
      saveProjectData: async (_id, _uid, mutate) => {
        data = mutate(data);
      },
      snapshotVersion: async (o) => {
        snapshots.push({ page: o.page ?? null, label: o.label });
        return "v1";
      },
      projectFiles: async () => ({ ...files }),
      saveProjectFile: async (_id, path, content) => {
        files[path] = content;
        return { versionPrevia: null };
      },
      deleteProjectFile: async (_id, path) => {
        delete files[path];
        return { versionPrevia: null };
      },
      installPackages: async (f) => {
        installCalls.push(Object.keys(f).length);
        return { files: {}, installed: [], notes: [] };
      },
      listVersions: async () => [],
    };
    const typedDeps = deps as AgentDeps;

    const session: AgentSession = {
      projectId: "p1",
      userId: "u1",
      page: null,
      app: data.app ?? null,
      mode: "len",
      userPrompt: "build it",
    } as AgentSession;

    return {
      deps: typedDeps,
      session,
      getData: () => data,
      getFiles: () => ({ ...files }),
      snapshots,
      installCalls,
    };
  }

  it("activates data.app automatically when writing /src + /index.html shell on a blank project", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness({ html: "" });

    const w1 = await toolWrite(h.session, h.deps, {
      file_path: "/src/main.tsx",
      content: VALID_MAIN_TSX,
    });
    expect(w1.response.ok).toBe(true);
    expect(h.getData().app).toBeUndefined();

    const w2 = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: VALID_SHELL,
    });
    expect(w2.response.ok).toBe(true);
    expect(w2.appCambiada).toBe(true);
    expect(h.getData().app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
    expect(h.session.app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
  });

  it("allows writing /index.html shell BEFORE /src/main.tsx on a blank project and reports missing entry diagnostic", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness({ html: "" });

    const w = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: VALID_SHELL,
    });
    expect(w.response.ok).toBe(true);
    expect(h.getData().app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
    expect(w.diagnosticos?.some((d) => d.codigo === "entrada")).toBe(true);
  });

  it("blocks switching an existing HTML site to /src when /src fails to compile, keeping pages intact", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness(
      { html: PLAIN_HTML, pages: { menu: { html: PLAIN_HTML, title: "Menu" } } },
      { "/src/main.tsx": BROKEN_MAIN_TSX },
    );

    await toolRead(h.session, h.deps, { file_path: "/index.html" });
    const w = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: VALID_SHELL,
    });
    expect(w.response.ok).toBe(false);
    expect(String(w.response.error)).toContain("doesn't compile");
    expect(h.getData().app).toBeUndefined();
    expect(h.getData().html).toBe(PLAIN_HTML);
    expect(h.getData().pages?.menu?.html).toBe(PLAIN_HTML);
  });

  it("snapshots pages, activates data.app and clears data.pages when an existing HTML site switches to compiling /src", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness(
      { html: PLAIN_HTML, pages: { menu: { html: PLAIN_HTML, title: "Menu" } } },
      { "/src/main.tsx": VALID_MAIN_TSX },
    );

    await toolRead(h.session, h.deps, { file_path: "/index.html" });
    const w = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: VALID_SHELL,
    });
    expect(w.response.ok).toBe(true);
    expect(w.appCambiada).toBe(true);
    expect(h.getData().app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
    expect(h.getData().pages).toBeUndefined();
    expect(h.snapshots.some((s) => s.page === "menu")).toBe(true);
  });

  it("protects against accidental broken shell while /src exists, and returns to HTML when /src is removed", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness({ html: VALID_SHELL, app: APP }, { "/src/main.tsx": VALID_MAIN_TSX });

    // Read first so Write overwrite passes the read-before-write guard.
    await toolRead(h.session, h.deps, { file_path: "/index.html" });
    const broken = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: PLAIN_HTML,
    });
    expect(broken.response.ok).toBe(true);
    expect(h.getData().app).toEqual(APP);
    expect(broken.diagnosticos?.some((d) => d.codigo === "cascaron")).toBe(true);

    // Now remove /src/main.tsx and write plain HTML → cleanly deactivates data.app.
    await h.deps.deleteProjectFile!("p1", "/src/main.tsx", { before: VALID_MAIN_TSX, label: "rm", source: "chat" });
    const switchedBack = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: PLAIN_HTML + "\n",
    });
    expect(switchedBack.response.ok).toBe(true);
    expect(switchedBack.appCambiada).toBe(true);
    expect(h.getData().app).toBeUndefined();
    expect(h.session.app).toBeNull();
  });

  it("processes /src files before /index.html in a single bash command when evolving an HTML site", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness({ html: PLAIN_HTML });

    const saved = await guardarLoDeLaTerminal(
      h.session,
      h.deps,
      [
        // Alphabetically `/index.html` arrives before `/src/main.tsx` from `cambiosDeLaTerminal`.
        { tipo: "escrito", ruta: "/index.html", contenido: VALID_SHELL, crea: false },
        { tipo: "escrito", ruta: "/src/main.tsx", contenido: VALID_MAIN_TSX, crea: true },
      ],
      { "/index.html": PLAIN_HTML },
    );
    expect(saved.rechazado).toBe(false);
    expect(h.getData().app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
  });

  it("end-to-end: blank unified project → React+TS auto-activation → real bundleApp compiles cleanly", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const h = makeHarness({ html: "" });

    await toolWrite(h.session, h.deps, {
      file_path: "/src/App.tsx",
      content: `import { Routes, Route } from "react-router-dom";
export default function App() {
  return <Routes><Route path="/" element={<main className="p-6"><h1>POS Ready</h1></main>} /></Routes>;
}
`,
    });
    await toolWrite(h.session, h.deps, {
      file_path: "/src/main.tsx",
      content: `import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
createRoot(document.getElementById("root")!).render(<HashRouter><App /></HashRouter>);
`,
    });
    const wShell = await toolWrite(h.session, h.deps, {
      file_path: "/index.html",
      content: VALID_SHELL,
    });
    expect(wShell.response.ok).toBe(true);
    const app = h.getData().app!;
    expect(app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });

    // Bundle with the REAL OpenLen bundler (Rust Rolldown+OXC / esbuild).
    const bundled = await bundleApp({
      carpeta: h.getFiles(),
      app,
      modo: "desarrollo",
    });
    expect(bundled).not.toBeNull();
    expect(bundled!.ok).toBe(true);
    if (bundled && bundled.ok) {
      expect(bundled.js).toContain("POS Ready");
    }
  });

  it("end-to-end: HTML site → React /src switch → real whole-turn undo plan restores HTML, pages and removes data.app", async () => {
    process.env.OPENLEN_UNIFIED_PROJECT = "1";
    const initialData: ProjectData = {
      html: PLAIN_HTML,
      pages: { menu: { html: PLAIN_HTML, title: "Menu" } },
    };
    const h = makeHarness(initialData);
    const beforePhoto = conForma(
      { "/index.html": PLAIN_HTML, "/menu/index.html": PLAIN_HTML },
      initialData,
    );

    await toolWrite(h.session, h.deps, { file_path: "/src/main.tsx", content: VALID_MAIN_TSX });
    await toolRead(h.session, h.deps, { file_path: "/index.html" });
    const wShell = await toolWrite(h.session, h.deps, { file_path: "/index.html", content: VALID_SHELL });
    expect(wShell.response.ok).toBe(true);
    expect(h.getData().app).toEqual({ catalogo: CATALOGO_ACTUAL, entrada: "/src/main.tsx" });
    expect(h.getData().pages).toBeUndefined();

    const afterData = h.getData();
    const afterFiles = h.getFiles();
    const afterPhoto = conForma({ "/index.html": afterData.html, ...afterFiles }, afterData);
    const turnChanges = cambiosDelTurnoParaDeshacer(beforePhoto, afterPhoto);
    const undoPlan = planearDeshacer(turnChanges, { data: afterData, ficheros: afterFiles });
    expect(undoPlan.ok).toBe(true);
    if (undoPlan.ok) {
      expect(undoPlan.data.app).toBeUndefined();
      expect(undoPlan.data.html).toBe(PLAIN_HTML);
      expect(undoPlan.data.pages?.menu).toEqual({ html: PLAIN_HTML, title: "Menu" });
      expect(undoPlan.borrar).toContain("/src/main.tsx");
    }
  });
});
