// Bundles the DB migration entrypoints into self-contained ESM so they can run
// with plain `node` ON THE BOX, against the production database.
//
// Why this exists: deploy.ps1 used to run `npm run <x>:migrate` LOCALLY, and
// those npm scripts read `.env.local` — which has pointed at the dev database
// since dev/prod were split (2026-07-20). Every migration step in the deploy
// had been a no-op against production ever since; it only stayed invisible
// because the columns already existed there. The first genuinely new column
// (publishedHomeHash, 2026-07-30) took prod down: the shipped code selected a
// column the migration had "successfully" added to the wrong database.
//
// Running them on the box also fixes privileges: the app role (openlen_app)
// does NOT own the tables and cannot ALTER them. `DATABASE_URL_DIRECT` in
// /etc/openlen/openlen.env points at openlen_migrate, which does — that pair
// already existed; the deploy simply never used it.
//
// Same bundling trick as build-cron.mjs, for the same reason: the standalone
// box prunes node_modules and never ships scripts/ or lib/ source, so `tsx`
// isn't available there.
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  tsconfig: "tsconfig.json",
  // Some bundled CJS deps call require() at runtime; ESM output has no require,
  // so shim it from import.meta.url.
  banner: {
    js: "import { createRequire as ___cr } from 'module'; const require = ___cr(import.meta.url);",
  },
  logLevel: "warning",
};

// Order matters: they run in this sequence on the box. All are idempotent
// (ADD COLUMN / CREATE TABLE ... IF NOT EXISTS), so a re-deploy is a no-op.
// ⚰️ RETIRADAS el 2026-08-29, con los rasgos a los que servian:
//   models-migrate         el modulo 3D, retirado el 2026-08-26 con motion y musica
//   model-runtime-migrate  la capsula de `OPENLEN_MODEL_JS`, retirada el mismo dia
//
// Sus scripts ya no existen ni en `scripts/` ni en package.json, y este fichero
// seguia nombrandolos: el despliegue del 2026-08-29 se paro aqui, en local,
// antes de subir nada. La guarda de abajo hizo su trabajo — se conserva.
//
// NO se tocan las tablas que crearon en produccion. Retirar la migracion deja
// de re-ejecutar un no-op idempotente; borrar sus tablas es otra decision, con
// otro riesgo, y nadie la ha pedido.
const targets = [
  "billing-migrate",
  "community-migrate",
  "chat-migrate",
  "inbox-migrate",
  "publish-hash-migrate",
  "versions-baseline-migrate",
  "template-visual-metadata-migrate",
  "visual-engine-pilot-migrate",
  "user-memory-migrate",
  // 🔴 SE ARMA EN EL SEGUNDO DESPLIEGUE, NO EN EL PRIMERO. Tira la tabla
  // `businessProfiles` y la columna `projects.profileId`.
  //
  // Las migraciones corren en el paso 6 y el código cambia en el 7, con la
  // reconstrucción de los crates (~5 min) EN MEDIO. Soltar la columna mientras
  // producción todavía sirve el código que la SELECCIONA son cinco minutos de
  // 500 en cada listado de proyectos. Por eso fueron dos despliegues.
  //
  // Se arma el 2026-08-31 tras COMPROBARLO en la caja, no por calendario:
  //   grep -rl profileId /opt/openlen-app/.next/       → 0 ficheros
  //   grep -rl businessProfiles /opt/openlen-app/.next/ → 0 ficheros
  // El código vivo ya no la nombra. Y las 16 filas están respaldadas fuera del
  // repo, verificadas fila por fila contra la base.
  "perfil-drop-migrate",
  // `projectChatMessages.toolResults` — el diario del turno. Aditiva e
  // idempotente, así que va al final sin orden que respetar.
  //
  // 🔴 Y ES OBLIGATORIA, no opcional: `getChatMessages` hace `select()` de la
  // tabla entera, así que el código nuevo SELECCIONA la columna. Sin esta línea
  // el deploy repetiría exactamente el fallo de `publishedHomeHash` que cuenta
  // la cabecera de este fichero — la migración "corriendo con éxito" contra la
  // base equivocada y prod tirada.
  "diario-turno-migrate",
  // `users.agentEffort` — la postura de esfuerzo del Agente que elige el
  // usuario. Aditiva e idempotente, así que su posición no impone orden.
  "agent-effort-migrate",
  // `usageEvents` — los eventos de uso de la pantalla de Crear (lib/uso/).
  // Tabla NUEVA, aditiva e idempotente. Tiene que llegar antes que el código:
  // sin ella cada evento falla EN SILENCIO —`guardarEventos` no rompe nada, a
  // propósito— y el embudo saldría vacío sin que nadie lo notara.
  "usage-events-migrate",
  // `users.crearWriter` — el escritor que el usuario fija en el selector de
  // Crear. Aditiva e idempotente, así que su posición no impone orden.
  //
  // 🔴 OBLIGATORIA: el código nuevo la declara en `schema.ts`, y Drizzle
  // SELECCIONA las columnas declaradas. Sin esta línea, entrar a la app en
  // producción falla con un `column ... does not exist` sobre esa columna —
  // exactamente el fallo de `agentEffort` que cuenta `auth.ts:46`.
  //
  // (Sin comillas alrededor del nombre de la columna a propósito:
  // `scripts/qa/infra-huerfanos.mjs` lee CUALQUIER cadena entrecomillada de
  // este bloque como si fuera una migración listada, comentarios incluidos.)
  "crear-writer-migrate",
  // `projectChatMessages.transcript` — la transcripción del turno (H4 de Len
  // 2.x): de ella sale el historial del turno siguiente. Aditiva e idempotente.
  //
  // 🔴 OBLIGATORIA por lo mismo que el diario: `getChatMessages` hace
  // `select()` de la tabla entera, y Drizzle selecciona la columna declarada.
  "transcripcion-migrate",
  // `formSubmissions.seenAt` — el visto por formulario (plans/len-resultados/).
  // Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código: `ver_formularios`
  // y el globito la leen, y sin ella cada consulta falla.
  "formularios-visto-migrate",
  // El chat nuevo (plans/new-chat/): `projectChatMessages.conversation`,
  // centicredits y durationMs, y la tabla chatTurnFeedback. Aditiva e
  // idempotente. 🔴 OBLIGATORIA antes que el código: `getChatMessages` y el
  // historial filtran por la charla, y Drizzle selecciona las columnas nuevas.
  "chat-conversations-migrate",
  // Las dos tablas de la app del teléfono (`movilCodigos`, `movilLlaves`, de
  // la rama len-movil). Tablas NUEVAS con IF NOT EXISTS: si ya están en
  // producción no hace nada. La web no las toca (sólo `lib/movil/quien.ts`,
  // cuando un teléfono manda su llave), así que no impone orden.
  //
  // 🔴 Cambiarles una COLUMNA después pide su propio ALTER: el IF NOT EXISTS
  // no toca una tabla que ya existe, y el cambio no llegaría nunca a prod.
  "movil-migrate",
  "movil-avisos-migrate",
  // El backend de las páginas (plans/pages-backend/design.md): la tabla
  // projectBackends. Tabla NUEVA con IF NOT EXISTS. 🔴 OBLIGATORIA antes que el
  // código: las rutas /rest/v1 y /auth/v1 la leen en cada petición.
  "pages-backend-migrate",
  // Los recordatorios de renovación (lib/billing/renewal-reminder.ts): la
  // tabla renewalReminders. Tabla NUEVA con IF NOT EXISTS; sólo la lee la tarea
  // diaria, así que no impone orden.
  "renewal-reminders-migrate",
  // La carpeta del proyecto (pieza 9 de Len 2.5): `projects.filesHash`,
  // `projects.publishedFilesHash` y la tabla projectFileVersions. Aditiva e
  // idempotente. 🔴 OBLIGATORIA antes que el código: `getProject` SELECCIONA
  // las dos columnas para «cambios sin publicar».
  "folder-migrate",
  // F2 de las apps web: lo que cambió cada turno, para deshacerlo entero.
  "turn-changes-migrate",
  // Compartir el proyecto: projectMembers, invitaciones, el gasto de los
  // miembros y `autorId` en el chat y las versiones. Aditiva e idempotente.
  "miembros-migrate",
  // Los hilos del código (codeThreads, sus mensajes y menciones) y
  // `projectChatMessages.origen`.
  "hilos-migrate",
  // El chat del equipo: `projectChatMessages.tipo` / `.menciones` y
  // projectChatMentions. 🔴 OBLIGATORIA antes que el código: el panel del chat
  // SELECCIONA todas las columnas de la fila.
  "chat-equipo-migrate",
  // LEN.md y su memoria: la tabla `lenMemoryNotes` y la limpieza de los
  // marcadores viejos de `users.agentMemory` / `projects.userBrief`. Aditiva e
  // idempotente (los UPDATE sólo tocan lo que aún lleva el marcador).
  "len-memory-migrate",
  // Las skills de Len: la tabla `lenSkills` (spec local 2026-10-26-len-skills). Aditiva e idempotente.
  "len-skills-migrate",
  // Len por correo: los correos a Len, guardados antes de su turno (lenEmailRequests).
  "len-email-migrate",
  // Las tareas programadas de Len: scheduledTasks y scheduledTaskRuns (spec local
  // 2026-10-29-tareas-programadas). Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código.
  "scheduled-tasks-migrate",
  // Len Watch: lenWatchSettings y lenWatchIncidents (spec local 2026-10-30-len-watch). Aditiva e
  // idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, ningún reporte abre un incidente.
  "len-watch-migrate",
  // The index of what Len delivered: deliveredFiles (spec local 2026-10-31-len-movil, §5.3). Aditiva e
  // idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, la pestaña Entregado del teléfono da 500.
  "delivered-files-migrate",
  // Len's subagents: subagentRuns and agentRequestSteps.subagentId (spec local 2026-11-01-subagentes-de-len).
  // Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, cada `subagent` falla al guardar su fila.
  "subagents-migrate",
  // Tools made by Len: toolReleases and toolInstallations (spec local 2026-11-04-herramientas-hechas-por-len).
  // Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, «Instalar» falla al guardar.
  "tools-migrate",
  // Apps on the desktop: the desktopApps table (spec local 2026-11-26-apps-en-el-escritorio, §4.2). Aditiva e
  // idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, «Instalar en el escritorio» falla al guardar.
  "desktop-apps-migrate",
  // Workspace themes: themeReleases, themeInstallations and workspaceThemeChoices (spec local 2026-11-27-temas-del-workspace).
  // Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código: sin ella, instalar un tema falla al guardar y el workspace no
  // encuentra la elección de la persona.
  "themes-migrate",
  // THE FREE LEN (spec local 2026-12-30-len-mini-propuesta): freeLenUsage and freeLenDays. New, with IF NOT EXISTS.
  // Before turning it on: without them no free turn starts.
  "free-len-migrate",
  // Los datos en borrador y producción: la tabla projectBackendEnvironments y,
  // para cada base de antes, su entorno de siempre. Aditiva e idempotente; va
  // después de `pages-backend-migrate` porque lee projectBackends. 🔴
  // OBLIGATORIA antes que el código: lib/backend/registry.ts y environments.ts
  // la leen para dar con la base de cada página.
  "backend-environments-migrate",
  // El perfil de cada persona: `users.links` y `users.pinnedProjectIds`.
  // Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código: el
  // DrizzleAdapter de Auth.js lee todas las columnas de `users`.
  "profile-migrate",
  // Las variables de entorno de las apps: projectEnvVars y projects.envHash /
  // publishedEnvHash. Aditiva e idempotente. 🔴 OBLIGATORIA antes que el código:
  // getProject selecciona todas las columnas de projects.
  "env-vars-migrate",
  // El servidor MCP (plans/mcp-de-openlen): la tabla mcpTokens. Aditiva e
  // idempotente; ninguna consulta existente la lee.
  "mcp-migrate",
  // Len's MCP connectors (spec local 2026-11-06-conectores-mcp): personMcpConfigs, personCredentials and
  // personMcpServerState. Additive and idempotent. 🔴 MANDATORY before the code: without them ~/.len/mcp.json can't be saved.
  "mcp-connectors-migrate",
  // The person's own assistant (spec local 2026-11-06-asistente-propio): assistants and assistantProjects. New tables
  // with IF NOT EXISTS. 🔴 MANDATORY before the code: creating an assistant and its place read them.
  "assistants-migrate",
  // Telegram for those assistants: assistantTelegram and assistantTelegramMessages. New tables with IF NOT EXISTS, after
  // `assistants-migrate`. 🔴 MANDATORY before the code: connecting a bot writes them.
  "telegram-migrate",
  // WhatsApp for their customers: assistantWhatsapp, its chats and messages. New tables with IF NOT EXISTS, after
  // `assistants-migrate`. 🔴 MANDATORY before the code: Conversaciones reads them.
  "whatsapp-migrate",
  // Las Edge Functions: functionDeployments, functionUsage, functionPools,
  // functionInvocations y projectBackendEnvironments.publicRef (relleno para los
  // borradores de antes). Aditiva e idempotente; va después de
  // `backend-environments-migrate`. 🔴 OBLIGATORIA antes que el código:
  // lib/backend/environments.ts selecciona todas las columnas.
  "functions-migrate",
  // GIT FOR LEN (spec local 2026-10-15): projectGitObjects and projectGitRepos. New tables with IF
  // NOT EXISTS. 🔴 MANDATORY before the code: the terminal's git and the turn's status block use them.
  "git-migrate",
  // La IA de las apps: la columna appAiCap de users y las tablas appAiSpend y
  // appAiAlerts. Aditiva e idempotente. OBLIGATORIA antes que el código: Drizzle
  // selecciona las columnas declaradas de users.
  "app-ai-migrate",
  // LA REVISIÓN DE SEGURIDAD AL PUBLICAR (spec local 2026-10-15): las tablas
  // securityReviews y securityAcceptances. Nuevas, con IF NOT EXISTS. 🔴
  // OBLIGATORIA antes que el código: la ruta de publicar las lee.
  "security-review-migrate",
  // EL LIBRO DE GASTO (spec local 2026-10-16-credit-ledger): la tabla
  // creditLedger. Nueva, con IF NOT EXISTS. Antes que el código: si faltara, el
  // cobro seguiría (vuelta atrás con [ledger] en el diario), pero sin libro.
  "credit-ledger-migrate",
  // LEN 3.0 DELIVERABLES (lib/artifacts): the artifact* tables, their indexes and
  // the trigger that keeps a sealed revision immutable. New, with IF NOT EXISTS,
  // in one transaction. After credit-ledger-migrate: a paid deliverable writes
  // creditLedger. Inert while OPENLEN_ARTIFACTS is off (nothing reads them);
  // 🔴 MANDATORY before turning it on: every artifact route queries them.
  "artifacts-migrate",
  // users.passwordChangedAt: a password reset closes the sessions already open (lib/auth/session-cutoff.ts).
  "password-changed-migrate",
  // THE REAL TERMINAL (spec local 2026-10-21-real-terminal-e2b): the projectSandboxes table.
  // New, with IF NOT EXISTS. Inert while the box is off (OPENLEN_SANDBOX=0 or no E2B_API_KEY);
  // 🔴 MANDATORY before turning it on: every turn that opens a box reads and writes it.
  "sandbox-migrate",
  // STRIPE (spec local 2026-10-21-stripe-integration): the tables stripeAccounts and
  // stripeObjects. New, with IF NOT EXISTS. 🔴 Before the code: saving a project's
  // secrets and publishing read them.
  "stripe-migrate",
  // PROJECT EMAIL (spec local 2026-10-22-email-integration): emailDomains, emailMessages,
  // emailSuppressions, emailUsage and emailBlocks. New, with IF NOT EXISTS. 🔴 Before the
  // code: sending, the Correos tab and the sign-in emails read them.
  "email-migrate",
  // SHOPIFY WITHOUT A KEY (spec local 2026-10-22-shopify-storefront): shopifyStores. New,
  // with IF NOT EXISTS. 🔴 Before the code: connect_shopify_store, Len's PROJECT STATE,
  // the terminal's curl and the Shopify tab read it.
  "shopify-migrate",
  // LAYER 0 OF LEN 3.1 (spec local 2026-10-24-len-3-1-layers-0-1): agentRequestSteps. New,
  // with IF NOT EXISTS. 🔴 Before the code: the agent route writes it on every model call
  // (best effort — without the table the turn goes on and the store logs the failure).
  "agent-steps-migrate",
  // EDGE A/B TESTING (Plan 3): abExperiments, abExperimentDaily, and pageEvents.ab.
  // New, with IF NOT EXISTS. 🔴 Before the code: Drizzle selects pageEvents.ab on queries.
  "ab-testing-migrate",
  // SEVERAL CHATS PER LEN AND PER AGENT (spec local 2026-11-28-varios-chats-como-claude-code): agentChats, the chat
  // each scheduled/event task and agent message was born in, and the backfill of every existing chat. Last: it reads
  // scheduledTasks, eventTasks and agentLenMessages. 🔴 MANDATORY before the code: every turn resolves its chat there.
  "agent-chats-migrate",
  // THE CREDITS FOR A CONFIRMED EMAIL (lib/credits.ts, 18/12/2026): users.verificationBonusAt. New, with IF NOT
  // EXISTS. 🔴 MANDATORY before the code: every balance read selects it.
  "verification-bonus-migrate",
];

// LO SIMÉTRICO, y es el agujero que faltaba: un script de migración que EXISTE
// y que nadie listó aquí. La guarda de abajo caza lo listado-y-borrado; esto
// caza lo escrito-y-olvidado, que es peor porque no falla — el deploy sale
// verde y la columna nunca llega a producción. Es literalmente el fallo de
// `publishedHomeHash` que cuenta la cabecera, y volvió a pasar el 2026-09-10
// con `diario-turno-migrate`: se añadió el script y el `*:migrate` de npm, que
// sólo toca la base de DESARROLLO.
//
// Las de `YA_EN_PRODUCCION` se aplicaron a mano o antes del corte dev/prod
// (2026-07-20). VERIFICADO contra la base de producción el 2026-09-10: sus 12
// tablas y columnas existen todas. No se añaden a `targets` porque serían
// no-ops idempotentes, pero se NOMBRAN aquí para que la ausencia sea una
// decisión escrita y no un hueco. Una migración nueva tiene que ir a una de
// las dos listas, a propósito.
const YA_EN_PRODUCCION = [
  "analytics-migrate",
  "contract-migrate",
  "credits-centicreditos-migrate",
  "drift-migrate",
  "flight-migrate",
  "integrations-migrate",
  "localize-migrate",
  "notifications-migrate",
  "post-templates-migrate",
  "privatechat-migrate",
  "templates-pages-migrate",
  "versions-migrate",
];

{
  const { readdirSync } = await import("node:fs");
  const enDisco = readdirSync("scripts")
    .filter((f) => f.endsWith("-migrate.ts"))
    .map((f) => f.slice(0, -3));
  const sinClasificar = enDisco.filter(
    (n) => !targets.includes(n) && !YA_EN_PRODUCCION.includes(n),
  );
  if (sinClasificar.length > 0) {
    console.error(
      `\n  Migraciones SIN CLASIFICAR: ${sinClasificar.join(", ")}\n` +
        `  Un script de migración que no está en \`targets\` NO corre nunca contra\n` +
        `  producción: \`npm run <x>:migrate\` lee .env.local, o sea la base de\n` +
        `  DESARROLLO. Si el código nuevo selecciona su columna, el deploy tira prod.\n` +
        `  Añádela a \`targets\` (scripts/build-migrations.mjs), o a YA_EN_PRODUCCION\n` +
        `  si compruebas contra la base que su DDL ya está allí.\n`,
    );
    process.exit(1);
  }
}

// Una entrada que apunta a un script BORRADO tumba el deploy en el paso 3,
// después de los gates y del build — o sea, tras varios minutos de trabajo ya
// hecho. Pasó de verdad (2026-08-20) con `sections-derived-migrate`, que murió
// con el catálogo de secciones y siguió listado aquí: el mismo descuido que
// dejó a los gates nombrando 216 tests eliminados.
//
// Comprobarlo cuesta microsegundos y falla ANTES de empezar, diciendo cuál.
{
  const { existsSync } = await import("node:fs");
  const huerfanas = targets.filter((n) => !existsSync(`scripts/${n}.ts`));
  if (huerfanas.length > 0) {
    console.error(
      `
  Migraciones listadas que YA NO EXISTEN: ${huerfanas.join(", ")}
` +
      `  Bórralas de la lista de arriba (scripts/build-migrations.mjs) — si el
` +
      `  script se borró, su migración ya no tiene tabla que migrar.
`,
    );
    process.exit(1);
  }
}

for (const [i, name] of targets.entries()) {
  const entry = `scripts/${name}.ts`;
  // Numeric prefix so the runner's glob keeps order.
  const out = `.next/standalone/migrations/${String(i + 1).padStart(2, "0")}-${name}.mjs`;
  await build({ ...common, entryPoints: [entry], outfile: out });
  console.log(`bundled ${entry} -> ${out}`);
}

// El runner viaja EN EL TARBALL en vez de ir como argumento de ssh. Aprendido a
// golpes: pasar el script por `& ssh $host $string` desde PowerShell le come las
// comillas y le mete CRLF, y bash muere con "set: -: invalid option". Aquí se
// escribe con \n explícitos, así que llega intacto y el deploy solo tiene que
// invocar `bash .../run.sh` — un comando corto y sin nada que escapar.
//
// Lee DATABASE_URL_DIRECT (rol dueño de las tablas) con grep en vez de sourcear
// /etc/openlen/openlen.env: ese archivo lo parsea systemd, que tolera valores
// sin comillas como EMAIL_FROM="Nombre <correo>"; bash los lee como redirección
// y aborta. `cut -d= -f2-` conserva los `=` del querystring de la URL.
const runner = [
  "#!/usr/bin/env bash",
  "set -euo pipefail",
  "ENV_FILE=${OPENLEN_ENV_FILE:-/etc/openlen/openlen.env}",
  "DIR=$(cd \"$(dirname \"${BASH_SOURCE[0]}\")\" && pwd)",
  "U=$(grep -m1 '^DATABASE_URL_DIRECT=' \"$ENV_FILE\" | cut -d= -f2- | tr -d '\\042\\047')",
  "if [ -z \"$U\" ]; then",
  "  echo \"FATAL: DATABASE_URL_DIRECT missing from $ENV_FILE\" >&2",
  "  echo \"       (owner-role URL; without it migrations cannot ALTER)\" >&2",
  "  exit 1",
  "fi",
  "echo \"    role: $(echo \"$U\" | sed -E 's#postgresql://([^:]+):.*#\\1#')\"",
  "for m in \"$DIR\"/*.mjs; do",
  "  echo \"    -> $(basename \"$m\")\"",
  "  DATABASE_URL=\"$U\" node \"$m\"",
  "done",
  "",
].join("\n");

await writeFile(".next/standalone/migrations/run.sh", runner, { encoding: "utf8" });
console.log("wrote .next/standalone/migrations/run.sh (LF, self-contained)");
