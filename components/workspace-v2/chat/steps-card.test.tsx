// LA TERMINAL QUE FALLA ENSEÑA SU COMANDO (humo de 2.5, 06/10): la tarjeta de
// los pasos decía «Terminal falló» sin el comando, y un `ls` de una carpeta que
// aún no existía parecía una avería.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next-intl", () => ({
  useTranslations: () => (clave: string, v?: Record<string, unknown>) => (v ? `${clave} ${JSON.stringify(v)}` : clave),
  useLocale: () => "es",
}));

import type { AgentAction } from "../agent-action-card";
import { StepsCard, visibleSteps } from "./steps-card";
import type { DesignTurn } from "./use-agent-chat";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount());
  document.body.innerHTML = "";
});

function pintar(actions: AgentAction[], esApp = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const turn = { id: "t", userText: "x", assistantReasoning: "", status: "applied", actions } as DesignTurn;
  act(() => root.render(<StepsCard turn={turn} projectId="p" onOpenFile={() => {}} esApp={esApp} />));
  return host;
}

describe("the person's own assistant's steps (real turns of 07/11)", () => {
  function paint(speakerName: string | undefined, status: DesignTurn["status"] = "applied") {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const actions = [
      { tool: "Read", status: "done", summary: "/index.html" },
      { tool: "view_page", status: "done", summary: "index.html", screenshots: ["/uploads/s.jpg"] },
    ] as AgentAction[];
    const turn = { id: "t", userText: "x", assistantReasoning: "", status, actions } as DesignTurn;
    act(() => root.render(<StepsCard turn={turn} projectId="p" onOpenFile={() => {}} {...(speakerName ? { speakerName } : {})} />));
    return host;
  }

  it("🔴 name it: what it did, what it saw and that it is working; Len's stay byte for byte", () => {
    const hers = paint("Lucía");
    expect(hers.textContent).toContain('ownAssistant.speaker.steps {"count":2,"name":"Lucía"}');
    expect(hers.querySelector("[data-step-screenshots]")!.getAttribute("aria-label")).toBe('ownAssistant.speaker.saw {"name":"Lucía"}');
    expect(hers.innerHTML).not.toContain("newChat.steps.screenshotCaption");
    expect(paint("Lucía", "streaming").textContent).toContain('ownAssistant.speaker.working {"name":"Lucía"}');
    const lens = paint(undefined);
    expect(lens.textContent).toContain('newChat.steps.done {"count":2}');
    expect(lens.querySelector("[data-step-screenshots]")!.getAttribute("aria-label")).toBe("newChat.steps.screenshots");
  });
});

describe("what a local agent's step left written", () => {
  const local = (status: AgentAction["status"], output?: string) => pintar([{ tool: "local", label: "npm test", status, summary: "", ...(output ? { output } : {}) }]);
  const step = (host: HTMLElement) => [...host.querySelectorAll("button")].find((b) => b.textContent!.includes("npm test"));

  it("a failed one says why in its line, and all of it when pressed", () => {
    const host = local("error", "Exit code 1\n2 tests failed\nat a.ts");
    expect(step(host)!.textContent).toContain("agent.failed · 2 tests failed");
    expect(host.querySelector("pre")).toBeNull();
    act(() => step(host)!.click());
    expect(host.querySelector("pre")!.textContent!.trim()).toBe("Exit code 1\n2 tests failed\nat a.ts");
  });

  it("one that went well only opens; without anything written there is nothing to press", () => {
    const host = local("done", "all good");
    expect(step(host)!.textContent).not.toContain("all good");
    act(() => step(host)!.click());
    expect(host.querySelector("pre")!.textContent).toContain("all good");
    expect(step(local("done"))).toBeUndefined();
    expect(local("error", "Exit code 3").textContent).toContain("agent.failed · Exit code 3");
  });
});

describe("la tarjeta de los pasos", () => {
  // Ensayo de caja del 09/10: en una app los pasos decían «Leyendo la página
  // src/App.jsx», «Probando la página»…
  it("🔴 en una app, los pasos hablan del código y de la app, no de «la página»", () => {
    const pasos = [
      { tool: "Read", status: "done", summary: "/src/App.jsx" },
      { tool: "Edit", status: "done", summary: "/src/App.jsx" },
      { tool: "use_page", status: "done", summary: "" },
    ] as AgentAction[];
    const app = pintar(pasos, true).textContent ?? "";
    expect(app).toContain("agent.toolApp.Read");
    expect(app).toContain("agent.toolApp.Edit");
    expect(app).toContain("agent.toolApp.use_page");
    expect(app).not.toMatch(/agent\.tool\.(Read|Edit|use_page)/);
    // Lo que no nombra la página, igual; y en una página, como siempre.
    expect(pintar([{ tool: "bash", status: "done", summary: "ls" } as AgentAction], true).textContent).toContain("agent.tool.bash");
    // In a page, a file that isn't one is «un fichero» (see below).
    expect(pintar(pasos).textContent).toContain("agent.toolFile.Read");
  });

  // Delivery 1's walk: writing ~/.len/agents/plant-care.md in the space read «Escribiendo la página». Only a page's HTML
  // is «la página»; any other file is «un fichero».
  it("🔴 a file that isn't a page (an agent's file, a skill, a stylesheet) is «un fichero»; a page is «la página»", () => {
    const pasos = [
      { tool: "Write", status: "done", summary: "/home/user/.len/agents/plant-care.md" },
      { tool: "Read", status: "done", summary: "~/.len/skills/cooking/SKILL.md" },
      // The summaries as the file tools write them (herramientas-de-ficheros.ts): Edit's path ends in «:».
      { tool: "Edit", status: "done", summary: "styles.css: «azul» → «verde»" },
      { tool: "MultiEdit", status: "done", summary: "menu/index.html (2 edits)" },
    ] as AgentAction[];
    const texto = pintar(pasos).textContent ?? "";
    expect(texto).toContain("agent.toolFile.Write");
    expect(texto).toContain("agent.toolFile.Read");
    expect(texto).toContain("agent.toolFile.Edit");
    expect(texto).toContain("agent.tool.MultiEdit");
    // Final review of this pass: a finished edit of the page read «un fichero», its path ending in «:».
    expect(pintar([{ tool: "Edit", status: "done", summary: "index.html: «Hola» → «Adiós»" } as AgentAction]).textContent).toContain("agent.tool.Edit");
    expect(texto).not.toMatch(/agent\.tool\.(Write|Read|Edit)\b/);
  });


  // Prueba real del 21/10: los ficheros de una presentación salían como «Escribiendo la página .len/artifacts/…».
  it("los ficheros de un entregable hablan del entregable, en una página y en una app", () => {
    const pasos = [
      { tool: "Read", status: "done", summary: "/.len/artifacts/ac521cd9/deck.json" },
      { tool: "Edit", status: "done", summary: "/.len/artifacts/ac521cd9/slides/cover.html" },
      { tool: "Write", status: "done", summary: ".len/artifacts/ac521cd9/slides/precios.html" },
    ] as AgentAction[];
    for (const esApp of [false, true]) {
      const texto = pintar(pasos, esApp).textContent ?? "";
      expect(texto).toContain("agent.toolArtifact.Read");
      expect(texto).toContain("agent.toolArtifact.Edit");
      expect(texto).toContain("agent.toolArtifact.Write");
      expect(texto).not.toMatch(/agent\.tool(App)?\.(Read|Edit|Write)/);
    }
  });

  // Lo que vio Len, en el chat (como Claude Code: la captura es el resultado del
  // paso). Jesús, 29/10: «que se vea siempre», también con los pasos plegados.
  it("🔴 las capturas de un paso se ven con los pasos plegados, y una miniatura la abre en grande", () => {
    const url = "https://uploads.openlen.com/uploads/p/screenshot-0123456789abcdef0123456789abcdef.jpg";
    const host = pintar([
      { tool: "Edit", status: "done", summary: "/index.html" },
      { tool: "view_page", status: "done", summary: "", screenshots: [url] },
    ] as AgentAction[]);
    expect(host.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded")).toBe("false");
    const miniatura = host.querySelector<HTMLImageElement>(`img[src="${url}"]`);
    expect(miniatura).not.toBeNull();
    act(() => miniatura!.closest("button")!.click());
    const visor = document.querySelector('[role="dialog"]');
    expect(visor?.querySelector(`img[src="${url}"]`)).not.toBeNull();
    // Su pie dice qué es, no la etiqueta del botón que la abrió (visto en el navegador, 29/10).
    expect(visor?.textContent).toContain("newChat.steps.screenshotCaption");
    expect(visor?.textContent).not.toContain("newChat.steps.openScreenshot");
  });

  it("BRAZO DE CONTROL: sin capturas no hay tira de miniaturas", () => {
    const host = pintar([{ tool: "view_page", status: "done", summary: "" } as AgentAction]);
    expect(host.querySelector("[data-step-screenshots]")).toBeNull();
  });

  it("🔴 un comando de la terminal que falla enseña el comando y «falló»", () => {
    const host = pintar([{ tool: "bash", status: "error", summary: "ls /supabase" } as AgentAction]);
    expect(host.textContent).toContain("ls /supabase");
    expect(host.textContent).toContain("agent.failed");
  });

  it("BRAZO DE CONTROL: el mismo comando bien, sin «falló»", () => {
    const host = pintar([{ tool: "bash", status: "done", summary: "ls /supabase" } as AgentAction]);
    expect(host.textContent).toContain("ls /supabase");
    expect(host.textContent).not.toContain("agent.failed");
  });

  // Ensayo de caja de crear-es-len (06/10): un turno guardado ANTES de que las
  // 11 herramientas pasaran al inglés pintaba `ver_visitas`, `mirar_pagina` y
  // `usar_pagina` crudos en esta tarjeta (la hermana, `agent-action-card`, ya
  // los traducía).
  it("🔴 una operación de una herramienta instalada sale como la enseña Claude Code: «servidor - operación (MCP)»", () => {
    const host = pintar([{ tool: "mcp__empleados__add_employee", status: "done", summary: "" } as AgentAction]);
    expect(host.textContent).toContain("empleados - add_employee (MCP)");
    expect(host.textContent).not.toContain("mcp__");
  });

  it("🔴 una fila guardada con el nombre de antes sale con la etiqueta de hoy", () => {
    const host = pintar([
      { tool: "ver_visitas", status: "done", summary: "" } as AgentAction,
      { tool: "mirar_pagina", status: "done", summary: "index.html" } as AgentAction,
      { tool: "usar_pagina", status: "done", summary: "index.html" } as AgentAction,
    ]);
    expect(host.textContent).toContain("agent.tool.get_visits");
    expect(host.textContent).toContain("agent.tool.view_page");
    expect(host.textContent).toContain("agent.tool.use_page");
    expect(host.textContent).not.toMatch(/ver_visitas|mirar_pagina|usar_pagina/);
  });

  it("🔴 la pregunta abierta no sale como paso aunque otras llamadas de su tanda vayan detrás", () => {
    const host = pintar([
      { tool: "enter_plan_mode", status: "done", summary: "", pregunta: "Switch to plan mode?", preguntas: [{ id: "plan-mode", question: "Switch to plan mode?" }] } as AgentAction,
      { tool: "find_photo", status: "done", summary: "madera" } as AgentAction,
    ]);
    expect(host.textContent).not.toContain("agent.tool.enter_plan_mode");
    expect(host.textContent).toContain("agent.tool.find_photo");
  });

  it("LOS VISUALES: read_me y show_widget no son pasos (el visual va en la respuesta)", () => {
    const steps = visibleSteps([
      { tool: "read_me", status: "done", summary: "" },
      { tool: "show_widget", status: "done", summary: "", widget: { title: "t", loadingMessages: [], code: "<p>" } },
      { tool: "Write", status: "done", summary: "/index.html" },
    ] as AgentAction[]);
    expect(steps.map((a) => a.tool)).toEqual(["Write"]);
  });

  it("las demás herramientas que fallan siguen como estaban: «falló» y su motivo para el dueño (N41)", () => {
    const host = pintar([{ tool: "Write", status: "error", summary: "/js/app.js" } as AgentAction]);
    expect(host.textContent).toContain("agent.failed");
    expect(host.textContent).not.toContain("/js/app.js");
  });
});
