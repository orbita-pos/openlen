import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Unit tests for the Editor V5 overlay-editor core (jsdom). Playwright owns the
// browser-level e2e/visual suite (tests/e2e/**, run via `npm run test:e2e`).
//
// SCOPE: `include` is intentionally limited to the workspace editor tests. The
// repo also ships 9 pre-existing lib/**/*.test.ts files that were committed
// before any runner existed; they import the native @/lib/html-engine Rust
// binding, which vite can't load (.node) — wiring those (a crate mock or a
// node-env + built binary) is a separate task, not part of Editor V5. The `@`
// alias below is set so they CAN be run explicitly later (`vitest run lib/...`).
export default defineConfig({
  // jsx: "automatic" — the repo's tsconfig.json has "jsx": "preserve" (Next's
  // SWC owns the real transform at build time), so esbuild has no signal to
  // use the react-jsx runtime by default and falls back to classic
  // React.createElement, which needs `React` in scope. None of the app's own
  // .tsx files import a default `React` (they rely on Next's automatic
  // runtime) — this makes vitest's esbuild transform match that, first
  // needed here by scan-overlay.test.tsx.
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      // A server-only module imports
      // "server-only" as a marker. Next resolves it to empty.js in production
      // via the `react-server` exports condition; vitest doesn't set that
      // condition, so it falls through to index.js, which throws "This module
      // cannot be imported from a Client Component module". Point the bare
      // specifier straight at the same empty.js Next would pick — this is an
      // alias for ONE package, not `resolve.conditions: ["react-server"]`,
      // which would repoint conditional exports for the entire dependency
      // tree (React itself included) and is a much bigger blast radius.
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    globalSetup: ["./vitest.global-setup.ts"],
    environment: "jsdom",
    include: [
      "lib/artifacts/**/*.test.ts",
      "lib/places/**/*.test.ts",
      // Barre app/ y components/ enteros, así que vive en la raíz de components
      // y hay que nombrarlo aquí: `include` es LISTA BLANCA y un .test.ts que
      // no esté listado NO CORRE NUNCA.
      "components/claves-de-traduccion.test.ts",
      "components/workspace-v2/**/*.test.ts",
      "components/workspace-v2/**/*.test.tsx",
      "components/viewer/**/*.test.ts",
      "components/viewer/**/*.test.tsx",
      // El modal de publicar con los datos (spec local 2026-10-09). LISTA BLANCA.
      "components/workspace/publish-modal-datos.test.tsx",
      // La píldora Página/App del input de la portada. LISTA BLANCA.
      "components/marketing/hero-kind-picker.test.tsx",
      "components/marketing/hero-mode-picker.test.tsx",
      "components/marketing/agent-job-chips.test.tsx",
      // La portada es sólo el input (spec local 2026-11-06-portada-solo-input). LISTA BLANCA.
      "components/marketing/home-hash-router.test.tsx",
      "components/marketing/hero-len.test.tsx",
      "components/marketing/hero-prompt-input.test.tsx",
      "components/marketing/home-shell.test.tsx",
      "components/marketing/home-glow.test.tsx",
      "components/marketing/marketing-chrome.test.tsx",
      "components/marketing/len-companion.test.tsx",
      "components/locale-switcher.test.tsx",
      "components/auth/in-app-sign-in.test.tsx",
      "components/marketing/home-question.test.tsx",
      "tools/template-visual-metadata-reviewer/**/*.test.ts",
      "tools/template-visual-metadata-reviewer/**/*.test.tsx",
      "tools/visual-engine-2a-reviewer/**/*.test.ts",
      "tools/visual-engine-2a-reviewer/**/*.test.tsx",
      "components/community/**/*.test.ts",
      "components/community/**/*.test.tsx",
      "lib/workspace-v2/**/*.test.ts",
      // El «@» del chat (spec local 2026-10-27-at-mentions). LISTA BLANCA.
      "lib/mentions/**/*.test.ts",
      // Las figuras del asistente (spec local 2026-11-10). LISTA BLANCA.
      "lib/figure/**/*.test.ts",
      "lib/sections/**/*.test.ts",
      "lib/analytics/**/*.test.ts",
      // Len sabe de tus resultados (plans/len-resultados/).
      "lib/resultados/zona.test.ts",
      "lib/resultados/contacto.test.ts",
      "lib/resultados/enlaces-de-respuesta.test.ts",
      // 🔴 CONTRA POSTGRES, sólo base local (`exigirBaseLocal`), como
      // `escribir-data.pg.test.ts`. Sin su línea no corren ni a mano: vitest
      // contesta «No test files found» — lista BLANCA.
      "lib/resultados/zona-guardada.pg.test.ts",
      "lib/resultados/visto.pg.test.ts",
      "lib/resultados/visitas.pg.test.ts",
      "lib/resultados/formularios.pg.test.ts",
      "lib/resultados/mensajes.pg.test.ts",
      // Hablar con Len por voz (docs/superpowers/specs/2026-09-30-len-voz-design.md).
      "lib/voz/**/*.test.ts",
      "components/llamada/**/*.test.ts",
      "components/llamada/**/*.test.tsx",
      "app/api/voz/**/*.test.ts",
      // La app de Len (docs/superpowers/specs/2026-10-01-len-movil-pieza-1-design.md).
      "lib/movil/**/*.test.ts",
      "lib/login/**/*.test.ts",
      "app/api/movil/**/*.test.ts",
      "movil/src/**/*.test.ts",
      // El servidor MCP (plans/mcp-de-openlen).
      "lib/mcp/**/*.test.ts",
      "app/api/mcp/**/*.test.ts",
      // The person's own assistant (spec local 2026-11-06-asistente-propio).
      "app/api/assistants/**/*.test.ts",
      "app/api/figures/**/*.test.ts",
      // El endpoint de borrador de los formularios de una app (lib/apps/form-url.ts). LISTA BLANCA.
      "app/api/f/[[]sub]/route.draft.test.ts",
      "app/api/oauth/**/*.test.ts",
      "components/mcp/**/*.test.tsx",
      "lib/agent/version-labels.test.ts",
      "lib/projects/create-from-html.test.ts",
      "lib/projects/import-project.test.ts",
      "lib/folder-upload/**/*.test.ts",
      "app/api/projects/from-folder/route.pglite.test.ts",
      "movil/src/**/*.test.tsx",
      // Len-Bench (plans/len-2/diseno.md). Las piezas puras de la vara; lo
      // que abre Chromium o habla con el servidor se prueba con
      // `bench:len:validar`, que es su prueba en rojo y en verde.
      "lib/len-bench/**/*.test.ts",
      // The measurement tools of «conversar todo el mes» (the cache probe).
      "lib/measure/**/*.test.ts",
      // La terminal de Len (plans/len-agente-2026, F1).
      "lib/agent/terminal/**/*.test.ts",
      // GIT FOR LEN (spec local 2026-10-15-git-for-len): the repository, its commands and the
      // differential tests against the real git binary. WHITELIST: without this line they never run.
      "lib/git/**/*.test.ts",
      // Ficheros al nivel de Claude Code (spec local 2026-10-28). LISTA BLANCA.
      "lib/files/**/*.test.ts",
      // Buscar y leer en internet (plans/len-agente-2026, F2).
      "lib/agent/web/**/*.test.ts",
      // The free Len: its limits, its count and who may start (lib/agent/free-len/).
      "lib/agent/free-len/**/*.test.ts",
      // LA TERMINAL REAL (spec local 2026-10-21-real-terminal-e2b): la caja de E2B, su
      // sincronización, su puente y su cobro. WHITELIST: sin esta línea no corren.
      "lib/agent/sandbox/**/*.test.ts",
      // Len por correo (infra/len-email-worker/README.md).
      "lib/len-email/**/*.test.ts",
      // Las tareas programadas de Len (spec local 2026-10-29-tareas-programadas). LISTA BLANCA.
      "lib/scheduled-tasks/**/*.test.ts",
      // Len Watch (spec local 2026-10-30-len-watch). LISTA BLANCA.
      "lib/len-watch/**/*.test.ts",
      "lib/len-watch/**/*.test.tsx",
      "app/c/**/*.test.ts",
      "lib/projects/publish-through-gates.test.ts",
      "app/api/projects/[id]/len-watch/route.test.ts",
      // «Len que avisa»: «Hazlo» / «Ahora no» on a card. LISTA BLANCA.
      "app/api/projects/[id]/event-cards/[cardId]/route.test.ts",
      "app/api/projects/[id]/event-cards/route.test.ts",
      // «Instalar» a tool (spec local 2026-11-04-herramientas-hechas-por-len). LISTA BLANCA.
      "app/api/projects/[id]/install/route.test.ts",
      // An app installed on the desktop: install / state / remove (spec local 2026-11-26-apps-en-el-escritorio). LISTA BLANCA.
      "app/api/projects/[id]/desktop/route.test.ts",
      // «Instalar» a theme: install / remove (spec local 2026-11-27-temas-del-workspace). LISTA BLANCA.
      "app/api/projects/[id]/theme-install/route.test.ts",
      // A/B testing: the routes the phone does not call are web-session only (review item 27). LISTA BLANCA.
      "app/api/projects/[id]/ab/**/*.test.ts",
      "app/api/ab/**/*.test.ts",
      // El idioma en que escribe el usuario, no el de su interfaz (10/10).
      "lib/language/**/*.test.ts",
      "lib/agent/user-language.test.ts",
      // EL MODO DISEÑO de las apps (spec local 2026-10-11).
      "lib/agent/design-request.test.ts",
      "lib/agent/usar-pagina-version.test.ts",
      "lib/agent/design-block.test.ts",
      "lib/agent/design-screenshots.browser.test.ts",
      "lib/agent/design-captures.test.ts",
      "lib/agent/capture-storage.test.ts",
      "lib/agent/step-screenshots.test.ts",
      "app/api/len-email/**/*.test.ts",
      // Lo que cambió en el turno, fichero a fichero (la lente «Cambios»).
      "lib/agent/cambios-del-turno.test.ts",
      // `include` es una LISTA BLANCA: un .test.ts fuera de ella NO corre, y
      // pasa desapercibido porque `npm test` sale verde igual.
      // El backend de las páginas: la API de Supabase sobre nuestro Postgres
      // (plans/pages-backend/design.md). Lista blanca: sin esta línea no corre.
      "lib/backend/**/*.test.ts",
      // Las Edge Functions (spec local 2026-10-11). `include` es LISTA BLANCA.
      "lib/functions/**/*.test.ts",
      // La IA de las apps (spec local 2026-10-15). `include` es LISTA BLANCA.
      "lib/app-ai/**/*.test.ts",
      // La revisión de seguridad al publicar (spec local 2026-10-15). `include` es LISTA BLANCA.
      "lib/security-review/**/*.test.ts",
      // Stripe (spec local 2026-10-21-stripe-integration).
      "lib/stripe/**/*.test.ts",
      // GitHub: the App and `gh` (spec local 2026-10-28-ficheros-al-nivel-de-claude-code, §9).
      "lib/integrations/github-app*.test.ts",
      "lib/integrations/multi-lang-deploy.test.ts",
      "app/api/integrations/github-app/**/*.test.ts",
      "lib/gh/**/*.test.ts",
      // Project email (spec local 2026-10-22-email-integration).
      "lib/project-email/**/*.test.ts",
      // Shopify without a key (spec local 2026-10-22-shopify-storefront).
      "lib/shopify/**/*.test.ts",
      // Lo que las TRES superficies mandan de verdad: nada de gusto nuestro,
      // ningún módulo ni conducta retirados, y el JavaScript del modelo sí
      // ofrecido. Importa app/api/**/system-prompt.ts (módulos planos, sin
      // nativo/DB/auth) + lib/agent/catalog.ts (ya vitest-safe, ver la NB de
      // abajo). Vive en la raíz de lib/, así que necesita su propia entrada.
      // Se llamaba design-guidance-seam.test.ts y vigilaba un fichero que ya
      // no existe; renombrado el 2026-08-28.
      "lib/prompts-superficies.test.ts",
      // EL GOLDEN de las cuatro superficies: la salida ENTERA, no la presencia
      // de unas cláusulas. Hasta el 2026-09-01 no habia ni un snapshot en todo
      // el repo, asi que ~32.000 caracteres de cada prompt podian derivar en
      // silencio. `include` es LISTA BLANCA: sin esta linea no correria.
      "lib/prompts-golden.test.ts",
      // Un correo que Resend RECHAZA tiene que oírse. Vive en la raíz de lib/,
      // así que sin esta línea la guarda existiría y no correría — que es el
      // mismo silencio que vino a vigilar.
      // Un byte de control crudo hace que grep trate el fichero ENTERO como
      // binario y no devuelva ni una linea: el codigo compila, los tests pasan
      // y solo se rompe la BUSQUEDA, en silencio. Eran 4 ficheros el 2026-09-04.
      // Vive en la raiz de lib/, asi que `include` —LISTA BLANCA— la necesita
      // nombrada: sin esta linea la guarda existiria y no correria, que es el
      // mismo silencio que vino a vigilar.
      "lib/fuente-sin-bytes-de-control.test.ts",
      // A route file exporting anything but its handlers and settings fails `next build` (its generated types),
      // never `tsc --noEmit`: the deploy of 23/11 stopped there. LISTA BLANCA.
      "lib/route-exports.test.ts",
      "lib/etiquetas-de-esfuerzo.test.ts",
      "lib/email.test.ts",
      "lib/credits.test.ts",
      // El libro de gasto (spec local 2026-10-16-credit-ledger). La .pg necesita
      // la base LOCAL con `credit-ledger:migrate`.
      "lib/credit-ledger.test.ts",
      "lib/credit-ledger.pg.test.ts",
      "lib/verification-bonus.pg.test.ts",
      // A password reset closes the sessions already open (2026-10-21). WHITELIST.
      "app/api/auth/reset/route.pg.test.ts",
      // Signing up sends the email that confirms the address (2026-10-21). WHITELIST.
      "app/api/auth/register/route.pg.test.ts",
      // Resending the email that confirms the address (2026-10-22). WHITELIST.
      "app/api/auth/verify-email/route.test.ts",
      "lib/credits-no-old-debits.test.ts",
      "lib/plan.test.ts",
      "lib/credits-client.test.ts",
      "components/app/credit-pill.test.tsx",
      // En una app, el diálogo de publicar no ofrece traducción automática (invariante 6).
      "components/workspace/publish-modal.test.tsx",
      "components/workspace/publish-modal-stripe.test.tsx",
      // El modal de publicar con la revisión de seguridad (spec local 2026-10-15). LISTA BLANCA.
      "components/workspace/publish-modal-security.test.tsx",
      // ⚰️ `lib/use-generation*.test.ts(x)`, el cliente de Crear: se fueron con
      // `/api/generate` el 2026-10-06 (plans/crear-es-len, tarea 12).
      // Counter arithmetic of sanitizeForPublish. Lives at lib/ root beside the
      // module it covers; the older lib/html-engine.test.ts is node:test and
      // stays out of this runner.
      "lib/html-engine.sanitize-counters.test.ts",
      "lib/contract/**/*.test.ts",
      "lib/document/**/*.test.ts",
      // ⚰️ `lib/evals/**` (el cohorte de briefs y el marcador de `evals:pages`,
      // que medían la tubería de Crear) se fue con Crear el 2026-10-06.
      "lib/page-engine/**/*.test.ts",
      "lib/generation/**/*.test.ts",
      "lib/html-gate/**/*.test.ts",
      "lib/ingestion/**/*.test.ts",
      // El rellenador escribia copia dentro de elementos aria-hidden.
      "lib/style-match/autofill/decorative-ops.test.ts",
      "lib/style-match/autofill/model-call.test.ts",
      // La defensa SSRF del scraping. Vivía sin pruebas Y fuera de este include:
      // un test que no corre no protege nada.
      "lib/style-match/scrape/**/*.test.ts",
      "lib/style-match/extract/**/*.test.ts",
      "lib/templates/visual-metadata.test.ts",
      "lib/templates/republicar-desde-disco.test.ts",
      "lib/templates/store-visual-metadata.test.ts",
      "lib/templates/suggest-visual-metadata.test.ts",
      "lib/templates/visual-metadata-review-workflow.test.ts",
      "lib/templates/visual-metadata-review-session.test.ts",
      "lib/templates/visual-metadata-review-session-store.test.ts",
      "lib/templates/visual-metadata-review-server.test.ts",
      "lib/templates/visual-metadata-review-launcher.test.ts",
      "lib/fs/**/*.test.ts",
      // lib/ai mixes runners — vision-critique.test.ts is node:test (in
      // test:node), so list the vitest ai tests individually.
      // `include` es LISTA BLANCA: un .test.ts que no esté aquí NO corre nunca.
      // El barredor de perfiles huerfanos de Chromium. `include` es LISTA
      // BLANCA: sin esta linea la guarda existiria y no correria.
      "lib/ai/perfiles-huerfanos.test.ts",
      "lib/ai/image-edit-core.test.ts",
      // La tarifa de COSTO, aparte de la de cobro (spec local 2026-10-16-credit-ledger).
      "lib/ai/cost-rates.test.ts",
      // Qué pregunta `modelos:comprobar` y a quién (el juez de Len-Bench, en DeepInfra, 15/11).
      "lib/ai/policy-models.test.ts",
      // El segundo proveedor (spec local 2026-10-16-second-provider).
      "lib/ai/providers.test.ts",
      // The Len-Bench Opus arm (plans/len-vs-opus), with a fake stream: no network, no key.
      "lib/ai/anthropic-stream-client.test.ts",
      "lib/ai/role-stream-client.test.ts",
      "lib/ai/fireworks-client.test.ts",
      // La carpeta (pieza 9 de Len 2.5): los ojos de Len cargan sus ficheros.
      "lib/ai/origen-de-medida-carpeta.test.ts",
      "lib/ai/fireworks-tool-client.test.ts",
      "lib/ai/fireworks-stream-client.test.ts",
      "lib/ai/request-capture.test.ts",
      // LAYERS 0 and 1 of Len 3.1 (spec local 2026-10-24-len-3-1-layers-0-1).
      "lib/agent/telemetry/**/*.test.ts",
      "lib/agent/testing/**/*.test.ts",
      "lib/agent/replay-scenes/**/*.test.ts",
      // IndexNow (lib/seo/indexnow.ts). LISTA BLANCA.
      "lib/seo/**/*.test.ts",
      "scripts/len-replay-gate.test.ts",
      "scripts/modelos-comprobar.test.ts",
      "lib/ai/provider-error-code.test.ts",
      "lib/ai/esfuerzo-no-admitido.test.ts",
      "lib/ai/origen-de-medida.browser.test.ts",
      // La carpeta (pieza 9 de Len 2.5), en un Chromium de verdad.
      "lib/ai/ojos-cargan-la-carpeta.browser.test.ts",
      // Len's eyes see WebGL (three.js, maps, games) in the screenshot. WHITELIST.
      "lib/ai/eyes-see-webgl.browser.test.ts",
      // El motor de las figuras, mirado en el Chromium de los ojos (spec local 2026-11-10). LISTA BLANCA.
      "lib/figure/engine/engine.browser.test.ts",
      // The eyes' Chromium inherits no server secret (2026-10-20). WHITELIST.
      "lib/ai/eyes-inherit-no-secrets.browser.test.ts",
      // And it runs with Chrome's sandbox (2026-10-20, measured on the box). WHITELIST.
      "lib/ai/eyes-run-sandboxed.browser.test.ts",
      // Un solo lanzador de Chromium (14/10): ninguno nuevo sin WebGL. LISTA BLANCA.
      "lib/ai/one-chromium-launcher.test.ts",
      "lib/ai/chromium-nice.test.ts",
      // La suite de la página corriendo en Chromium de verdad: es la única que
      // puede decir si el programa con las promesas guardadas se ejecuta y si
      // lo que devuelve el navegador se reparte bien. LISTA BLANCA.
      "lib/agent/suite-de-la-pagina.browser.test.ts",
      "lib/agent/paginas-del-turno.browser.test.ts",
      "lib/ai/imagenes-perezosas.browser.test.ts",
      "lib/ai/sse.test.ts",
      // Que el latido este ENCHUFADO, no solo que exista: Crear latia desde
      // antes y las otras dos superficies llevaban meses mudas sin que nada se
      // pusiera rojo. Un turno callado 90 s lo corta Caddy y el usuario lee
      // "network error". `include` es LISTA BLANCA.
      "lib/ai/superficies-que-laten.test.ts",
      // Monta las CINCO superficies de prompt y comprueba que ninguna sigue
      // prohibiendo lo que la tubería ya permite. Ver su cabecera: cazó dos
      // defectos que todas las demás suites daban por verdes.
      "lib/ai/js-clause-superficies.test.ts",
      // Contadores de los ojos del Agente + paridad de claves de error entre
      // los 10 locales. Sin registrar aquí NO correria.
      "lib/ai/agent-eyes-y-errores.test.ts",
      // Hallazgo 15: las TRES superficies tienen que leer la memoria de la
      // persona. Sin registrar aqui NO correria.
      "lib/ai/memoria-en-las-tres-superficies.test.ts",
      "lib/ai/extract-document.test.ts",
      "lib/ai/authoring-rules.test.ts",
      "lib/ai/provider-switch.test.ts",
      "lib/ai/runtime-capability.test.ts",
      "lib/projects/page-runtimes.test.ts",
      "lib/projects/miniatura-en-vuelo.test.ts",
      "lib/projects/visible-projects.test.ts",
      "lib/projects/thumbnail-state.test.ts",
      "lib/projects/thumbnail-queue.test.ts",
      "lib/projects/thumbnail-refresh.test.ts",
      "lib/projects/thumbnail-guard.test.ts",
      "lib/projects/thumbnail.test.ts",
      "lib/projects/thumbnail.browser.test.ts",
      // La carpeta (pieza 9 de Len 2.5): su huella publicable.
      "lib/projects/files-hash.test.ts",
      // F2 de las apps web: deshacer un turno entero, todo o nada (el plan, puro;
      // la sentencia, contra Postgres).
      "lib/projects/deshacer-turno-plan.test.ts",
      "lib/projects/rewind-plan.test.ts",
      "lib/projects/deshacer-turno.pg.test.ts",
      // Len's subagents: a child's changes join the launching turn's undo (PGlite). LISTA BLANCA.
      "lib/projects/add-turn-changes.pglite.test.ts",
      "lib/projects/chat-old-sources.pglite.test.ts",
      // Compartir el proyecto: quién entra a qué, y las invitaciones.
      "lib/projects/miembros.pg.test.ts",
      "lib/projects/hilos.pg.test.ts",
      "lib/projects/chat-equipo.pg.test.ts",
      "lib/agent/turnos-desde-el-servidor.test.ts",
      "lib/projects/autor-del-cambio.test.ts",
      "lib/projects/correos-del-proyecto.test.ts",
      "lib/projects/nacer-como-app.pg.test.ts",
      // A blank project born as a tool (spec local 2026-11-04-herramientas-hechas-por-len). LISTA BLANCA.
      "lib/projects/born-as-tool.pglite.test.ts",
      "lib/projects/born-as-game.pglite.test.ts",
      // A blank project born as a theme (spec local 2026-11-27-temas-del-workspace, §4.1).
      "lib/projects/born-as-theme.pglite.test.ts",
      "lib/projects/publish-refuses-a-tool.pglite.test.ts",
      "lib/projects/publish-refuses-a-theme.pglite.test.ts",
      "lib/publish/model-runtime-locales.test.ts",
      // Un idioma pedido que no sale tiene que OÍRSE: el fallo era mudo y por
      // eso la traducción vivió cinco meses sin producir una sola página.
      "lib/publish/locales-fallidos.test.ts",
      "lib/page-engine/conservar-scripts.test.ts",
      "lib/ai/needs-image-eyes.test.ts",
      "lib/package-scripts-contract.test.ts",
      "lib/ai/turn-credentials.test.ts",
      "lib/etiqueta-idioma.test.ts",
      // Sólo el fetch del adjunto (tope + plazo). El render de puppeteer del
      // mismo módulo NO se toca aquí: el import es dinámico y nunca corre.
      "lib/ai/inline-image.test.ts",
      // La suma de una corrida pagada. Un total que se queda corto NO detiene
      // la corrida — la deja seguir. `include` es LISTA BLANCA.
      "lib/ai/tarifas-eval.test.ts",
      "lib/ai/today-line.test.ts",
      "lib/ai/js-clause.test.ts",
      // Decodificador PNG y juicio de contraste: NÚCLEO PURO (sin navegador,
      // sin nativo, sin fs), extraído de dentro de `page.evaluate` para que se
      // pueda probar en milisegundos. `include` es LISTA BLANCA: sin estas dos
      // líneas los ficheros existen y NO CORREN NUNCA.
      "lib/ai/png-crudo.test.ts",
      "lib/ai/contraste.test.ts",
      "lib/ai/visual-quality-renderer.test.ts",
      "lib/ai/contraste-con-direccion.browser.test.ts",
      // El paseo por HERMANOS, que no heredó lo que el de ancestros ya sabía:
      // una foto no se juzga desde el CSS y un degradado es un velo. Sin esta
      // línea el fichero existe y NO CORRE NUNCA (`include` es lista blanca).
      // A QUIEN senala el detector de desborde. Vive en NAVEGADOR y no en
      // visual-quality-renderer.test.ts a proposito: aquella mockea page.evaluate,
      // asi que nunca ejecuta la sonda — el fallo vivio ahi dentro con la suite
      // en verde. include es LISTA BLANCA.
      "lib/ai/desborde-culpable.browser.test.ts",
      "lib/ai/contraste-hermanos.browser.test.ts",
      // Lo que está FIJO en la ventana no es el fondo del texto: la barra de
      // WhatsApp tapaba un precio en la captura y salía «acento sobre acento».
      "lib/ai/contraste-barra-fija.browser.test.ts",
      // El boton muerto: `<a href="#comprar">` sin `id="comprar"`. De navegador
      // por la misma razon que las dos de arriba, y sus contra-pruebas son la
      // mitad importante — `href="#"` a secas salio 45 veces en 12 de 16
      // paginas del corpus, y contarlo seria repetir lo del veredicto `prueba`.
      "lib/ai/enlaces-muertos.browser.test.ts",
      // Un `prompt()` en un manejador colgaba la medicion PARA SIEMPRE: pulsamos
      // todos los controles, el dialogo nativo bloquea la pagina y nadie lo
      // cerraba. Tumbo un turno en produccion el 2026-09-15. De navegador
      // obligatoriamente — visual-quality-renderer.test.ts mockea page.evaluate
      // y no abre un dialogo de verdad. `include` es LISTA BLANCA.
      "lib/ai/dialogos-nativos.browser.test.ts",
      // Lo que la página llama y el medidor no sirve (spec 2026-09-15, D6).
      // `include` es LISTA BLANCA.
      "lib/ai/llamadas-solo-publicada.browser.test.ts",
      // Y el tope que hace que el SIGUIENTE cuelgue no cueste un turno: ningun
      // render sin plazo, y al vencer se MATA el navegador en vez de soltar la
      // promesa (el pool encadena, asi que soltarla envenena a todos los que
      // vengan detras). `include` es LISTA BLANCA.
      "lib/ai/render-con-plazo.test.ts",
      // Y el mismo tope contra un Chromium DE VERDAD y con los numeros de
      // verdad: un `while (true)` en un manejador, que es el mismo sintoma que
      // el prompt() de produccion por otra puerta. Si alguien quita el plazo
      // "porque los dialogos ya se cierran", esta es la que se pone roja.
      "lib/ai/cuelgue-de-pagina.browser.test.ts",
      // Pulsar se lo comia la barra de navegacion: MEDIDO sobre las 16 paginas
      // de usuario de produccion con JS, de 136 botones reales pulsaba 5 (4%) y
      // en 11 de 16 pulsaba CERO. La prueba que ya existia usa una pagina de UN
      // boton, asi que el tope nunca se agota y lo tapaba. `include` es LISTA
      // BLANCA.
      "lib/ai/pulsar-apunta-a-los-controles.browser.test.ts",
      // La otra mitad del agujero de `imagenes-perezosas`: el CONTENIDO que el
      // modelo revela al bajar se fotografiaba a opacity 0 — 3 de 17 paginas
      // del cohorte. De navegador, y con el brazo de control dentro.
      "lib/ai/revelado-al-bajar.browser.test.ts",
      // `include` es LISTA BLANCA: sin esta linea la guarda del memo del render
      // NO CORRE NUNCA y `npm test` sale verde igual.
      "lib/ai/medir-una-vez.test.ts",
      // Los CINCO caminos por los que el CSS puede pintar un fondo y el paseo
      // por CSS no lo ve: mix-blend-mode, filter, backdrop-filter, un
      // pseudo-elemento y una cadena de opacity. MEDIDO el 2026-09-02: los
      // cinco estaban rotos, cuatro en falso negativo y tres en falso positivo.
      // `include` es LISTA BLANCA: sin esta línea no correría nunca.
      "lib/ai/contraste-caminos-css.browser.test.ts",
      // La prueba declarada, ejecutada de verdad: el modelo escribe el JS y los
      // primitivos llevan dentro la ventana, el conteo, el guardia y el censo
      // de clic muerto. Desde el 2026-09-22 es la única forma, así que aquí
      // viven también las protecciones que antes fijaban las pruebas del DSL
      // (selector, `required`, nombre, grupo, `atributo`, `estilo`, censo).
      // `include` es LISTA BLANCA: sin esta línea no correría nunca.
      "lib/agent/prueba-js.browser.test.ts",
      // H9: usar la página como un visitante, con un navegador de verdad y el
      // brazo de control dentro de cada prueba. `include` es LISTA BLANCA.
      "lib/agent/usar-pagina.browser.test.ts",
      // The recording of a visit, like Claude in Chrome's gif_creator (16/12). LISTA BLANCA.
      "lib/agent/visit-recording.test.ts",
      // The frame strip of use_page (wait + frames, 16/12). LISTA BLANCA.
      "lib/agent/frame-strip.test.ts",
      // A PDF's pages drawn by pdf.js in the eyes' Chromium (26/10).
      "lib/agent/pdf-pages.browser.test.ts",
      "lib/agent/attachment-bytes.test.ts",
      "app/api/upload/route.test.ts",
      "app/api/commons-credit/route.test.ts",
      "lib/workspace-v2/upload-attachment.test.ts",
      "lib/agent/pasos-de-uso.test.ts",
      // La rejilla de imagen de DeepSeek V4.1, copiada de su arnés (MIT). LISTA BLANCA.
      "lib/agent/deepseek-image-grid.test.ts",
      // Los ojos como Claude Code (14/10): las capturas que vuelven a Len. LISTA BLANCA.
      "lib/agent/screenshots-in-context.test.ts",
      "lib/business-profiles/**/*.test.ts",
      "lib/billing/**/*.test.ts",
      "app/api/billing/**/*.test.ts",
      // La vuelta del cobro: /projects lleva ?billing_error / ?upgraded a la lista.
      "app/[locale]/projects/page.test.ts",
      "app/[locale]/projects/projects-view.test.tsx",
      // Her place's old address redirects (spec local 2026-11-06-asistente-propio, §6.8, phase 4D).
      "app/[locale]/assistant/[name]/page.test.ts",
      "lib/auth/**/*.test.ts",
      // NB: lib/agent mixes runners — tools.test.ts exercises the native
      // html-engine binding and runs under node:test (`tsx --test`), so list
      // the vitest agent tests individually (same reason as lib/projects).
      // El documento viejo se va del historial: el bucle reenvía todo lo
      // acumulado y una copia caducada es cara Y engañosa (sus op-id murieron).
      // EL GRABADOR de turnos: la mitad que le faltaba al replay. Nucleo puro
      // (sin fs, sin db, sin nativo) — pero `include` es LISTA BLANCA.
      // LA FORMA de un turno: lo que se manda, medido y sin contenido dentro.
      // Su prueba sujeta el invariante que justifica que vaya siempre
      // encendida — que no se escape nada del usuario a la linea de log.
      // Las ops del turno, resueltas a algo que NO caduca. Nucleo puro: los dos
      // ayudantes nativos entran inyectados. `include` es LISTA BLANCA.
      // El diario del turno: qué devolvió cada herramienta, podado de bulto.
      // `include` es LISTA BLANCA — sin esta línea la prueba existiría y no
      // correría, que es el silencio que este fichero avisa arriba dos veces.
      "lib/agent/diario-del-turno.test.ts",
      // H4 parte 3: el historial desde la base, con su microcompact.
      "lib/agent/transcripcion.test.ts",
      // The cold return (spec local 2026-11-13-conversar-todo-el-mes, piece A): when a
      // turn counts as cold, and the trim the history repeats afterwards.
      "lib/agent/cold-return.test.ts",
      "lib/agent/transcripcion.cold.test.ts",
      // The idle summary (same spec, piece B): a long conversation left idle is summarized while still cached.
      "lib/agent/idle-summary.test.ts",
      "lib/agent/idle-summary-capture.test.ts",
      // What the idle summary charges: Len's at the list rate, Len mini's at what it cost (spec local 2026-12-18-len-mini).
      "lib/agent/idle-summary-job.test.ts",
      "lib/agent/equipo.test.ts",
      "lib/agent/plegar-equipo.test.ts",
      // A · las fotos de la conversación (del almacén en dev, de internet si
      // no). `include` es LISTA BLANCA: sin esta línea no correría.
      "lib/agent/fotos-de-la-conversacion.test.ts",
      // `include` es LISTA BLANCA: sin esta línea la prueba existe y NO corre.
      "lib/agent/motivo-del-fallo.test.ts",
      // N41: el motivo de un paso fallido, dicho para el dueño (código, no prosa).
      "lib/agent/owner-reason.test.ts",
      // La suite de la página: nace en verde y muere con su selector. LISTA
      // BLANCA — sin esta línea el fichero existe y no corre nadie.
      "lib/agent/pruebas-de-la-pagina.test.ts",
      // Los cinco eslabones del motivo. `include` es LISTA BLANCA.
      "lib/agent/motivo-llega-a-la-tarjeta.test.ts",
      "lib/agent/ops-descritas.test.ts",
      "lib/agent/forma-del-turno.test.ts",
      "lib/agent/grabacion.test.ts",
      // La POSTURA del Agente y su traducción a número. Núcleo puro (sin fs,
      // sin nativo, sin red) — pero `include` es LISTA BLANCA y sin esta línea
      // la prueba existiría y NO CORRERÍA NUNCA.
      "lib/agent/esfuerzo.test.ts",
      // Las CUATRO capas y quién gana. Núcleo puro — pero `include` es LISTA
      // BLANCA y sin esta línea la prueba existiría y NO CORRERÍA NUNCA.
      "lib/agent/esfuerzo-efectivo.test.ts",
      // El `race` contra un plazo, extraído (Task 5 R11) para que la lectura de
      // memoria y la de esfuerzo guardado no lo copien cada una la suya. Núcleo
      // puro (sin fs, sin db, sin nativo) — pero `include` es LISTA BLANCA y sin
      // esta línea la prueba existiría y NO CORRERÍA NUNCA.
      "lib/agent/con-plazo.test.ts",
      // La FRONTERA donde un string sin tipar de `users.agentEffort` entra al
      // sistema (hallazgo 4, revisión final 2026-09-11). Núcleo puro (DB
      // mockeada, sin red ni nativo) — pero `include` es LISTA BLANCA y sin
      // esta línea la prueba existiría y NO CORRERÍA NUNCA.
      "lib/agent/esfuerzo-guardado.test.ts",
      // R1: sin su línea aquí un .test.ts existe, compila y NO CORRE NUNCA
      // (el `include` es lista blanca fichero a fichero, no un glob).
      "app/api/agent/esfuerzo/route.test.ts",
      // ⚰️ Su gemela para el selector de modelo de Crear
      // (`app/api/crear/escritor`) se fue con Crear el 2026-10-06.
      "app/api/auth/register/route.test.ts",
      // POST y GET del lienzo servido desde su propio origen (spec 2026-09-15).
      // `include` es LISTA BLANCA.
      "app/api/lienzo/route.test.ts",
      "app/api/assistant/[sub]/route.test.ts",
      // The chat handoff accepts the person's own assistant as its caller (phase 2A).
      "app/api/chat/[sub]/_shared.test.ts",
      "app/api/lienzo/[docId]/route.test.ts",
      // El lienzo sirve el sitio entero (pieza 9 de Len 2.5).
      "app/api/lienzo/site/**/*.test.ts",
      // Las fotos subidas sin R2 que `next start` no sirve solo (crear-es-len, 06/10).
      "app/uploads/**/*.test.ts",
      "lib/lecturas-de-users-proyectan.test.ts",
      "lib/ninguna-prueba-a-oscuras.test.ts",
      "components/workspace-v2/panels/mando-esfuerzo.test.tsx",
      // ⚰️ El selector de modelo de Crear (`selector-de-modelo.test.tsx`) se fue
      // con Crear el 2026-10-06.
      "lib/agent/brain.test.ts",
      "lib/agent/brain-providers.test.ts",
      "lib/agent/brain-faults.test.ts",
      "lib/agent/provider-health.test.ts",
      "lib/agent/provider-billing.test.ts",
      // Len Dynamis (lib/agent/dynamis.ts): del cuerpo del turno a lo que lee el
      // modelo. `include` es LISTA BLANCA: sin esta línea no correría nunca.
      "lib/agent/dynamis.test.ts",
      // Len mini (lib/agent/len-mini.ts): quién lo tiene. LISTA BLANCA.
      "lib/agent/len-mini.test.ts",
      // El arnes multiturno dice cablear el bucle «como en produccion»; esto
      // lo comprueba contra app/api/agent/route.ts. `include` es LISTA
      // BLANCA: sin esta linea la guarda existiria y no correria.
      // Los ojos del arnés de evals: sin esto vuelve a mirar sin `spec` ni
      // `guardadas`. LISTA BLANCA.
      "lib/agent/catalog.test.ts",
      "lib/agent/tool-renames.test.ts",
      "lib/agent/tools-in-english.test.ts",
      // Len 2.0: el sitio como ficheros, con el contrato de Read/Edit/Write/
      // Grep/Glob de Claude Code (plans/len-2/ficheros-plan.md). Piezas puras.
      "lib/agent/ficheros/**/*.test.ts",
      // LEN.md y su memoria (plans/len-md): la nota, el índice, el mensaje duradero.
      "lib/agent/memory/**/*.test.ts",
      // Skills (spec local 2026-10-26-len-skills): the SKILL.md format, the layers, the catalog.
      "lib/agent/skills/**/*.test.ts",
      // …y lo que vuelve tras editar: `<new-diagnostics>` anclados a línea.
      "lib/agent/diagnosticos.test.ts",
      "lib/agent/diagnosticos-de-la-escritura.test.ts",
      "lib/agent/fireworks-bridge.test.ts",
      // La guarda de que la politica de modelos no cria filas muertas. `include`
      // es LISTA BLANCA: sin esta linea no corre nunca.
      "lib/generation/model-policy-sin-huerfanas.test.ts",
      "lib/agent/loop.test.ts",
      // Al arrancar, lo que el proceso anterior dejó a medio turno. LISTA BLANCA.
      "lib/agent/close-dead-turns.test.ts",
      "lib/agent/exit-flush.test.ts",
      "lib/agent/repeat-reminder.test.ts",
      "lib/agent/cache-effect-declared.test.ts",
      "lib/agent/silent-turn-reminder.test.ts",
      "lib/agent/write-preview.test.ts",
      // La compactación dentro del turno (pieza 2 de Len 2.5): todo el módulo.
      "lib/agent/compaction/**/*.test.ts",
      "lib/agent/retry-policy.test.ts",
      // Pieza 4 de Len 2.5: herramientas en paralelo, como DeepSeek. LISTA BLANCA.
      "lib/agent/tool-concurrency.test.ts",
      "lib/agent/tool-scheduler.test.ts",
      "lib/agent/concurrency-limit.test.ts",
      // Pieza 3 de Len 2.5: ask_user_question, como DeepSeek. LISTA BLANCA.
      "lib/agent/ask-user-question.test.ts",
      "lib/agent/request-secrets.test.ts",
      // Project email (spec local 2026-10-22-email-integration, 6.8): the domain's card and the form's reply.
      "lib/agent/connect-email-domain.test.ts",
      "lib/agent/connect-shopify-store.test.ts",
      "lib/agent/form-auto-reply.test.ts",
      "lib/agent/historial-saneado.test.ts",
      // Pieza 5 de Len 2.5: buscar en las charlas, como session-query de DeepSeek.
      "lib/agent/session-query.test.ts",
      "lib/agent/session-query-tools.test.ts",
      // Pieza 7 de Len 2.5: el modo plan, como DeepSeek. LISTA BLANCA.
      "lib/agent/plan-mode.test.ts",
      "lib/agent/plan-mode-tools.test.ts",
      // Pieza 8 de Len 2.5: el encargo (el goal de DeepSeek).
      "lib/agent/goal.test.ts",
      "lib/agent/goal-activation.test.ts",
      "lib/agent/goal-tools.test.ts",
      "lib/agent/schedule-tools.test.ts",
      // «Len que avisa»: the judge's two tools (spec local 2026-11-03-len-que-avisa). LISTA BLANCA.
      "lib/agent/event-task-tools.test.ts",
      "lib/agent/time-context.test.ts",
      // La lista de progreso del usuario (spec local 2026-10-15).
      "lib/agent/todo-list.test.ts",
      "lib/agent/todo-write.test.ts",
      // Los visuales de Len en el chat (spec local 2026-10-16-len-inline-visuals).
      "lib/agent/visuals/**/*.test.ts",
      "lib/visuals/**/*.test.ts",
      "app/api/visual-frame/**/*.test.ts",
      "app/api/visual-frame-url/**/*.test.ts",
      "lib/projects/chat-row.test.ts",
      // Lote 7-8: el SQL de jsonb del estado de la charla contra PGlite.
      "lib/projects/chat-estado.pglite.test.ts",
      "lib/projects/chat-agent-chats.pglite.test.ts",
      "lib/projects/deshacer-turno-chat.pglite.test.ts",
      "lib/projects/deshacer-turno-chat.wiring.test.ts",
      // The chats as sessions (spec local 2026-11-28-varios-chats-como-claude-code).
      "lib/agent-chats/**/*.test.ts",
      "lib/projects/chat-assistant-conversation.pglite.test.ts",
      // What visuals a conversation drew (spec local 2026-11-22-visuales-de-verdad).
      "lib/projects/chat-widgets.pglite.test.ts",
      "lib/projects/chat-owner-words.pglite.test.ts",
      "lib/projects/chat-rows-ended-at.pglite.test.ts",
      "lib/projects/chat-idle-summary.pglite.test.ts",
      // Deshacer lo de Len sobre lo que hay AHORA, sin llevarse lo que el dueño
      // editó a mano (H06, auditoría 2026-09-22). Núcleo puro — pero `include`
      // es LISTA BLANCA y sin esta línea la prueba existiría y no correría.
      "lib/agent/deshacer-lo-de-len.test.ts",
      // Lo que el dueño cambió a mano desde el último turno de Len (H07). Núcleo
      // puro — `include` es LISTA BLANCA.
      "lib/agent/cambios-del-dueno.test.ts",
      // La fila del turno y la decisión de si se cortó (H05). Núcleo puro —
      // `include` es LISTA BLANCA.
      "lib/agent/registro-del-turno.test.ts",
      // El prefijo de país que nadie dio (H09). Núcleo puro — LISTA BLANCA.
      "lib/agent/prefijo-inventado.test.ts",
      // Precios, cifras y reseñas que nadie dio (H13). Núcleo puro — LISTA BLANCA.
      "lib/agent/datos-inventados.test.ts",
      "lib/agent/made-up-contacts.test.ts",
      "lib/agent/facts-to-check.test.ts",
      "lib/projects/fact-sources.pglite.test.ts",
      // La librería que en el lienzo va y publicada no. Núcleo puro — LISTA BLANCA.
      "lib/agent/librerias-que-no-cargan.test.ts",
      // El enlace que cae en la portada. Núcleo puro — LISTA BLANCA.
      "lib/agent/enlaces-que-no-llegan.test.ts",
      // Lo medido que vuelve al modelo tras editar. `include` es LISTA BLANCA:
      // sin esta línea la prueba existiría y no correría nunca.
      "lib/agent/aviso-medido.test.ts",
      "lib/agent/retry.test.ts",
      "lib/agent/reloj-de-silencio.test.ts",
      "lib/agent/context.test.ts",
      "lib/agent/manual-de-la-plataforma.test.ts",
      // F3 de las apps web: lo que lee Len cuando el proyecto es una app.
      "lib/agent/modo-app.test.ts",
      "lib/agent/unified-project.test.ts",
      "lib/agent/multi-lang-build.test.ts",
      // Len's tool posture and install (spec local 2026-11-04-herramientas-hechas-por-len). LISTA BLANCA.
      "lib/agent/tool-mode.test.ts",
      "lib/agent/game-mode.test.ts",
      "lib/agent/clone-policy.test.ts",
      "lib/agent/tool-install.test.ts",
      // The workspace's themes (spec local 2026-11-27-temas-del-workspace, §4.5): set_theme and publish of a theme.
      "lib/agent/theme-tools.test.ts",
      // Whether a person started the turn (ruling R24): ask_len with the owner's typed words is attended.
      "lib/agent/unattended.test.ts",
      "lib/agent/compila-la-app.test.ts",
      // Plan 03 de las apps: tipos y lint tras cada edición, como el LSP de Claude Code.
      "lib/agent/types-and-lint.test.ts",
      // Open npm: installing on save. LISTA BLANCA.
      "lib/agent/npm-after-save.test.ts",
      "lib/ai/sitio-del-error.test.ts",
      "lib/agent/subagente.test.ts",
      // Len's subagents (spec local 2026-11-01-subagentes-de-len). LISTA BLANCA.
      "lib/agent/subagents/**/*.test.ts",
      "lib/agent/local-team/**/*.test.ts",
      // Len in a folder of the person's computer (spec local 2026-12-26-len-en-local). LISTA BLANCA.
      "lib/agent/local/**/*.test.ts",
      "app/api/agent/local/**/*.test.ts",
      // Code Mode / Programmatic Tool Calling (`run_code` in Len Odyssey) and Odyssey creation posture. LISTA BLANCA.
      "lib/agent/code-mode/**/*.test.ts",
      "lib/agent/odyssey-posture.test.ts",
      // «Len que avisa»: event tasks (spec local 2026-11-03-len-que-avisa). LISTA BLANCA.
      "lib/event-tasks/**/*.test.ts",
      // Tools made by Len (spec local 2026-11-04-herramientas-hechas-por-len). LISTA BLANCA.
      "lib/tools/**/*.test.ts",
      // The workspace's themes: a scene behind the glass, a palette, a font (spec local 2026-11-27-temas-del-workspace). LISTA BLANCA.
      "lib/themes/**/*.test.ts",
      "app/api/themes/**/*.test.ts",
      // An app installed on the desktop, as a PWA (spec local 2026-11-26-apps-en-el-escritorio). LISTA BLANCA.
      "lib/desktop-apps/**/*.test.ts",
      // The window of an app on the desktop: its page, manifest and icon routes, and its component. LISTA BLANCA.
      "app/desktop/**/*.test.ts",
      "app/desktop/**/*.test.tsx",
      "components/desktop-apps/**/*.test.tsx",
      // The person's own assistant (spec local 2026-11-06-asistente-propio).
      "lib/assistants/**/*.test.ts",
      "lib/telegram/**/*.test.ts",
      "app/api/telegram/**/*.test.ts",
      "lib/whatsapp/**/*.test.ts",
      "app/api/whatsapp/**/*.test.ts",
      // The tool that lives inside an agent (spec local 2026-11-22-artifacts-de-len). LISTA BLANCA.
      "lib/len-artifacts/**/*.test.ts",
      "app/api/len-artifacts/**/*.test.ts",
      // Agents for everyone: the person's space (spec local 2026-11-19-agentes-para-todos). LISTA BLANCA.
      "lib/space/**/*.test.ts",
      "app/api/space/**/*.test.ts",
      // Edge A/B Testing + Assistant Loop (Plan 3). LISTA BLANCA.
      "lib/ab/**/*.test.ts",
      "app/api/tools/**/*.test.ts",
      // Len's MCP connectors (spec local 2026-11-06-conectores-mcp). LISTA BLANCA.
      "lib/mcp-connectors/**/*.test.ts",
      "app/api/mcp-connectors/**/*.test.ts",
      // The logos of the sites Len looked at. LISTA BLANCA.
      "lib/site-logo/**/*.test.ts",
      "app/api/site-logo/**/*.test.ts",
      // OpenLen's own Google Calendar MCP server (spec local 2026-11-24-servidor-de-google-calendar). LISTA BLANCA;
      // its route's tests are under app/api/mcp/**, already listed above.
      "lib/google-calendar-mcp/**/*.test.ts",
      // OpenLen's Client ID Metadata Document (spec local 2026-11-17-oauth-de-conectores-mcp, §5.2). LISTA BLANCA.
      "app/oauth/**/*.test.ts",
      // The game mode (spec local 2026-11-05-modo-juego-design). LISTA BLANCA.
      "lib/games/**/*.test.ts",
      "app/api/games/**/*.test.ts",
      "app/api/tool-cards/**/*.test.ts",
      // The atomic work of an isolated child's copy (`inTransaction`). LISTA BLANCA.
      "lib/db/transaction-scope.test.ts",
      "lib/agent/facts-kept.test.ts",
      "lib/agent/contenido-perdido.test.ts",
      // Lo puro de la prueba declarada: leer lo que devuelve el navegador, la
      // nota de sus fallos y la entrada. `include` es LISTA BLANCA.
      "lib/agent/prueba-js.test.ts",
      "lib/agent/user-memory-block.test.ts",
      "lib/agent/memoria-larga.test.ts",
      "lib/agent/photo-search.test.ts",
      // La guarda de cuentas de red INVENTADAS. Nucleo puro (dos cadenas y
      // unos textos), sin binding nativo — pero `include` es LISTA BLANCA y sin
      // esta linea no correria nunca.
      "lib/agent/enlaces-inventados.test.ts",
      // Un enlace que DICE un numero y MARCA otro. Nucleo puro (una cadena a
      // una lista), pero `include` es LISTA BLANCA y sin esta linea no correria.
      "lib/agent/enlaces-desfasados.test.ts",
      // El boton que nace MUDO: `onclick=` se borra al guardar y no lo ve nadie
      // — ni la consola, ni la captura, ni el critico. `include` es LISTA BLANCA.
      // Corregirle el rumbo al Agente a media faena. Nucleo puro (un Map),
      // pero `include` es LISTA BLANCA y sin esta linea no correria nunca.
      "lib/agent/direcciones.test.ts",
      // Len 2.1: la fila del turno se guarda a medida que pasa, sin martillear.
      "lib/agent/avance-del-turno.test.ts",
      // Len 2.1: el aviso de que Len terminó sin nadie mirando.
      "lib/agent/aviso-del-turno.test.ts",
      // Internet: fetch de URL a texto. El fetcher se inyecta, así que no toca
      // la red ni el binding nativo — pero `include` es LISTA BLANCA y sin esta
      // línea no correría nunca.
      // Len sabe de tus resultados: las herramientas, con dobles (plans/len-resultados/).
      "lib/agent/resultados.test.ts",
      // ⚰️ Aquí estaba "lib/agent/business.test.ts", que NO EXISTE — el fichero
      // se fue con el perfil de negocio y la entrada se quedó. vitest ignora en
      // silencio un patrón sin match, así que no rompía nada: sólo APARENTABA
      // cobertura a quien leyera esta lista. Retirada el 2026-09-01.
      // Shape-only eval-battery test — no Gemini, no DB (the harness/runner are
      // what spend credits and are NEVER in the test suite / CI).
      // Las guardas del experimento de los dos sobres: que el brazo de CONTROL
      // no sea en secreto igual al de tratamiento. `include` es LISTA BLANCA.
      "lib/theme-derive.test.ts",
      "lib/palette-gen-look.test.ts",
      "lib/theme-presets.test.ts",
      "lib/gradients.test.ts",
      "lib/tematicas/**/*.test.ts",
      "lib/site-assistant/**/*.test.ts",
      "lib/publish/assistant-widget.test.ts",
      "lib/publish/app-with-assistant.browser.test.ts",
      // `lib/publish/**` entra fichero a fichero, no por directorio: es la
      // convención de arriba y hay pruebas ahí que necesitan el binding nativo.
      "lib/publish/form-identity.test.ts",
      // La Permissions-Policy de las páginas, igual en sus cinco copias. LISTA BLANCA.
      "lib/publish/permissions-policy.test.ts",
      // Servir una release como Caddy (14/10): lo usan el Flight Check y la miniatura. LISTA BLANCA.
      "lib/publish/serve-release.test.ts",
      "lib/publish/serve-release.browser.test.ts",
      // The logo a publish bakes in: in an app the shell's own icon wins over the saved one (27/11). LISTA BLANCA.
      "lib/branding/resolve-project-logo.test.ts",
      // Her visuals in the published bubble, in real Chromium (phase 2B: jsdom gives no window to a shadow root's iframe).
      "lib/publish/assistant-widget.browser.test.ts",
      "lib/publish/assistant-figure.browser.test.ts",
      // La carpeta (pieza 9 de Len 2.5): el service worker que se da de baja.
      "lib/publish/service-worker.test.ts",
      // La guarda de las veinte frases que ve el visitante al enviar un
      // formulario: viven duplicadas dentro del guion de Rust y sin esta línea
      // la copia se pudriría en silencio (medido en producción el 19/09).
      "lib/publish/forms-i18n.test.ts",
      "lib/publish/llms-txt.test.ts",
      "lib/publish/video-embed.test.ts",
      // El `include` es LISTA BLANCA: sin esta línea el fichero existe, pasa
      // `tsc` y NO CORRE NUNCA — una prueba que no corre no protege nada.
      "lib/publish/map-embed.test.ts",
      // DB-integration test (real Postgres via .env.local, same pattern as
      // lib/chat/identity-bridge.test.ts) — preview-bake.test.ts itself stays
      // on node:test (no DB env there), so this lives as its own file.
      "lib/publish/whatsapp-button.test.ts",
      "lib/publish/module-markup-tailwind.test.ts",
      "lib/publish/embed-sandbox.test.ts",
      // La guarda SSRF tampoco deja salir las ventanas que abre la página.
      "lib/security/render-ssrf-guard.browser.test.ts",
      // Y el proxy de salida, por debajo de todas las pestañas: WebSocket,
      // rebinding y ventanas con clic real. `include` es LISTA BLANCA.
      "lib/security/egress-proxy.test.ts",
      "lib/security/egress-proxy.browser.test.ts",
      // And what Chromium inherits from the server: an allowlist, no secrets. WHITELIST.
      "lib/security/chromium-env.test.ts",
      // Next's image optimizer stays closed (GHSA-2xp9-vwfh-vxw4, 2026-10-21). WHITELIST.
      "lib/security/next-image-optimizer.test.ts",
      // Baking Tailwind never opens a source map a stylesheet names (2026-10-21). WHITELIST.
      "lib/publish/tailwind-css.test.ts",
      "lib/publish/model-runtime-e2e.test.ts",
      "lib/publish/request-origin.test.ts",
      "lib/publish/cloudflare-email.test.ts",
      "lib/custom-domains-validate.test.ts",
      // Vive en la raiz de lib/subdomain/, que no estaba en el include: la
      // lista de reservados no la vigilaba NADIE hasta el 2026-09-01.
      "lib/subdomain/reserved.test.ts",
      "lib/subdomain/limits.test.ts",
      // El lienzo servido desde su propio origen (spec 2026-09-15). Núcleo puro
      // salvo `documento.ts` (binding nativo, que vitest SÍ carga). `include`
      // es LISTA BLANCA: sin esta línea estas pruebas no corren nunca.
      "lib/lienzo/**/*.test.ts",
      // Las apps web (spec local 2026-10-07-apps): el catálogo, el compilador
      // y el documento de la app. Puro salvo lo que lee `public/app-vendor/`.
      "lib/apps/**/*.test.ts",
      // `fixRedirectHost` del middleware: producción en la caja vs. producción en local.
      "lib/middleware-redirect-host.test.ts",
      "lib/publish/base-host.test.ts",
      "lib/publish/bake-surfaces.test.ts",
      "lib/publish/frame-origins.test.ts",
      "lib/publish/kill-switches.test.ts",
      "lib/publish/tw-config.test.ts",
      // Plan 02 de las apps: publicar sin empaquetador no publica.
      "lib/publish/publicar-app-sin-empaquetador.test.ts",
      "lib/publish/design-stash-strip.test.ts",
      "lib/publish/chat-widget.test.ts",
      "lib/chat/**/*.test.ts",
      "lib/community/**/*.test.ts",
      // El perfil de cada persona (docs/superpowers/specs/2026-10-10-profile-design.md).
      "lib/profile/**/*.test.ts",
      "components/profile/**/*.test.tsx",
      "app/api/me/**/*.test.ts",
      "lib/marketing/**/*.test.ts",
      // Inbox badge (Results loop P2) — prevents silent skip on new test files
      "lib/inbox/**/*.test.ts",
      "components/inbox/**/*.test.ts",
      "components/inbox/**/*.test.tsx",
      "infra/status-worker/**/*.test.ts",
      // Route guard for the one-time Explore seed trigger. Mocks the seed core,
      // so it never loads the native html-engine binding.
      "app/api/admin/explore-seed/route.test.ts",
      "app/api/admin/templates/[id]/route.test.ts",
      "app/api/internal/republish-templates/route.test.ts",
      "app/api/internal/republish/route.test.ts",
      // Fail-closed pin for one of the three edit surfaces on the html gate.
      // Unlike the routes above it does NOT mock @/lib/html-engine — the real
      // sanitize/normalize load fine here, and mocking them would mock away
      // the pipeline order the test exists to hold still.
      // La ruta que le da SUPERFICIE al brief del proyecto. Mockea
      // @/lib/projects entero porque su cadena arrastra el binding nativo.
      // `include` es LISTA BLANCA: sin esta linea no correria.
      "app/api/projects/[id]/brief/route.test.ts",
      "app/api/projects/[id]/skills/route.test.ts",
      "app/api/projects/[id]/miembros/route.test.ts",
      "app/api/projects/[id]/scheduled-tasks/route.test.ts",
      "app/api/projects/[id]/scheduled-tasks/[taskId]/pause/route.test.ts",
      "app/api/scheduled-tasks/remove/route.test.ts",
      "app/api/projects/[id]/mention-index/route.test.ts",
      "app/api/projects/[id]/deliveries/[turn]/[file]/route.test.ts",
      "app/api/projects/[id]/deliveries/[turn]/[file]/view/route.test.ts",
      "lib/projects/chat-files.test.ts",
      "components/workspace-v2/chat/skill-menu.test.tsx",
      "components/workspace-v2/chat/skill-menu-locale.test.tsx",
      // El esquema del guardado del chat: qué campos de la tarjeta sobreviven.
      "app/api/projects/[id]/chat/route.test.ts",
      "app/api/projects/[id]/apply-template/route.test.ts",
      // Lo que el workspace sabe del servidor al abrir un proyecto (la campana de Len 3.0). LISTA BLANCA.
      "app/api/projects/[id]/route.test.ts",
      // El libro de gasto: la edición de imagen desde el editor (spec local 2026-10-16-credit-ledger).
      "app/api/projects/[id]/ai-edit-image/route.test.ts",
      // La terminal del usuario (la #17 de plans/len-agente-2026/notas/fase-5-taller.md).
      "app/api/projects/[id]/terminal/route.test.ts",
      // The chats (spec local 2026-11-28-varios-chats-como-claude-code).
      "app/api/chats/**/*.test.ts",
      // Editar a mano en la lente «Código» (la #18).
      "app/api/projects/[id]/ficheros/route.test.ts",
      // Ficheros al nivel de Claude Code (spec local 2026-10-28): subir y leer bytes. LISTA BLANCA.
      "app/api/projects/[id]/ficheros/upload/route.test.ts",
      "app/api/projects/[id]/ficheros/raw/route.test.ts",
      "app/api/projects/[id]/assets/route.test.ts",
      // Las variables de entorno de las apps (spec local 2026-10-10). LISTA BLANCA.
      "app/api/projects/[id]/env/route.test.ts",
      // Los secretos de las Edge Functions (spec local 2026-10-11, Parte 4). LISTA BLANCA.
      "app/api/projects/[id]/function-secrets/route.test.ts",
      "app/api/projects/[id]/stripe/route.test.ts",
      // Project email (spec local 2026-10-22-email-integration).
      "app/api/projects/[id]/email/route.test.ts",
      // Shopify without a key (spec local 2026-10-22-shopify-storefront): the Shopify tab.
      "app/api/projects/[id]/shopify/route.test.ts",
      "app/api/email/domain-connect/return/route.test.ts",
      "app/api/email/webhooks/resend/route.test.ts",
      "app/u/[token]/route.test.ts",
      // Las Edge Functions de un proyecto, para la vista Base de datos (fase 3). LISTA BLANCA.
      "app/api/projects/[id]/functions/route.test.ts",
      // Abrir un hilo en una línea (lib/projects/hilos.ts): una línea larga no se rechaza.
      "app/api/projects/[id]/hilos/route.test.ts",
      // Who asks, for the team's chat: the web's session or the app's key.
      "app/api/projects/[id]/hilos/_comun.test.ts",
      // El chat del equipo: escribir a una persona del proyecto.
      "app/api/projects/[id]/chat/mensajes/route.test.ts",
      // Una app web que no compila: 422 con fichero y línea (spec local 2026-10-07-apps).
      "app/api/projects/[id]/publish/route.test.ts",
      // La revisión de seguridad al publicar (spec local 2026-10-15). LISTA BLANCA.
      "app/api/projects/[id]/security-review/route.test.ts",
      // F2 de las apps web: deshacer un turno entero.
      "app/api/projects/[id]/turnos/[turnId]/deshacer/route.test.ts",
      // Deshacer un fichero de la carpeta (pieza 9 de Len 2.5).
      "app/api/projects/*/ficheros/versions/**/*.test.ts",
      // Exportar lleva la carpeta (pieza 9 de Len 2.5).
      "app/api/export/zip/route.test.ts",
      // «Abrir en pestaña» se va al lienzo en .app; lo que queda aquí, opaco.
      "app/api/projects/[id]/raw/route.test.ts",
      // Un dominio propio sólo se sirve en su propio host, nunca en openlen.com.
      // (por carpeta: los corchetes de `[[...path]]` el glob los lee como clase)
      "app/served/**/*.test.ts",
      // Same, for the Chat surface. Mocks only the model, DB, auth and
      // credits — the sanitize/normalize/behaviour passes are the real ones.
      "app/api/templates/ai-design/route.test.ts",
      "app/api/agent/route.test.ts",
      // Pieza 3 de Len 2.5: la respuesta del dueño a ask_user_question.
      "app/api/agent/responder/route.test.ts",
      "app/api/agent/dirigir/route.test.ts",
      // Contestar deja la conversación leída: el «Enviar» del borrador de Len.
      "app/api/inbox/[conversationId]/reply/route.test.ts",
      // Len 2.1: volver a mirar un turno que sigue trabajando sin cliente.
      "app/api/agent/turno/[fila]/route.test.ts",
      // Pieza 8: quitar el encargo.
      "app/api/agent/encargo/route.test.ts",
      // Len's subagents: a turn's children, and stopping one.
      "app/api/agent/subagents/route.test.ts",
      "app/api/agent/device-runs/**/*.test.ts",
      "app/api/agent/subagents/[id]/stop/route.test.ts",
      // «Empezar de cero» stops the children of the conversation that goes. LISTA BLANCA.
      "app/api/projects/[id]/chat/conversations/route.test.ts",
      "app/api/usage/route.test.ts",
      // Task 5 — the fill surface that had no gate at all. Mocks fillTemplate
      // so the test drives the route's gate, not the filler's own sanitizer.
      "app/api/templates/autofill/route.test.ts",
      // Task 4 — the two fail-open ingestion surfaces.
      "app/api/projects/from-html/route.test.ts",
      "app/api/projects/from-template/route.test.ts",
      // ⚰️ Task 4 step 3 — the AI creation surface (`app/api/generate/`),
      // retired with Crear on 2026-10-06: creating is the first message to Len.
      // Los eventos de uso (lib/uso/ y su ruta). LISTA BLANCA: sin estas dos
      // líneas sus pruebas no correrían y la puerta saldría verde igual.
      "lib/uso/**/*.test.ts",
      "app/api/uso/route.test.ts",
      // Uno a uno, NO un glob: `lib/ai-stream/` tenía además pruebas escritas
      // con `node:test` (generate, model-runtime-capture — se fueron con Crear
      // el 2026-10-06) que corrían en el otro runner (`npm run test:node`), y
      // barrerlas aquí las hacía fallar con "No test suite found" aunque
      // estuvieran sanas. Y ojo — `include` es una LISTA
      // BLANCA: un fichero nuevo NO CORRE hasta aparecer aquí.
      "lib/ai-stream/model-runtime.test.ts",
      "lib/ai-stream/inject-model-runtime.test.ts",
      "lib/ai-stream/model-prueba.test.ts",
      "lib/ai-stream/document-ops.test.ts",
      // NB: lib/projects/site-pages.test.ts is a node:test file (run via
      // `tsx --test`), so include the vitest project tests explicitly.
      "lib/projects/model-runtime.test.ts",
      "lib/projects/runtime-staleness.test.ts",
      "lib/projects/module-intent.test.ts",
      "lib/projects/page-edge-paths.test.ts",
      "lib/projects/preview.test.ts",
      "lib/projects/settings-patch.test.ts",
      "lib/projects/create-page.test.ts",
      // Las copias de ANTES no entran en el registro que ve el Agente.
      "lib/projects/cambios-para-el-agente.test.ts",
      // ⚰️ `paginas-declaradas` y `construir-paginas-declaradas` (las subpáginas
      // que Crear construía de los enlaces de su portada) se fueron con Crear el
      // 2026-10-06: con Len, una página es un fichero más.
      "lib/projects/inline-own-assets.test.ts",
      "lib/projects/assets-config.test.ts",
      "lib/projects/drift-pill.test.ts",
      "lib/projects/dismiss-degradations.test.ts",
      // Borrar un proyecto se lleva la base de su página (04/10).
      "lib/projects/delete-project.test.ts",
      // I4 — el primitivo de escritura con compare-and-swap y su guardia.
      "lib/projects/escribir-data.test.ts",
      // 🔴 CONTRA POSTGRES DE VERDAD. La de arriba dobla la base y por eso no
      // pudo cazar el truncado a milisegundos que tumbó las ediciones en
      // producción el 2026-09-15. Sin esta línea no correría — lista BLANCA.
      "lib/projects/escribir-data.pg.test.ts",
      // Len 2.1: la fila del turno en curso, contra Postgres (sólo base local).
      "lib/projects/chat-en-curso.pg.test.ts",
      // El chat nuevo: las charlas archivables y el 👍/👎 (plans/new-chat/).
      "lib/projects/chat-conversations.pg.test.ts",
      // Crear es Len: el proyecto en blanco y su título (plans/crear-es-len).
      "lib/projects/blank-project.pg.test.ts",
      "lib/projects/blank.test.ts",
      "lib/projects/chat-photos.test.ts",
      "lib/workspace-v2/upload-photos.test.ts",
      "lib/projects/escritores-de-data.test.ts",
      "lib/notifications/**/*.test.ts",
      // Side questions (/btw + selection «Pregunta aparte») and quotes. LISTA BLANCA.
      "lib/agent/side-question.test.ts",
      "app/api/agent/side-question/route.test.ts",
    ],
    exclude: [
      "node_modules/**",
      "tests/e2e/**",
      ".next/**",
      // node:test file (run via `tsx --test`, part of test:node) — would
      // otherwise get swept up by the lib/tematicas/**/*.test.ts wildcard
      // above and fail with "No test suite found" under vitest.
      "lib/tematicas/apply-server.test.ts",
      // ⚰️ Aqui, en esta MISMA linea, vivia tambien
      // `lib/generation/fable-parity-review-session.test.ts`, y el comentario de
      // arriba no le valia: ese fichero importa de `"vitest"` —no de
      // `node:test`— y NO esta en la lista de `test:node`. O sea que no lo corria
      // NADIE. Se le pregunto al runner en vez de a la config
      // (`npx vitest list --filesOnly`): 398 ficheros en disco, 346 los corre
      // vitest, 37 `test:node`, y ese era el unico oscuro de verdad fuera de
      // `scratch/`. Retirado del exclude el 2026-09-12.
    ],
  },
});
