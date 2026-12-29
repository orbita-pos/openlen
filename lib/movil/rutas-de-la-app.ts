// LA lista de rutas que aceptan la llave del teléfono (pieza 1). Una ruta que
// no está aquí sigue sólo con la sesión de la web. La prueba de al lado
// comprueba que cada una usa `usuarioDeLaPeticion` y exporta OPTIONS.
export const RUTAS_DE_LA_APP: readonly { fichero: string; metodos: readonly string[] }[] = [
  { fichero: "app/api/projects/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/preview/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/agent/route.ts", metodos: ["POST"] },
  // Len in a folder of the person's computer (spec local 2026-12-26-len-en-local): Len Desktop asks with its key.
  { fichero: "app/api/agent/local/route.ts", metodos: ["GET", "POST", "DELETE"] },
  { fichero: "app/api/agent/local/web/route.ts", metodos: ["POST"] },
  // A folder of the person's computer to their account (spec local 2026-12-26-carpeta-a-openlen): Len Desktop's too.
  { fichero: "app/api/projects/from-folder/route.ts", metodos: ["PUT", "POST"] },
  // The person's own assistant's tab (spec local 2026-11-06-asistente-propio, §4.6.3, phase 5).
  // POST: her welcome creates her from the phone (spec local 2026-11-16-movil-es-tu-asistente, §5.1).
  { fichero: "app/api/assistants/route.ts", metodos: ["GET", "POST"] },
  // The person's space, born the first time (spec local 2026-11-19-agentes-para-todos, §6.3): with their session or the
  // phone's key — the phone will make agents there (delivery 4).
  { fichero: "app/api/space/route.ts", metodos: ["POST"] },
  // «Que Lucía lo atienda» on the phone (spec local 2026-11-16-movil-es-tu-asistente, §5.6).
  { fichero: "app/api/assistants/[id]/projects/route.ts", metodos: ["POST"] },
  { fichero: "app/api/assistants/[id]/chat/route.ts", metodos: ["GET"] },
  // The chats, like Claude Code's sessions (spec local 2026-11-28-varios-chats-como-claude-code): the phone lists them later.
  { fichero: "app/api/chats/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/chats/[id]/route.ts", metodos: ["PATCH", "DELETE"] },
  { fichero: "app/api/chats/[id]/messages/route.ts", metodos: ["GET"] },
  { fichero: "app/api/chats/[id]/rewind/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/chat-proposals/route.ts", metodos: ["GET"] },
  { fichero: "app/api/chat-proposals/[id]/route.ts", metodos: ["POST"] },
  { fichero: "app/api/assistants/[id]/visits/route.ts", metodos: ["GET"] },
  // Phase 4E: «Conversaciones» on the phone marks what it shows as read.
  { fichero: "app/api/assistants/[id]/visits/read/route.ts", metodos: ["POST"] },
  { fichero: "app/api/assistants/[id]/requests/route.ts", metodos: ["GET"] },
  { fichero: "app/api/assistants/[id]/requests/[cardId]/route.ts", metodos: ["POST"] },
  // Her chat's Len cards (spec local 2026-11-16-movil-es-tu-asistente, §5.8.5).
  { fichero: "app/api/assistants/[id]/len-requests/route.ts", metodos: ["GET"] },
  // Edge A/B testing decision cards on the phone (Plan 3).
  { fichero: "app/api/assistants/[id]/ab-decisions/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/ab/[expId]/decide/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/dirigir/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/cancelar/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/turno/[fila]/route.ts", metodos: ["GET"] },
  { fichero: "app/api/voz/sesion/route.ts", metodos: ["POST"] },
  { fichero: "app/api/voz/uso/route.ts", metodos: ["POST"] },
  { fichero: "app/api/voz/visitas/route.ts", metodos: ["GET"] },
  { fichero: "app/api/inbox/[conversationId]/reply/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/publish/route.ts", metodos: ["POST"] },
  { fichero: "app/api/subdomains/check/route.ts", metodos: ["POST"] },
  { fichero: "app/api/movil/llave/route.ts", metodos: ["POST", "DELETE"] },
  { fichero: "app/api/movil/avisos/route.ts", metodos: ["GET", "POST", "DELETE"] },
  { fichero: "app/api/movil/entrega/route.ts", metodos: ["GET"] },
  { fichero: "app/api/movil/equipo/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/agent/encargo/route.ts", metodos: ["POST"] },
  // Len Desktop's: the tasks Len gives to the agents on the person's computer (spec local 2026-12-22-equipo-de-len-desktop).
  { fichero: "app/api/agent/device-runs/route.ts", metodos: ["GET"] },
  { fichero: "app/api/agent/device-runs/[id]/claim/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/device-runs/[id]/beat/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/device-runs/[id]/finish/route.ts", metodos: ["POST"] },
  { fichero: "app/api/agent/device-runs/[id]/allow/route.ts", metodos: ["POST"] },
  // Pieza 2: la foto que le mandas a Len en el chat.
  { fichero: "app/api/upload/route.ts", metodos: ["POST"] },
  { fichero: "app/api/voz/nota/route.ts", metodos: ["POST"] },
  // Entregado y Tareas (spec local 2026-10-31-len-movil): lo que entregó Len y las tareas programadas.
  { fichero: "app/api/projects/[id]/deliveries/[turn]/[file]/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/deliveries/[turn]/[file]/view/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/scheduled-tasks/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/scheduled-tasks/[taskId]/route.ts", metodos: ["PATCH", "DELETE"] },
  { fichero: "app/api/projects/[id]/scheduled-tasks/[taskId]/pause/route.ts", metodos: ["POST"] },
  // Len Watch en Gestión → Publicar (spec local 2026-10-30-len-watch, §5.7): su estado y sus interruptores, «Arreglar con Len»,
  // Aprobar y «Traer el arreglo». Toman la llave por `whoMay` (lib/len-watch/api.ts).
  { fichero: "app/api/projects/[id]/len-watch/route.ts", metodos: ["GET", "PUT"] },
  { fichero: "app/api/projects/[id]/len-watch/fix/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/len-watch/approve/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/len-watch/bring/route.ts", metodos: ["POST"] },
  // The credits that are left and what a new project can be, under the box of Len Desktop.
  { fichero: "app/api/movil/account/route.ts", metodos: ["GET"] },
  // The project's notices over Len's chat in Len Desktop: the event tasks' cards (the phone's too), her visitors' requests,
  // and the A/B tests. Making, comparing and launching a test stay on the web.
  { fichero: "app/api/projects/[id]/event-cards/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/event-cards/[cardId]/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/assistant-requests/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/ab/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/ab/[expId]/bring/route.ts", metodos: ["POST"] },
  { fichero: "app/api/movil/delivered/route.ts", metodos: ["GET"] },
  { fichero: "app/api/movil/tasks/route.ts", metodos: ["GET"] },
  // Las herramientas en el teléfono (spec local 2026-11-04-herramientas-hechas-por-len, §4.14): las usa, no las
  // gestiona — apagar, quitar, restaurar y las sugerencias siguen sólo en la web.
  { fichero: "app/api/tools/route.ts", metodos: ["GET"] },
  // The workspace's themes on the phone (28/11): what is picked and what there is, the pick, and each scene.
  { fichero: "app/api/themes/route.ts", metodos: ["GET", "PUT"] },
  { fichero: "app/api/themes/scene/route.ts", metodos: ["GET"] },
  { fichero: "app/api/tools/[id]/icon/route.ts", metodos: ["GET"] },
  { fichero: "app/api/movil/tools/[id]/open/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/bridge/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/data-change/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/uploads/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/deliver/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/jobs/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/tools/jobs/[id]/route.ts", metodos: ["GET"] },
  { fichero: "app/api/tools/jobs/[id]/cancel/route.ts", metodos: ["POST"] },
  { fichero: "app/api/tools/jobs/declared/route.ts", metodos: ["GET"] },
  { fichero: "app/api/tool-cards/route.ts", metodos: ["GET"] },
  { fichero: "app/api/tool-cards/[id]/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/install/route.ts", metodos: ["POST"] },
  // OAuth of the MCP connectors on the phone (spec local 2026-11-17-oauth-de-conectores-mcp, §10.1).
  { fichero: "app/api/mcp-connectors/route.ts", metodos: ["GET"] },
  // Only the sign-in: «Desconectar» (DELETE) is the Herramientas page's, on the web (final review M5).
  { fichero: "app/api/mcp-connectors/[name]/oauth/route.ts", metodos: ["POST"] },
  { fichero: "app/api/mcp-connectors/directory/[id]/route.ts", metodos: ["POST"] },
  // Inline visuals in the phone's chat (spec local 2026-11-22-visuales-de-verdad, §1).
  { fichero: "app/api/visual-frame-url/route.ts", metodos: ["GET"] },
  // The logos of the sites Len looked at, in the phone's chat.
  { fichero: "app/api/site-logo/route.ts", metodos: ["GET"] },
  // What the shared chat panel asks for beside a turn: Len Desktop mounts that panel with this same key.
  { fichero: "app/api/agent/esfuerzo/route.ts", metodos: ["GET", "PUT"] },
  { fichero: "app/api/projects/[id]/chat/route.ts", metodos: ["GET", "POST", "PATCH"] },
  { fichero: "app/api/projects/[id]/chat/feedback/route.ts", metodos: ["GET", "POST", "DELETE"] },
  { fichero: "app/api/projects/[id]/skills/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/mention-index/route.ts", metodos: ["GET"] },
  // The buttons of that same panel, pressed in Len Desktop: undoing a turn, saving a key, a skill or an email domain,
  // approving a connector (the person's tap on the card), a 3D model for the message, photos, and the team's chat. What
  // the panel never does stays web-only in the same files: deleting a secret, disconnecting a domain, managing members.
  { fichero: "app/api/projects/[id]/turnos/[turnId]/deshacer/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/versions/[vid]/restore/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/ficheros/versions/[vid]/restore/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/ficheros/upload/route.ts", metodos: ["POST"] },
  { fichero: "app/api/projects/[id]/function-secrets/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/projects/[id]/email/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/projects/[id]/miembros/route.ts", metodos: ["GET"] },
  { fichero: "app/api/projects/[id]/chat/mensajes/route.ts", metodos: ["GET", "POST"] },
  { fichero: "app/api/projects/[id]/chat/mensajes/vistas/route.ts", metodos: ["POST"] },
  { fichero: "app/api/me/skills/route.ts", metodos: ["POST"] },
  { fichero: "app/api/me/skills/proposals/route.ts", metodos: ["GET"] },
  { fichero: "app/api/mcp-connectors/[name]/approve/route.ts", metodos: ["POST"] },
  { fichero: "app/api/unsplash/search/route.ts", metodos: ["GET"] },
  { fichero: "app/api/unsplash/track-download/route.ts", metodos: ["POST"] },
  // An agent's tool on the phone (spec local 2026-11-22-artifacts-de-len, §2–§4): the list of an agent's tools, its
  // page's data.* reaching the person's database through the app's bridge, the stream every open screen follows it with (the
  // phone reads it with a fetch reader and the key in a header), opening one on the phone's own label, and the person deleting it.
  { fichero: "app/api/len-artifacts/route.ts", metodos: ["GET"] },
  { fichero: "app/api/len-artifacts/[id]/route.ts", metodos: ["DELETE"] },
  { fichero: "app/api/len-artifacts/[id]/data/route.ts", metodos: ["POST"] },
  { fichero: "app/api/len-artifacts/[id]/follow/route.ts", metodos: ["GET"] },
  { fichero: "app/api/movil/len-artifacts/[id]/open/route.ts", metodos: ["POST"] },
];
