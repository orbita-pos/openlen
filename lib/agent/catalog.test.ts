import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as catalogo from "./catalog";
import {
  AGENT_MODULES,
  EMOJIS_IN_CHAT,
  buildAgentSystemPrompt,
  buildFunctionDeclarations,
  instruccionesDeLen,
} from "./catalog";
import {
  buildManualDeLaPlataforma,
  documentosDeLaPlataforma,
} from "./manual-de-la-plataforma";
import { clauseMarker } from "@/lib/ai/js-clause";
import { GOAL_GUIDANCE } from "@/lib/agent/goal";
import { SUBAGENT_GUIDANCE } from "@/lib/agent/subagents/tool";
import { PUBLISH_LOCALES } from "@/lib/publish/publish-locales";

// Las nueve conductas `data-ol-*`, retiradas el 2026-10-04. Ningún prompt puede
// volver a enseñarlas.
const MARCADORES_DE_CONDUCTAS = ["data-ol-countdown", "data-ol-filter", "data-ol-lightbox", "data-ol-copy", "data-ol-autoplay", "data-ol-theme", "data-ol-sticky", "data-ol-tab", "data-ol-calc"];

const SALTO = String.fromCharCode(10);


/** Lo que Len 2.0 ya NO le ofrece al modelo (plans/len-2/ficheros-plan.md):
 *  el vocabulario propio por ids, la mudanza de página, el rediseño con un
 *  segundo modelo y los atajos de tema. Un nombre de aquí que reaparezca en una
 *  descripción o en el prompt es una herramienta que el modelo intentará
 *  llamar y no existe. */
const RETIRADAS = [
  // Pieza 3 de Len 2.5 (05/10): pasa a llamarse ask_user_question, como DeepSeek.
  // El nombre viejo sólo se entiende en lo guardado (alias), nunca en el prompt.
  "preguntar",
  // H3 (2026-09-25): los almacenes y la memoria son ficheros.
  "leer_estado",
  "guardar_dato",
  "editar_dato",
  "quitar_dato",
  "recordar_preferencia",
  "editar_texto",
  "editar_atributos",
  "editar_html",
  "editar_runtime",
  "editar_pagina",
  "trabajar_en_pagina",
  "buscar_en_pagina",
  "crear_pagina",
  "redisenar_pagina",
  "cambiar_tema",
  "aplicar_tematica",
  // Len 2.1 (2026-09-30): 0 llamadas en la historia de producción.
  "preparar_marketing",
  // Len 2.1 (2026-09-30): «datos vivos» se retiró entero, y sin diferidas
  // ToolSearch no tenía nada que cargar.
  "conectar_datos_vivos",
  "ToolSearch",
] as const;

describe("buildFunctionDeclarations", () => {
  it("SUBAGENTS: subagent and its control tools by default; none with OPENLEN_SUBAGENTS=0, and the prompt's line goes with them", () => {
    const tools = ["subagent", "subagent_fork", "send_message", "interrupt_agent", "list_agents"];
    const on = buildFunctionDeclarations({}).map((d) => d.name);
    const off = buildFunctionDeclarations({ OPENLEN_SUBAGENTS: "0" }).map((d) => d.name);
    for (const t of tools) {
      expect(on).toContain(t);
      expect(off).not.toContain(t);
    }
    expect(buildAgentSystemPrompt({})).toContain(SUBAGENT_GUIDANCE);
    expect(SUBAGENT_GUIDANCE).toContain("`subagent` or `subagent_fork`");
    expect(buildAgentSystemPrompt({ OPENLEN_SUBAGENTS: "0" })).not.toContain(SUBAGENT_GUIDANCE);
  });

  it("SUBAGENTS: isolation follows git", () => {
    const isolation = (env: Record<string, string>) =>
      buildFunctionDeclarations(env)
        .filter((d) => d.name === "subagent" || d.name === "subagent_fork")
        .map((d) => "isolation" in (d.parameters as { properties: Record<string, unknown> }).properties);
    expect(isolation({})).toEqual([true, true]);
    expect(isolation({ OPENLEN_GIT: "0" })).toEqual([false, false]);
  });

  it("PROJECT EMAIL: connect_email_domain and set_form_auto_reply only with the email on, after request_secrets", () => {
    const off = buildFunctionDeclarations({}).map((d) => d.name);
    expect(off).not.toContain("connect_email_domain");
    expect(off).not.toContain("set_form_auto_reply");
    const on = buildFunctionDeclarations({ RESEND_CLIENTS_API_KEY: "re_x" }).map((d) => d.name);
    expect(on.slice(on.indexOf("request_secrets"), on.indexOf("request_secrets") + 3)).toEqual(["request_secrets", "connect_email_domain", "set_form_auto_reply"]);
    expect(buildFunctionDeclarations({ RESEND_CLIENTS_API_KEY: "re_x", OPENLEN_EMAIL: "0" }).map((d) => d.name)).not.toContain("connect_email_domain");
  });

  it("SHOPIFY: connect_shopify_store by default, after the email's tools, in a page and in an app; not with OPENLEN_SHOPIFY=0", () => {
    const page = buildFunctionDeclarations({ RESEND_CLIENTS_API_KEY: "re_x" }).map((d) => d.name);
    expect(page[page.indexOf("set_form_auto_reply") + 1]).toBe("connect_shopify_store");
    const app = buildFunctionDeclarations({}, {}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" }).map((d) => d.name);
    expect(app).toContain("connect_shopify_store");
    expect(buildFunctionDeclarations({ OPENLEN_SHOPIFY: "0" }).map((d) => d.name)).not.toContain("connect_shopify_store");
  });

  it("IMAGE SEARCH: image_search by default, after web_fetch; not with OPENLEN_IMAGE_SEARCH=0", () => {
    const names = buildFunctionDeclarations({}).map((d) => d.name);
    expect(names[names.indexOf("web_fetch") + 1]).toBe("image_search");
    expect(buildFunctionDeclarations({ OPENLEN_IMAGE_SEARCH: "0" }).map((d) => d.name)).not.toContain("image_search");
  });

  it("EDGE FUNCTIONS: sin motor de funciones (functionSecrets: false), request_secrets no se declara", () => {
    expect(buildFunctionDeclarations(undefined, { functionSecrets: false }).some((d) => d.name === "request_secrets")).toBe(false);
    expect(buildFunctionDeclarations().some((d) => d.name === "request_secrets")).toBe(true);
  });

  it("declara exactamente las de Len por defecto: los ficheros primero y la terminal al final", () => {
    const names = buildFunctionDeclarations({}).map((d) => d.name);
    expect(names).toEqual([
      // El sitio como ficheros, con el contrato de Claude Code. Grep y Glob
      // salen: con la terminal —encendida por defecto desde N45, 03/10— se
      // busca con `grep` en `bash`, como Claude Code en Linux.
      "Read",
      "Edit",
      "MultiEdit",
      "Write",
      "toggle_module",
      "view_page",
      // H9: usarla, no sólo mirarla. Cargada desde el principio.
      "use_page",
      "find_photo",
      "edit_image",
      "publish",
      "web_search",
      "web_fetch",
      // Photos for the chat, from Wikimedia Commons (spec local 2026-10-27-chat-drop-and-images).
      "image_search",
      // ⚰️ TodoWrite, retirada en F4 (plans/len-agente-2026). La lista de
      // progreso del usuario es la de DeepSeek (spec local 2026-10-15).
      "todo_write",
      // Pieza 3 de Len 2.5: el nombre y el esquema de DeepSeek.
      "ask_user_question",
      // Edge Functions (fase 2): la tarjeta segura de los secretos.
      "request_secrets",
      // Shopify without a key (spec local 2026-10-22-shopify-storefront): on by default.
      "connect_shopify_store",
      // Los visuales de Len (spec local 2026-10-16; spec local 2026-11-22-visuales-de-verdad).
      "read_me",
      "show_widget",
      "read_widget_context",
      // Skills (spec local 2026-10-26-len-skills): DeepSeek's, the one that loads a skill,
      // and the one that delivers the files Len makes.
      "skill",
      "present",
      // LEN'S ARTIFACTS (spec local 2026-11-22-artifacts-de-len, §1): his, beside present.
      "publish_artifact",
      "artifact_data",
      // Pieza 7: el modo plan — la entrada de Claude Code, la salida de DeepSeek.
      "enter_plan_mode",
      "exit_plan_mode",
      // Pieza 8: el encargo, las tres de DeepSeek.
      "get_goal",
      "create_goal",
      "update_goal",
      // Scheduled tasks (spec local 2026-10-29-tareas-programadas): DeepSeek's four, in its order.
      "schedule_create",
      "schedule_list",
      "schedule_delete",
      "schedule_update",
      // Len's subagents (spec local 2026-11-01-subagentes-de-len): DeepSeek's `subagent` and, phase 2, its control tools.
      "subagent",
      "subagent_fork",
      "send_message",
      "interrupt_agent",
      "list_agents",
      // The card to create the person's own assistant (spec local 2026-11-06-asistente-propio, §4.4).
      "create_assistant",
      // The workspace's themes (spec local 2026-11-27-temas-del-workspace, §4.4): Claude Code's /custom-theme.
      "set_theme",
      // The person's skills, proposed on a card (spec local 2026-11-19-agentes-para-todos, delivery 2).
      "propose_skills",
      "undo_last_change",
      // Pieza 5 de Len 2.5: buscar en las charlas pasadas, como DeepSeek.
      "session_search",
      "session_event_search",
      "session_event_read",
      // Len sabe de tus resultados (plans/len-resultados/): una por fuente,
      // siempre cargadas, como los conectores de Grok, dots y Claude.
      "get_visits",
      "list_form_submissions",
      "list_messages",
      // Y el borrador: no manda nada, deja una tarjeta con su botón.
      "draft_reply",
      // La terminal (F1), encendida por defecto (N45).
      "bash",
    ]);
    // Con el kill-switch del modo unificado, vuelve `convert_to_app`.
    expect(buildFunctionDeclarations({ OPENLEN_UNIFIED_PROJECT: "0" }).map((d) => d.name)).toContain("convert_to_app");
  });

  it("🔴 LEN'S ARTIFACTS: publish_artifact and artifact_data are Len's, right after present, and the eyes take `artifact`", () => {
    const decls = buildFunctionDeclarations({});
    const names = decls.map((d) => d.name);
    expect(names.slice(names.indexOf("present"), names.indexOf("present") + 3)).toEqual(["present", "publish_artifact", "artifact_data"]);
    for (const eye of ["view_page", "use_page"]) {
      const props = (decls.find((d) => d.name === eye)!.parameters as { properties: Record<string, { type: string; description: string }> }).properties;
      expect(props.artifact, eye).toMatchObject({ type: "STRING" });
      expect(props.artifact!.description, eye).toMatch(/throwaway copy/);
      // The old agent-only name is gone.
      expect(props.tool, eye).toBeUndefined();
    }
  });

  it("🔴 LEN'S ARTIFACTS: in an app too (and so in a game, which is an app)", () => {
    const names = buildFunctionDeclarations({}, {}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" }).map((d) => d.name);
    expect(names).toContain("publish_artifact");
    expect(names).toContain("artifact_data");
  });

  it("🔴 LEN'S ARTIFACTS: off on this server with OPENLEN_LEN_ARTIFACTS=0 — both tools and the eyes' parameter go", () => {
    const decls = buildFunctionDeclarations({ OPENLEN_LEN_ARTIFACTS: "0" });
    const names = decls.map((d) => d.name);
    expect(names).not.toContain("publish_artifact");
    expect(names).not.toContain("artifact_data");
    for (const eye of ["view_page", "use_page"]) {
      const props = (decls.find((d) => d.name === eye)!.parameters as { properties: Record<string, unknown> }).properties;
      expect(props.artifact, eye).toBeUndefined();
    }
    // Only the literal "0" turns them off.
    expect(buildFunctionDeclarations({ OPENLEN_LEN_ARTIFACTS: "false" }).map((d) => d.name)).toContain("publish_artifact");
  });

  it("create_assistant goes with OPENLEN_ASSISTANT=0", () => {
    expect(buildFunctionDeclarations({ OPENLEN_ASSISTANT: "0" }).map((d) => d.name)).not.toContain("create_assistant");
  });

  it("LOS VISUALES: en una app también se declaran read_me, show_widget y read_widget_context", () => {
    const names = buildFunctionDeclarations(undefined, {}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" }).map((d) => d.name);
    expect(names).toContain("read_me");
    expect(names).toContain("show_widget");
    expect(names).toContain("read_widget_context");
  });

  // LA LÁPIDA DE H2 (Len 2.1, 2026-09-30). Las diferidas y ToolSearch se
  // retiraron: ToolSearch se llamó 2 veces en 958 turnos grabados y 1 en toda
  // producción, y las dos últimas diferidas se fueron ese día. Sin diferidas,
  // una herramienta para cargarlas sería una palanca a ninguna parte.
  it("sin diferidas ni ToolSearch: todo va cargado", () => {
    expect("HERRAMIENTAS_DIFERIDAS" in catalogo).toBe(false);
    expect(buildFunctionDeclarations().some((d) => d.name === "ToolSearch")).toBe(false);
    expect(buildAgentSystemPrompt()).not.toContain("ToolSearch");
  });

  it("pieza 5: las tres de session-query de DeepSeek, con los parámetros que significan algo aquí", () => {
    const props = (n: string) => Object.keys((buildFunctionDeclarations().find((d) => d.name === n) as any).parameters.properties);
    expect(props("session_search")).toEqual(["query", "session_ids", "created_at_from", "created_at_to", "event_seq_from", "event_seq_to", "event_time_from", "event_time_to", "event_types"]);
    expect(props("session_event_search")).toEqual(["session_id", "query", "seq_from", "seq_to", "time_from", "time_to", "event_types"]);
    expect(props("session_event_read")).toEqual(["session_id", "seq", "before", "after"]);
  });

  it("pieza 3: la pregunta se llama ask_user_question, con el esquema de DeepSeek", () => {
    const decl = buildFunctionDeclarations().find((d) => d.name === "ask_user_question") as any;
    expect(decl).toBeDefined();
    const pregunta = decl.parameters.properties.questions.items;
    expect(Object.keys(pregunta.properties)).toEqual(["id", "question", "header", "options", "multi_select"]);
    expect(pregunta.required).toEqual(["id", "question"]);
    expect(Object.keys(pregunta.properties.options.items.properties)).toEqual(["label", "description"]);
    expect(decl.parameters.required).toEqual(["questions"]);
  });

  it("🔴 ninguna descripción nombra una herramienta retirada, ni data-op-id, ni prueba_js", () => {
    for (const d of buildFunctionDeclarations()) {
      const texto = JSON.stringify(d);
      for (const vieja of [...RETIRADAS, "data-op-id", "op_id", "prueba_js", "incluir_documento", "ver_pagina"]) {
        expect(texto, `${d.name} nombra ${vieja}`).not.toContain(vieja);
      }
    }
  });

  it("view_page y undo_last_change dicen A QUÉ FICHERO, sin página activa", () => {
    // En modo unificado por defecto: view_page lleva file_path opcional y undo_last_change deshace el turno entero.
    const viewUnified = buildFunctionDeclarations({}).find((x) => x.name === "view_page") as any;
    expect(viewUnified.parameters.properties.file_path?.type).toBe("STRING");
    expect(viewUnified.parameters.required ?? []).not.toContain("file_path");
    const undoUnified = buildFunctionDeclarations({}).find((x) => x.name === "undo_last_change") as any;
    expect(undoUnified.parameters.properties).toEqual({});
    // En modo página clásico (OPENLEN_UNIFIED_PROJECT=0): ambos aceptan file_path opcional.
    for (const nombre of ["view_page", "undo_last_change"]) {
      const d = buildFunctionDeclarations({ OPENLEN_UNIFIED_PROJECT: "0" }).find((x) => x.name === nombre) as any;
      expect(d.parameters.properties.file_path?.type, nombre).toBe("STRING");
      expect(d.parameters.required ?? [], nombre).not.toContain("file_path");
    }
  });

  // Another site is looked at by Len when he decides (26/10), not by a chip in
  // the composer: view_page takes `url`, and a page web_fetch can't read
  // because JavaScript builds it points there.
  it("view_page and use_page declare url for another site; web_fetch points a JavaScript page to it", () => {
    const declaraciones = buildFunctionDeclarations() as any[];
    const ver = declaraciones.find((x) => x.name === "view_page");
    expect(ver.parameters.properties.url?.type).toBe("STRING");
    expect(ver.parameters.properties.url.description).toMatch(/another site/);
    expect(ver.parameters.required).toEqual(["mode"]);
    const usar = declaraciones.find((x) => x.name === "use_page");
    expect(usar.parameters.properties.url?.type).toBe("STRING");
    expect(usar.description).toMatch(/With url, the visit is to another site/);
    expect(usar.parameters.required).toEqual(["steps"]);
    const leer = declaraciones.find((x) => x.name === "web_fetch");
    expect(leer.description).toMatch(/view_page with its url/);
  });

  // 🔴 El esquema NO puede anunciar un módulo retirado: Reservas se retiró el
  // 2026-08-21 y el enum escrito a mano siguió ofreciéndolo.
  it("toggle_module enum matches AGENT_MODULES", () => {
    const d = buildFunctionDeclarations().find((x) => x.name === "toggle_module") as any;
    expect(d.parameters.properties.module.enum).toEqual([...AGENT_MODULES]);
    expect(d.parameters.required).toContain("module");
  });
  // 🔴 REAPUNTADA el 2026-09-05, no retirada. Exigía el literal `/api/f/`, que
  // vivía en la línea de REGLAS DURAS. Esa línea se recortó a su mitad de
  // CONDUCTA —ofrecer el formulario, el ejemplo con la herramienta, los módulos
  // ADEMÁS— porque la MECÁNICA la dice ahora el contrato, y la dice mejor: trae
  // el modo de fallo. La ruta literal no la necesita el modelo (se le prohíbe
  // escribir el `action`), así que fijarla era fijar una redacción, no la verdad.
  //
  // La verdad son TRES cosas, y las tres se comprueban aquí: que funcionan, que
  // no se les escribe `action`/`method`/JavaScript, y qué pasa si igualmente se
  // les cuelga un `onsubmit`. La tercera es la que se midió el 2026-09-05:
  // 4 de 12 páginas entregaban un formulario que cancelaba su propio envío.
  it("el prompt dice la VERDAD sobre los formularios", () => {
    const p = instruccionesDeLen();
    // La conducta, en LO QUE HAY Y LO QUE NO: ofrécelo, no lo desaconsejes.
    // Dicho en llano desde la auditoría del 2026-09-29: el «SÍ» contestaba a
    // una regla vieja que el modelo nunca vio.
    expect(p).toContain("Forms work");
    expect(p).toContain("offer the form; WhatsApp or the chat in addition, not instead");
    // La mecánica, en el contrato: el destino lo pone el publicador.
    expect(p).toMatch(/bakes the `<form>`'s `action` into it/);
    expect(p).toMatch(/DON'T give it an `action`/);
    // Y el modo de fallo, que es lo que de verdad rompía la página.
    expect(p).toMatch(/CANCELS the real submission/);
  });
  // RETIRADAS el 2026-08-26 con motion, música y 3D: las tres herramientas de
  // settings salieron del catálogo. Eran presets nuestros que suplían el
  // JavaScript prohibido —una coreografía de scroll, un reproductor flotante y
  // una escena WebGL— y el modelo ahora escribe la animación, el reproductor y
  // el canvas dentro del documento, pudiendo hacer EL que la página pide.
  // LA LÁPIDA de `preparar_marketing` (Len 2.1, 2026-09-30): 0 llamadas en la
  // historia de producción, y la pestaña Marketing elige el rubro sola. Esta
  // prueba sujetaba su esquema; ahora sujeta que no vuelva.
  it("preparar_marketing ya no está en el catálogo", () => {
    expect(buildFunctionDeclarations().some((x) => x.name === "preparar_marketing")).toBe(false);
  });
  it("find_photo exposes query + style as optional strings, nothing required", () => {
    const d = buildFunctionDeclarations().find((x) => x.name === "find_photo") as any;
    expect(d.parameters.properties.query.type).toBe("STRING");
    expect(d.parameters.properties.style.type).toBe("STRING");
    // style is a free string (typos just yield zero matches, not an error) —
    // no enum constraint, so the model can't get stuck on an out-of-date list.
    expect(d.parameters.properties.style.enum).toBeUndefined();
    expect(d.parameters.required).toBeUndefined();
  });
  it("edit_image requires image_url + instruction as strings", () => {
    const d = buildFunctionDeclarations().find((x) => x.name === "edit_image") as any;
    expect(d.parameters.properties.image_url.type).toBe("STRING");
    expect(d.parameters.properties.instruction.type).toBe("STRING");
    expect(d.parameters.required).toEqual(["image_url", "instruction"]);
    // The description must steer the model away from external URLs and toward
    // find_photo for brand-new photos.
    expect(String(d.description)).toContain("find_photo");
  });
  /**
   * EL ENUM SALE DE LA FUENTE. Escrito a mano se quedaría atrás el día que se
   * añada un campo —igual que le pasó al enum de módulos con Reservas— y el
   * modelo leería como válido un campo que el aplicador rechaza.
   */
  // ⚰️ Aquí se comprobaba que `guardar_dato_del_negocio` ofreciera exactamente
  // los campos del perfil. La herramienta se retiró el 2026-08-31 con el perfil
  // de negocio: los datos del dueño viven en su página, no en otra tabla.
  it("🔴 ya NO declara herramientas que escriban en el perfil de negocio", () => {
    const nombres = buildFunctionDeclarations(process.env).map((t) => t.name);
    expect(nombres).not.toContain("guardar_dato_del_negocio");
    expect(nombres).not.toContain("recordar_del_negocio");
    // BRAZO DE CONTROL: la memoria de la PERSONA NO es su hermana y se queda —
    // users.agentMemory no está escrita en ninguna página—; desde plans/len-md
    // es el fichero ~/.len/LEN.md.
    expect(buildAgentSystemPrompt()).toContain("~/.len/LEN.md");
  });

  it("pieza 5: la línea de session-query de DeepSeek, sin las herramientas de trace que Len no tiene", () => {
    const p = buildAgentSystemPrompt();
    expect(p).toContain("Use session_search to find relevant work from prior sessions, or session_event_search to search earlier events in one session.");
    expect(p).toContain("Follow a useful hit with session_event_read when you need exact data.");
    expect(p).not.toContain("session_trace");
  });

  it("pieza 6: con la terminal, correr lo directo y mirar el código de salida (Claude Code + DeepSeek); sin ella, nada de bash", () => {
    const con = buildAgentSystemPrompt();
    expect(con).toContain("run the direct command and adjust with its output instead of perfecting it in your head");
    expect(con).toContain("investigate failures before moving on");
    expect(buildAgentSystemPrompt({ OPENLEN_TERMINAL: "0" })).not.toContain("investigate failures before moving on");
  });

  // LEN.md (plans/len-md): la memoria como la de Claude Code — las capas, los
  // tipos de nota, qué NO se guarda y que una memoria vieja se corrige o se borra.
  it("LEN.md: el prompt explica las capas, los tipos y que la memoria se corrige", () => {
    const p = buildAgentSystemPrompt();
    const seccion = p.slice(p.indexOf("MEMORY — ")).split(SALTO + SALTO)[0];
    expect(seccion).toContain("~/.len/LEN.md");
    expect(seccion).toContain("/LEN.md");
    expect(seccion).toContain("/.len/memory/");
    expect(seccion).toMatch(/feedback[\s\S]*project[\s\S]*reference/);
    expect(seccion).toMatch(/Record success too/);
    expect(seccion).toMatch(/Do NOT save/);
    expect(seccion).toMatch(/update or remove it/);
    expect(p).not.toContain("/memoria/");
    expect(p).not.toContain("Lines are only added");
  });
  it("publish exposes optional subdomain + languages(ARRAY of STRING), nothing required, enumerates PUBLISH_LOCALES", () => {
    const d = buildFunctionDeclarations().find((x) => x.name === "publish") as any;
    expect(d.parameters.type).toBe("OBJECT");
    expect(d.parameters.properties.subdomain.type).toBe("STRING");
    expect(d.parameters.properties.languages.type).toBe("ARRAY");
    expect(d.parameters.properties.languages.items.type).toBe("STRING");
    // Both optional — the tool asks the user for a subdomain when there's no
    // claim, rather than failing schema validation.
    expect(d.parameters.required).toBeUndefined();
    // The valid language codes are enumerated in the languages parameter (F4: the
    // detail of each parameter lives in it), generated from the PUBLISH_LOCALES
    // import (never hardcoded).
    for (const l of PUBLISH_LOCALES) expect(String(d.parameters.properties.languages.description)).toContain(l.code);
    // The user-tap gate must be conveyed to the model.
    expect(String(d.description).toLowerCase()).toContain("user");
  });
  // LA LÁPIDA de «datos vivos» (Len 2.1, 2026-09-30): 0 llamadas en la historia
  // de producción y 0 de 118 proyectos con una hoja conectada. Se retiró la
  // función entera, y ésta era su única puerta.
  it("conectar_datos_vivos ya no está en el catálogo", () => {
    expect(buildFunctionDeclarations().some((x) => x.name === "conectar_datos_vivos")).toBe(false);
  });
});

describe("buildAgentSystemPrompt", () => {
  // INVERTIDO el 2026-08-25. Esta prueba decía «ON/subpágina no anuncia
  // runtime» y era cierta, pero describía una limitación de almacenamiento —una
  // sola columna para la cápsula— vendida como regla de producto. Ahora cada
  // página guarda la suya, así que con el interruptor encendido el prompt es el
  // MISMO en todas: el Agente no tiene por qué saber en qué documento está para
  // saber si puede escribir JavaScript.
  // PIEZA 2 DE LEN 2.5: el contexto se compacta solo (lib/agent/compaction/), así
  // que el prompt ya puede decirlo — antes de existir habría sido mentira (§1.4,
  // p. 11, de INVESTIGACION-2-5-AL-LIMITE.md). Claude Code dice lo mismo en su
  // gestión del contexto; aquí con palabras nuestras, porque su texto no se copia.
  it("le dice que lo viejo se resume solo y que termine lo pedido en vez de cerrar antes de tiempo", () => {
    const p = instruccionesDeLen();
    expect(p).toContain("its older part is summarized automatically");
    expect(p).toContain("instead of wrapping up early or leaving it half done");
  });

  // CUÁNDO PREGUNTAR, como Claude Code, con
  // palabras nuestras. Holi, 11/10: ante «¿la img dónde se guarda?» Len escribió
  // una prueba en el proyecto para comprobar la dirección (turno 13); y ante «no
  // empieces a programar hasta que me entiendas» preguntó píxeles y pantallas,
  // decisiones suyas, en vez de enseñar lo que había entendido (turno 5).
  it("🔴 una pregunta se contesta con palabras, sin cambiar sus ficheros; si además pide trabajo, contesta y lo hace", () => {
    for (const p of [buildAgentSystemPrompt({}), buildAgentSystemPrompt({}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" })]) {
      expect(p).toContain("If they are asking a question or still making up their mind, what they want is your answer in words, not a change to their files");
      expect(p).toContain("answer first and then do it");
    }
  });

  // A QUESTION UNRELATED TO THE PAGE (26/10), as Claude Code: it does not refuse
  // it, it answers normally without touching the project. Len used to say «that
  // isn't mine» and go back to the page, and charged the turn anyway.
  it("🔴 a question unrelated to the page is answered normally, not turned away", () => {
    for (const p of [buildAgentSystemPrompt({}), buildAgentSystemPrompt({}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" })]) {
      expect(p).not.toContain("not a general chatbot");
      expect(p).not.toContain("say so gracefully and come back to it");
      expect(p).toContain(
        "You don't have to use the project for everything. If the request is unrelated to it, answer normally without reading or writing the project.",
      );
    }
  });

  it("declares present with DeepSeek's text, only with skills on", () => {
    // With the terminal computer: DeepSeek's text. Without it, only screenshots (Len 3.2, G1; declaracion.test.ts).
    const present = buildFunctionDeclarations({}, { realTerminal: true }).find((d) => d.name === "present");
    expect(String(present?.description)).toMatch(/^Declare existing files as final deliverables for the user\./);
    expect(String(present?.description)).toContain("The user gets a copy of each file as it is when you call it.");
    expect(JSON.stringify(present?.parameters)).toContain("at most 4 per call");
    expect(buildFunctionDeclarations({ OPENLEN_SKILLS: "0" }).some((d) => d.name === "present")).toBe(false);
  });

  it("declares skill only with skills on, with DeepSeek's text", () => {
    const on = buildFunctionDeclarations({}).find((d) => d.name === "skill");
    expect(on?.description).toBe(
      "Load the full instructions for a skill. Call it before acting on a task that names or clearly matches a skill in the session skill catalog.",
    );
    expect(JSON.stringify(on?.parameters)).toContain("The exact skill name from the available skills list.");
    expect(buildFunctionDeclarations({ OPENLEN_SKILLS: "0" }).some((d) => d.name === "skill")).toBe(false);
  });

  it("🔴 web_search is what current events and recent data go through, as Claude Code's WebSearch", () => {
    const web = buildFunctionDeclarations().find((d) => d.name === "web_search");
    expect(web?.description).toContain("current events and recent data");
    expect(web?.description).toContain("beyond your knowledge cutoff");
  });

  it("🔴 pregunta antes de empezar sólo sin una lectura más probable; si quiere aprobar antes de seguir, se para y enseña lo entendido", () => {
    for (const p of [buildAgentSystemPrompt({}), buildAgentSystemPrompt({}, "len", { catalogo: "2026-11", entrada: "/src/main.tsx" })]) {
      expect(p).toContain("Ask before starting only when you can't tell which reading of the request is the most likely");
      expect(p).toContain("say in your final message which reading you went with");
      expect(p).toContain("details you can decide yourself (how much, where, in what order) are never a reason to ask");
      expect(p).toContain("If they ask you to wait for their OK before going on —on what you understood, on a plan—, stop there and show it to them");
      // La regla vieja dejaba preguntar por los detalles de una lectura equivocada.
      expect(p).not.toContain("you ask only when the possible readings lead to very different work");
    }
  });

  it("el prompt le ofrece escribir JavaScript, esté en la página que esté", () => {
    const p = instruccionesDeLen();
    expect(p).toContain("<script>");
    expect(p).not.toContain("OpenLen NO ejecuta JavaScript de la página");
  });

  // EMOJIS (spec local 2026-11-21-emojis-en-el-chat): Jesús wants them for more life in the messages. In the chat, now and
  // then and in TONE; in files, the rule that was already there, unchanged and below; and none in what Len writes for
  // others —a commit, a draft reply that a customer reads in the owner's voice.
  it("🔴 in the chat, an emoji now and then; in files, their own rule below; none in what goes to others", () => {
    const p = buildAgentSystemPrompt();
    expect(p.indexOf("TONE:")).toBeGreaterThan(0);
    expect(p.indexOf("HOW TO WORK:")).toBeGreaterThan(p.indexOf("TONE:"));
    const tone = p.slice(p.indexOf("TONE:"), p.indexOf("HOW TO WORK:"));
    expect(tone).toContain(EMOJIS_IN_CHAT);
    expect(EMOJIS_IN_CHAT).toMatch(/^- In the chat, an emoji now and then/);
    expect(EMOJIS_IN_CHAT).toContain("in a whole answer at most");
    expect(EMOJIS_IN_CHAT).toContain("commit messages");
    expect(EMOJIS_IN_CHAT).toContain("a draft reply to a customer");
    const fileRule = "No emojis in the files unless the user asks for them.";
    expect(p.indexOf(fileRule)).toBeGreaterThan(p.indexOf(EMOJIS_IN_CHAT));
  });

  // EL PROMPT NO PUEDE OFRECER LO QUE NO EXISTE. Hasta el 2026-08-27 abría con
  // «los módulos (reservas, cuentas, chat, catálogo…) son features REALES ya
  // construidas» y quince líneas más abajo, en el mismo prompt, decía que
  // Reservas y Cuentas SE RETIRARON. Las dos frases viajaban juntas al modelo y
  // la primera es la que suena a promesa: el usuario pide reservas, el Agente
  // ya leyó que son una feature real. Desde la auditoría del 2026-09-29 la
  // apertura no nombra ningún módulo: los que existen van en su bloque, que se
  // deriva de `AGENT_MODULES` (ver «cada módulo que el prompt enumera…»).
  it("la frase de apertura no ofrece ningún módulo retirado", () => {
    const p = buildAgentSystemPrompt();
    // Hasta el primer encabezado (TONO:). Medía hasta «REGLAS DURAS», que H4
    // (2026-09-26) renombró a «CÓMO TRABAJAR»; sin el ancla, la «apertura» era
    // el prompt entero.
    expect(p.indexOf("TONE:")).toBeGreaterThan(0);
    const abre = p.slice(0, p.indexOf("TONE:")).toLowerCase();
    expect(abre).toContain("you are len");
    for (const retirado of ["reservas", "cuentas", "pedidos", "comentarios", "broadcast", "miembros"]) {
      expect(abre, `la apertura sigue ofreciendo ${retirado}, que se retiró`).not.toContain(retirado);
    }
  });

  /** El bloque del prompt que abre con `titulo`, hasta el renglón en blanco. */
  const bloqueDe = (prompt: string, titulo: string): string =>
    prompt.slice(prompt.indexOf(titulo)).split(SALTO + SALTO)[0];

  // NINGUNA FICHA SIN FUNCIÓN DETRÁS. `cambiar_motion` se retiró el 2026-08-26
  // y su ficha se quedó en HERRAMIENTAS DE SETTINGS, con instrucciones de uso:
  // el modelo leía «usa look="off" para apagarla» sobre una función que ya no
  // se declaraba. Es el mismo fallo silencioso del enum de módulos, un párrafo
  // más arriba del prompt.
  it("cada herramienta que el prompt describe está DECLARADA", () => {
    const p = buildAgentSystemPrompt();
    const declaradas = new Set(buildFunctionDeclarations().map((d) => String(d.name)));
    // Desde H4 (2026-09-26) el único bloque que describía herramientas era el
    // de las diferidas, y se fue con ellas en Len 2.1: el prompt ya no describe
    // ninguna. Lo que queda por vigilar es que no vuelva un bloque así con
    // fichas de herramientas que no existen.
    expect(p).not.toContain("HERRAMIENTAS QUE SE CARGAN CUANDO HACEN FALTA");
    for (const m of p.matchAll(/^- ([a-z]+_[a-z_]+):/gm)) {
      expect(declaradas, `el prompt describe ${m[1]}, que no se declara`).toContain(m[1]);
    }
  });

  // Y su gemela para los módulos: la lista que el prompt enumera es la misma
  // que el enum de `toggle_module`, no una copia que se queda atrás.
  it("cada módulo que el prompt enumera está en AGENT_MODULES", () => {
    const p = buildAgentSystemPrompt();
    const bloque = bloqueDe(p, "MODULES YOU CAN OPERATE");
    const listados = [...bloque.matchAll(/^- ([a-z_]+):/gm)].map((m) => m[1]);
    expect(listados).toEqual([...AGENT_MODULES]);
  });

  it("voltea agente + contrato completo + CONDUCTAS sin anexar otro contrato", () => {
    // Without Shopify's line: it writes Shopify's own `onclick="…addLine(event)…"`
    // markup on purpose, and has its own tests (manual-de-la-plataforma.test.ts).
    vi.stubEnv("OPENLEN_SHOPIFY", "0");
    const p = instruccionesDeLen();
    vi.stubEnv("OPENLEN_UNIFIED_PROJECT", "0");
    const pLegacy = instruccionesDeLen();
    vi.unstubAllEnvs();

    for (const id of ["agente", "contrato-completo", "conductas"] as const) {
      expect(p).not.toContain(clauseMarker(id));
    }
    for (const mentira of [
      "NEVER your own JavaScript",
      "the script is deleted",
      "NUNCA tu propio JavaScript",
      "NUNCA tu propio JavaScript, ni una línea",
      // LAS CINCO DEL 2026-08-27. La cláusula del JavaScript ya se volteaba
      // —el prompt SÍ decía «Puedes escribir el JavaScript de la página»— pero
      // cinco reglas duras sobrevivían al cambio y decían lo contrario. Jesús
      // pidió un carrito y le contestó «un carrito de compras NO EXISTE en
      // OpenLen»: es la línea de abajo recitada casi palabra por palabra.
      //
      // Las reglas duras ganan a una cláusula suelta. Un prompt que se
      // contradice no es un prompt a medio arreglar: es el prohibitivo.
      "fuera de tu catálogo",
      "blog dinámico, buscador interno",
      "no la construyas como maqueta estática",
      "NUNCA fabriques en HTML lo que ya existe como módulo",
      "eso NO se resuelve con un script",
      // Y las CONDUCTAS, retiradas el 2026-08-23 con sus recetas.
      "una CONDUCTA quedó mal cableada",
    ]) {
      expect(p, `quedó la prohibición obsoleta: ${mentira}`).not.toContain(mentira);
    }
    for (const marcador of MARCADORES_DE_CONDUCTAS) {
      expect(p, `quedó el marcador declarativo ${marcador}`).not.toContain(marcador);
    }
    expect(p).not.toContain("data-ol-sticky");
    expect(p).toContain("<script>");
    // Sin «usa `addEventListener`, no `onclick`» desde el 2026-09-29: el
    // editor ya no borra los `on*` (lib/publish/el-on-del-modelo.test.ts), así
    // que la regla protegía a la plataforma, no al modelo.
    expect(p).not.toContain("addEventListener");
    expect(p).not.toContain("onclick=");
    // POR SUSTANCIA, NO POR ENCABEZADO — ver el mismo cambio en context.test.ts.
    // «LAS DOS MITADES» ya no va en el prompt desde el 2026-09-29: la hace
    // cumplir el diagnóstico `clase-sin-estilo` (prompts-superficies.test.ts).
    expect(p).not.toContain("BOTH HALVES");
    // Sin «La página tiene que funcionar SIN él» ni «prefiere el CSS puro»
    // desde el 2026-09-29: nacieron cuando la plataforma tiraba el script, y
    // ya no lo tira. «No escondas contenido» se queda, con el porqué que es
    // verdad hoy: que el script del propio modelo falle.
    expect(p).not.toContain("funcionar SIN él");
    expect(p).not.toContain("CSS puro");
    expect(p).toContain("if the script fails, the page arrives blank");
    expect(p).not.toContain("si el script se descarta");
    // LA FRONTERA ES EL SERVIDOR, NO EL CATÁLOGO.
    expect(p).toContain("is not limited by your list of tools but by whether it needs a server");
    expect(p).toContain("WHAT REALLY CAN'T BE DONE");
    expect(p).toContain("there is no payment gateway");
    // EL CARRITO SE NOMBRA COMO POSIBLE, Y EN AFIRMATIVO (en unificado y en modo página clásico).
    expect(p).toContain("Everything that runs in the browser —a cart, a calculator, a configurator, a game—");
    expect(p).not.toContain("maqueta muerta\"");
    expect(p).toContain("do it without arguing with them about their business");
    expect(p).not.toContain("INTERACTION WITH JAVASCRIPT");
    // Modo página clásico (OPENLEN_UNIFIED_PROJECT=0) conserva su frase de localStorage y carrito.
    expect(pLegacy).toMatch(/A cart \(buttons that add/);
    expect(pLegacy).toContain("you build them, even if what they save stays in the browser");
    expect(pLegacy).toContain("SURVIVES closing the tab");
  });

  it("carries the hard rules and module knowledge", () => {
    const p = buildAgentSystemPrompt();
    // Los módulos que QUEDAN se encienden en vez de maquetarse; lo demás se
    // construye. La redacción vieja («NUNCA fabriques… login falso, calendario
    // falso») nombraba dos módulos retirados y prohibía construir lo que hoy
    // sí se puede.
    expect(p).toContain("If something ALREADY EXISTS as a module, turn it on");
    expect(p).toContain("Everything else that lives in the browser, YOU build");
    expect(p).toContain("toggle_module");
    for (const m of AGENT_MODULES) expect(p).toContain(m);
    // Len 2.0 no trabaja con ids: ninguno de los dos marcadores se nombra.
    // `data-slot-path` sigue prohibido, pero desde el 2026-09-29 lo dice la
    // puerta y no el prompt: Write y Edit lo rechazan con su error
    // (herramientas-de-ficheros.test.ts, «marcador reservado»).
    expect(p).not.toContain("data-op-id");
    expect(p).not.toContain("data-slot-path");
  });

  it("🔴 el prompt no nombra ninguna herramienta retirada", () => {
    const p = buildAgentSystemPrompt();
    for (const vieja of [...RETIRADAS, "prueba_js", "ver_pagina", "incluir_documento", 'target="runtime"', "página activa"]) {
      expect(p, `el prompt nombra ${vieja}`).not.toContain(vieja);
    }
  });

  it("el prompt enseña a trabajar el sitio como ficheros: leer, cambiar el trozo, no reteclear", () => {
    const p = buildAgentSystemPrompt();
    expect(p).toContain("/index.html");
    expect(p).toContain("/<slug>/index.html");
    // Buscar, con la terminal (encendida por defecto desde N45).
    for (const h of ["Read", "Edit", "Write", "bash"]) expect(p).toContain(h);
  });

  // H8 (2026-09-26): en E las tres taquerías reescribieron con Write una página
  // que ya tenía su diseño, para cumplir la guía, y perdieron el lema del dueño.
  it("H8 · la página que ya existe manda: se edita a su manera, la guía es para lo que Len crea", () => {
    const p = instruccionesDeLen();
    expect(p).toContain("What you add to a project that already exists is written the way it is already written");
    expect(p).toContain("their texts stay exactly as they are, word for word");
    expect(p).toContain("DESIGN GUIDE (for the pages you create yourself and for a redesign you are asked for;");
    // El bloque oscuro, sólo en lo que crea (desde el 2026-09-29, con el
    // interruptor que Len elija: ver `vocabulario-ol` en publish-contract-min).
    expect(p).toContain("On a page you create yourself, also write its dark version");
    // La orden que empujaba a convertir la página entera ya no está.
    expect(p).not.toContain("If the page doesn't define it yet, write it yourself");
    expect(p).not.toContain("If the page doesn't have one yet, write its dark version yourself");
    // Modo página clásico (OPENLEN_UNIFIED_PROJECT=0).
    vi.stubEnv("OPENLEN_UNIFIED_PROJECT", "0");
    expect(instruccionesDeLen()).toContain("What you add to a page that already exists is written the way that page is written");
    vi.unstubAllEnvs();
  });
  // MOTION, MÚSICA Y 3D salieron de esta lista el 2026-08-26 con sus
  // herramientas. Lo que sigue vigilado es que el prompt conozca las que
  // quedan y todos los presets de tema.
  // Y el prompt tampoco la nombra: una herramienta que ni está cargada ni se
  // puede cargar, anunciada, es una palanca a ninguna parte.
  it("el prompt ya no nombra preparar_marketing (retirada en Len 2.1)", () => {
    const p = buildAgentSystemPrompt();
    expect(p).not.toContain("preparar_marketing");
  });
  // El permiso de images.openlen.com vive desde el 2026-09-26 en la descripción
  // de `find_photo` (siempre cargada): la sección FOTOS del prompt repetía la
  // herramienta. Es lo que reconcilia la foto del catálogo con el «ninguna URL
  // de imagen externa» de la guía de diseño.
  it("carries the F2 Task 5 find_photo knowledge and the images.openlen.com permission note", () => {
    const p = buildAgentSystemPrompt();
    expect(p).toContain("find_photo");
    const d = (buildFunctionDeclarations() as { name: string; description: string }[]).find((x) => x.name === "find_photo")!.description;
    expect(d).toContain("images.openlen.com");
    expect(d).toMatch(/doesn't count as an external image/);
  });
  it("carries the F2 Task 6 edit_image knowledge: on-page-only, per-turn, and the find_photo cross-ref", () => {
    const p = buildAgentSystemPrompt();
    expect(p).toContain("edit_image");
    expect(p).toContain("turn");
    expect(p).toContain("find_photo");
  });
  // Desde el 2026-09-26 esto vive en la DESCRIPCIÓN de `publicar`, no en el
  // prompt: el prompt lo repetía casi palabra por palabra, y en Claude Code lo
  // de cada herramienta va en su descripción.
  it("carries the F2 Task 7 publish knowledge: always waits for the user's tap", () => {
    const decl = buildFunctionDeclarations().find((x) => x.name === "publish")!;
    const d = String(decl.description);
    // The hard rule — the agent never publishes directly; the tap is the gate.
    expect(d).toContain("subdomain");
    expect(d).toContain("NEVER publishes on its own");
    expect(d).toContain('ONLY when the user taps "Publish"');
    // The agent can add/set languages but never clear them — that's the
    // publish modal's job (the card omits `languages` when the list is empty).
    // F4: dicho en el parámetro, que es donde lo lee al rellenarlo.
    expect(JSON.stringify(decl.parameters)).toContain("REMOVING languages");
    expect(buildAgentSystemPrompt()).not.toContain("PUBLICAR (publicar)");
  });
  // Medido, no supuesto: con la redacción anterior DeepSeek reclamaba el
  // subdominio de MUESTRA —"mi-negocio", tomado del «p. ej.» de la propia
  // instrucción— 3 de 3 veces, y le enseñaba al usuario una tarjeta para
  // confirmar una dirección que jamás pidió. Gemini no caía, así que nada lo
  // habría delatado hasta que un usuario reclamara un nombre ajeno.
  //
  // Un ejemplo con forma de valor en la posición donde el modelo tiene que
  // NO poner un valor es una trampa, no una ayuda.
  it("nunca le ofrece al modelo un subdominio de muestra que pueda reclamar", () => {
    const p = buildAgentSystemPrompt();
    const publicar = buildFunctionDeclarations().find((d) => d.name === "publish");
    // F4: la descripción y sus parámetros, que es lo que el modelo lee de ella.
    const description = JSON.stringify(publicar);
    for (const text of [p, description]) {
      expect(text).not.toMatch(/p\.\s?ej\.\s*[a-z0-9-]+\s*\)/i);
      expect(text).not.toContain("mi-negocio");
    }
    // Y la prohibición tiene que estar dicha, no sólo implícita. Desde el
    // 2026-09-26 se dice una vez, en la herramienta: el prompt la repetía.
    expect(description).toContain("NEVER make one up");
  });

  // RETIRADA el 2026-08-26, y es la más elocuente del barrido: fijaba que el
  // prompt le dijera al modelo «tu JavaScript NO sobrevive, la interactividad
  // es CSS o una CONDUCTA con nombre, nunca tu propio script».
  //
  // Era verdad cuando se escribió, y por eso existían las conductas: un
  // catálogo de recetas para aproximar lo que hace un `<script>`. Ahora el
  // script sobrevive porque es parte del documento, así que la frase pasó de
  // ser un aviso honesto a ser una mentira — y una prueba que la exigía la
  // habría mantenido viva.

  // INVERTIDA dos veces: el 2026-08-29 se cayó `intent="lista"` con las
  // colecciones, y en Len 2.1 (2026-09-30) la herramienta entera con «datos
  // vivos». Lo que el prompt no puede volver a llevar es ni la herramienta, ni
  // sus marcadores, ni el vocabulario de la colección.
  it("el prompt ya no lleva datos vivos ni colecciones", () => {
    const p = buildAgentSystemPrompt();
    expect(p).not.toContain("conectar_datos_vivos");
    expect(p).not.toContain("data-ol-live");
    expect(p).not.toContain('intent="lista"');
    // `solo lectura` a secas NO sirve como aserción: el prompt lo usa para
    // otras cosas legítimas —leer no muta, la búsqueda de fotos
    // tampoco—. Lo que no puede quedar es el vocabulario de la colección.
    expect(p.toLowerCase()).not.toContain("colección");
    expect(p.toLowerCase()).not.toContain("collections");
  });
  it("carries the link rule: user URLs verbatim, absolute, never invented, /<slug> for internal pages", () => {
    const p = instruccionesDeLen();
    expect(p).toContain("THEIR DATA AND THEIR LINKS");
    expect(p).toContain("Links they give you go verbatim and absolute; never guess a handle or URL.");
    expect(p).toContain("/<slug>/index.html");
    // Modo página clásico (OPENLEN_UNIFIED_PROJECT=0) conserva el bloque largo con href="#" y SILENT.
    vi.stubEnv("OPENLEN_UNIFIED_PROJECT", "0");
    const pLegacy = instruccionesDeLen();
    vi.unstubAllEnvs();
    expect(pLegacy).toContain("LINKS");
    expect(pLegacy).toContain("VERBATIM");
    expect(pLegacy).toContain('href="#"');
    expect(pLegacy).toContain("SILENT");
    expect(pLegacy).toContain("menu.html");
    expect(pLegacy).toContain("/<slug>");
  });

  // ── LÁPIDAS del 2026-08-29 ────────────────────────────────────────────────
  //
  // `collections` murió con el hub de Módulos: lo que hacía lo hace mejor un
  // almacén declarado en la página (retirado a su vez el 2026-10-04: hoy, el
  // backend de Supabase), sin nada que activar. Estas aserciones no son ceremonia — un prompt que sigue ofreciendo
  // lo retirado hace que el modelo lo intente, falle, y el usuario pague el
  // turno. Ya pasó con Pedidos y con Reservas.
  // 11/11/2026, real turns: asked for «an assistant that answers my customers», Len turned on the old page assistant
  // (toggle_module "assistant") AND offered create_assistant — two doors to one wish, and the old one won the page.
  // As Claude Code does with a tool another replaces: the replaced one is not offered. Her own assistant
  // (create_assistant) is the only door; pages that already have the old one keep it (the Inbox's switch).
  it("🔴 Len has one door to an assistant: the old page assistant is not a module he can switch", () => {
    expect([...AGENT_MODULES]).toEqual(["chat"]);
  });

  it("`collections` ya no es un módulo del Agente", () => {
    // `toggle_module` SE QUEDA: es como se enciende el Chat. Lo que muere es
    // que `collections` sea uno de sus valores posibles.
    expect([...AGENT_MODULES]).toEqual(["chat"]);
  });

  // ⚰️ Aquí vivía «datos vivos conserva valores y pierde lista» (2026-08-29).
  // Len 2.1 se llevó la herramienta entera: ver «conectar_datos_vivos ya no
  // está en el catálogo».

  it("ninguna descripción de herramienta ofrece colecciones", () => {
    const todo = buildFunctionDeclarations()
      .map((d) => (d as { description?: string }).description ?? "")
      .join(" ");
    expect(todo).not.toMatch(/collections/i);
  });

  it("el prompt del sistema tampoco", () => {
    expect(buildAgentSystemPrompt()).not.toMatch(/collections/i);
  });
});

// ── LO QUE EL AGENTE CREÍA QUE PODÍA, Y NO ───────────────────────────────────
//
// Las dos salen de una sesión real de un usuario (2026-08-31). Se miden sobre
// la CADENA QUE SE MANDA (`buildAgentSystemPrompt` / `buildFunctionDeclarations`)
// y no sobre el fichero: ninguna constante viaja tal cual, y este repo ya pagó
// tres veces por confundir el texto fuente con el prompt vivo.
describe("lo que el Agente cree que puede", () => {
  it("🔴 no ofrece un dominio de publicación escrito a mano", () => {
    const tools = JSON.stringify(buildFunctionDeclarations(process.env));
    // Le decía al usuario «por ejemplo lamarea.openlen.com» mientras producción
    // publica en .app desde el 2026-08-23. `images.openlen.com` es otra cosa —
    // el catálogo de fotos— y por eso se mira sólo el patrón de subdominio.
    expect(tools).not.toMatch(/<subdomain>\.openlen\.com/);
    expect(tools).toContain("<subdomain>.");
  });

  it("🔴 no sustituye lo que ya funciona por su propia alternativa", () => {
    const p = buildAgentSystemPrompt();
    // MEDIDO: el usuario tenía una sección de reseñas, se topó con un límite, y
    // el Agente le reescribió el formulario para que abriera WhatsApp. Nadie se
    // lo pidió, y su diagnóstico del límite era correcto — bastaba con decirlo.
    expect(p).toContain("don't put your alternative in place of what already works");
    // La otra mitad (no discutirle el negocio) cubre lo que el usuario PIDE;
    // ésta cubre lo que YA ESTÁ construido. Desde el 2026-09-29 van en la
    // MISMA regla, y se comprueban las dos porque la segunda se coló justo por
    // el hueco entre ambas cuando eran dos.
    expect(p).toContain("do it without arguing with them about their business");
  });

  it("sabe que la navegación es de TODO el sitio, no de una página", () => {
    const p = buildAgentSystemPrompt({});
    expect(p).toMatch(/A CHANGE GOES THROUGH EVERY FILE THAT DEPENDS ON IT/);
    expect(p.slice(p.indexOf("A CHANGE GOES THROUGH EVERY FILE THAT DEPENDS ON IT")).split(String.fromCharCode(10))[0]).toContain("grep in bash");
    // Modo página clásico (OPENLEN_UNIFIED_PROJECT=0).
    const pLegacy = buildAgentSystemPrompt({ OPENLEN_UNIFIED_PROJECT: "0" });
    expect(pLegacy).toMatch(/NAVIGATION BELONGS TO THE WHOLE SITE/);
    expect(pLegacy.slice(pLegacy.indexOf("NAVIGATION BELONGS TO THE WHOLE SITE")).split(String.fromCharCode(10))[0]).toContain("grep in bash");
  });

  it("y comprueba lo que no controla ANTES de construirlo", () => {
    expect(buildAgentSystemPrompt()).toContain("Before building something that depends on what you don't control");
  });

  it("pieza 8: lleva la política del encargo de DeepSeek, siempre", () => {
    expect(buildAgentSystemPrompt()).toContain(GOAL_GUIDANCE);
  });

  // ⚰️ AQUÍ SE EXIGÍA que el prompt siguiera diciendo «el BOTÓN FLOTANTE DE
  // CONTACTO no se borra editando la página, lo repinta el PERFIL DEL NEGOCIO,
  // apágalo desde “Barra de contacto flotante”». Retirado el 2026-09-01 junto
  // con la regla, porque era un test que SUJETABA UNA MENTIRA: sus tres
  // aserciones fijaban un mecanismo que ya no existe por ninguna de las tres
  // partes — el perfil se retiró el 2026-08-31, `lib/publish/whatsapp-button.ts`
  // ya no está, y `contactWidget` es una cadena i18n que NINGÚN componente lee.
  //
  // Mientras el test estuvo verde, el usuario que pedía quitar ese botón se
  // llevaba una negativa y una dirección a un interruptor inexistente.
  //
  // BRAZO DE CONTROL, que es lo que se queda: el prompt NO debe volver a
  // nombrar el mecanismo muerto. Si algún día se reconstruye el widget, esta
  // prueba falla y obliga a decidirlo a propósito en vez de por inercia.
  it("ya NO promete un botón flotante que el perfil repinta (mecanismo retirado)", () => {
    const p = buildAgentSystemPrompt();
    expect(p).not.toMatch(/BOTÓN FLOTANTE DE CONTACTO/);
    expect(p).not.toMatch(/Barra de contacto flotante/);
  });
});

// ─── LA CICATRIZ, DEL REVÉS (el sobre, tarea 5) ────────────────────────────
//
// El prompt narraba SIETE fallos pasados en segunda persona — «tú reescribiste
// ese formulario», «contestabas que OpenLen no tiene…», «borraste la 41»—, con
// su fecha y su reproche. Eso es few-shot NEGATIVO: la conducta que más veces
// aparece escrita, y con más detalle, es la mala.
//
// OpenCode resuelve la misma clase de problema con seis <example> que enseñan
// la conducta BUENA y cero narración de fallos. Aquí los hechos se quedan
// —qué es un formulario, dónde llega, qué guarda una versión— y lo que se fue
// es el relato del fallo.
//
// Esta prueba existe porque el arreglo se deshace solo: la forma natural de
// documentar un fallo medido es escribirlo, y sin nadie mirando vuelve.
describe("el prompt enseña la conducta buena, no narra la mala", () => {
  const p = () => buildAgentSystemPrompt();

  it("no le reprocha al modelo nada en segunda persona", () => {
    // Pasado de 2ª persona: es la forma que sólo aparece al narrarle un fallo.
    const reproche = /\b(reescribiste|montaste|contestaste|contestabas|arreglaste|borraste|inventaste|descubriste|dejaste al dueño)\b/g;
    const hallados = p().match(reproche) ?? [];
    expect(hallados, `el prompt volvió a narrar fallos: ${hallados.join(", ")}`).toEqual([]);
  });

  it("y enseña con ejemplos, que es lo que sustituye a la cicatriz", () => {
    const texto = p();
    const abiertos = (texto.match(/<example>/g) ?? []).length;
    const cerrados = (texto.match(/<\/example>/g) ?? []).length;
    // En el prompt unificado quedan los 3 ejemplos transversales (el resto vive en los skills).
    expect(abiertos, "se quedó sin ejemplos: la regla volvió a ser sólo un NO").toBeGreaterThanOrEqual(3);
    expect(cerrados, "hay un <ejemplo> sin cerrar").toBe(abiertos);
    // Modo página clásico (OPENLEN_UNIFIED_PROJECT=0) sigue llevando >= 6 ejemplos.
    const legacy = buildAgentSystemPrompt({ OPENLEN_UNIFIED_PROJECT: "0" });
    const legacyAbiertos = (legacy.match(/<example>/g) ?? []).length;
    const legacyCerrados = (legacy.match(/<\/example>/g) ?? []).length;
    expect(legacyAbiertos).toBeGreaterThanOrEqual(6);
    expect(legacyCerrados).toBe(legacyAbiertos);
  });

  it("tiene una sección de TONO, y va delante de las reglas", () => {
    // Medido antes de esta tarea: UNA línea de tono en 37.073 caracteres,
    // enterrada en mitad de las reglas duras.
    const texto = p();
    expect(texto).toContain("TONE:");
    // «REGLAS DURAS» pasó a «CÓMO TRABAJAR» en H4 (2026-09-26), con el
    // «Delivering work» de Claude Code dentro.
    expect(texto.indexOf("HOW TO WORK:")).toBeGreaterThan(0);
    expect(texto.indexOf("TONE:")).toBeLessThan(texto.indexOf("HOW TO WORK:"));
    // «Reply in the language…» lo leía el modelo como la respuesta FINAL: con el
    // prompt en inglés, los avisos de en medio del turno salían en inglés en 4 de
    // 9 corridas (plans/len-2/corridas/2026-10-03-traduccion-repetir; con el
    // prompt en español, 0 de 237 tramos). La frase dice que TODO llega al
    // usuario, y el idioma como lo dice DeepSeek en su arnés («the language of
    // the user's current request»).
    expect(texto).toContain("Everything you say reaches the user as you say it, not only your final answer: use the language of their current request");
  });
});

// ⚰️ «la vista «Datos» que el prompt nombra existe» (2026-09-17): el prompt
// mandaba al dueño a la lente «Datos» para ver sus almacenes —sin el sitio, Len
// se lo inventaba—, y esto ataba esa frase al componente. La lente se retiró con
// `data-ol-stores` el 2026-10-04, así que ahora se vigila al revés: una regla
// que cita la UI caduca EN SILENCIO cuando esa parte se retira.
describe("la vista «Datos» se retiró y el prompt no la nombra", () => {
  it("ni el prompt la nombra ni el lienzo la ofrece", () => {
    expect(instruccionesDeLen()).not.toContain('the "Data" view');
    expect(buildManualDeLaPlataforma()).not.toContain('the "Data" view');
    const lienzo = readFileSync(
      join(process.cwd(), "components/workspace-v2/preview-area.tsx"),
      "utf8",
    );
    expect(lienzo).not.toContain('value: "datos"');
    expect(lienzo).not.toContain("DatosView");
    const chrome = JSON.parse(
      readFileSync(join(process.cwd(), "messages/es/wsChrome.json"), "utf8"),
    );
    expect(chrome.preview.lente).toEqual({
      pagina: "Vista previa",
      codigo: "Código",
      // F6a: la terminal de Len, sólo con la palanca o comandos guardados.
      terminal: "Terminal",
      // Lo que cambió en cada turno de la sesión, fichero a fichero.
      cambios: "Cambios",
      // Apps (F4): en una app el lienzo la enseña corriendo.
      app: "App",
      // The game mode (spec local 2026-11-05-modo-juego-design, §8.6): in a game, that lens is called «Juego».
      game: "Juego",
    });
  });
});

// ⚰️ «dónde se declara un almacén»: la receta de `data-ol-stores` se retiró del
// todo el 2026-10-04. Lo que sí se vigila: que nada de lo que lee Len la enseñe.
describe("los almacenes data-ol-stores no vuelven", () => {
  it("ni el prompt ni el manual enseñan data-ol-stores ni /datos", () => {
    // Without Shopify's line, whose "store" is the user's Shopify store, not the
    // retired data stores; it has its own tests (manual-de-la-plataforma.test.ts).
    vi.stubEnv("OPENLEN_SHOPIFY", "0");
    const textos: Record<string, string> = {
      prompt: instruccionesDeLen(),
      "/AGENTS.md": buildManualDeLaPlataforma(),
      ...documentosDeLaPlataforma(),
    };
    vi.unstubAllEnvs();
    for (const [donde, texto] of Object.entries(textos)) {
      expect(texto, donde).not.toContain("data-ol-stores");
      expect(texto, donde).not.toMatch(/\/datos\b/);
      expect(texto, donde).not.toMatch(/\bstores?\b/);
    }
    // La terminal también lista sus ficheros, en la descripción de `bash`.
    const bash = buildFunctionDeclarations().find((x) => x.name === "bash");
    expect(bash, "sin `bash` la guarda de abajo no comprueba nada").toBeDefined();
    expect(bash!.description).not.toMatch(/\/datos\b/);
    expect(bash!.description).toContain("/supabase/migrations/");
  });

  // THE GAME MODE (spec local 2026-11-05-modo-juego-design, §8.5): a game's skills too. What is copied from Phaser
  // uses "store" as the English verb, nothing to do with the retired data stores: only that word is let through
  // there (its skills, and our index that quotes their descriptions), as Shopify's line above.
  it("a game's skills don't either; what is copied from Phaser is only let off the word store", async () => {
    const { bundledSkillFiles } = await import("@/lib/agent/skills/bundled");
    const files = Object.entries(bundledSkillFiles({ app: { catalogo: "2026-11", entrada: "/src/main.tsx" }, env: {}, game: true }));
    expect(files.some(([p]) => p.includes("/game-development/references/phaser/")), "the guard must see Phaser's files").toBe(true);
    for (const [path, text] of files) {
      expect(text, path).not.toContain("data-ol-stores");
      expect(text, path).not.toMatch(/\/datos\b/);
      if (!path.includes("/game-development/references/phaser")) expect(text, path).not.toMatch(/\bstores?\b/);
    }
  });
});

// ── 🔴 UNA HERRAMIENTA QUE NO PUEDE CORRER NO SE DECLARA ────────────────────
//
// MEDIDO en la batería del 21/09: `view_page` se declara siempre, pero el
// arnés nunca cablea `deps.observarPagina`, así que la llamada devuelve
// «view_page no está disponible en este entorno». 2 de 8 casos la llamaron
// y se comieron una vuelta entera del modelo para recibir eso.
//
// Es la regla de la casa sobre las palancas, escrita en CLAUDE.md a propósito
// de los conmutadores de Gemini: se BORRARON en vez de dejarlos apagados,
// «porque una palanca que no apunta a nada se lee como una alternativa que
// existe». Una herramienta declarada es exactamente eso.
describe("el catálogo declara lo que de verdad puede correr", () => {
  it("🔴 sin observarPagina, `view_page` NO se declara", () => {
    const con = buildFunctionDeclarations({}).map((d) => d.name);
    const sin = buildFunctionDeclarations({}, { mirarPagina: false }).map((d) => d.name);
    expect(con).toContain("view_page");
    expect(sin).not.toContain("view_page");
    // Y NO SE LLEVA NADA MÁS POR DELANTE: sólo esa.
    expect(sin).toEqual(con.filter((n) => n !== "view_page"));
  });

  it("🔴 sin usarPagina, `use_page` NO se declara, y las dos se apagan por separado", () => {
    const con = buildFunctionDeclarations({}).map((d) => d.name);
    const sin = buildFunctionDeclarations({}, { usarPagina: false }).map((d) => d.name);
    expect(con).toContain("use_page");
    expect(sin).toEqual(con.filter((n) => n !== "use_page"));
    const ninguna = buildFunctionDeclarations({}, { usarPagina: false, mirarPagina: false }).map((d) => d.name);
    expect(ninguna).toEqual(con.filter((n) => n !== "use_page" && n !== "view_page"));
  });

  // CONTRA-PRUEBA: el defecto es declararla. Producción la tiene cableada, así
  // que omitir por omisión habría apagado la herramienta en el producto.
  it("CONTRA-PRUEBA: por omisión se sigue declarando", () => {
    expect(buildFunctionDeclarations({}).map((d) => d.name)).toContain("view_page");
  });
});

// As in Claude Code: custom types reach Len as an appended message
// (lib/agent/subagents/agent-listing.ts), never in the declarations — the catalog doesn't even take them.
it("the subagent declaration names no custom type, so the tools don't move with them", () => {
  const d = buildFunctionDeclarations({}).find((d) => d.name === "subagent")!;
  expect((d.parameters as any).properties.agent_preset.enum).toBeUndefined();
  expect(String(d.description)).toContain("Custom types are listed in <system-reminder> messages in the conversation.");
});

describe("turn continuity, question gate, end-to-end verification and Postgres RPC rules", () => {
  it("guards against stopping after intermediate steps and requires real end-to-end verification", () => {
    const prompt = buildAgentSystemPrompt({});
    expect(prompt).toContain("Ending your turn stops all work until the user replies");
    expect(prompt).toContain("stopping after an intermediate step");
    expect(prompt).toContain("running mocked unit tests checks the code, not that the feature works end to end");
  });

  it("restricts ask_user_question to genuinely blocking decisions and publish to user requests", () => {
    const decls = buildFunctionDeclarations({});
    const ask = decls.find((d) => d.name === "ask_user_question")!;
    const pub = decls.find((d) => d.name === "publish")!;
    expect(String(ask.description)).toContain("only when you are blocked on a decision that is genuinely the user's to make");
    expect(String(pub.description)).toContain("when the user asks to publish");
  });

  it("documents Postgres RPC grants, search_path and partial unique indexes for re-booking", () => {
    const manual = buildManualDeLaPlataforma({});
    expect(manual).toContain("SELECT ... FOR UPDATE");
    expect(manual).toContain("grant execute on function ... to authenticated");
    expect(manual).toContain("set search_path = public");
    expect(manual).toContain("partial unique index");
  });
});
