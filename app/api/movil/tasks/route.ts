// GET /api/movil/tasks — the phone's «Tareas» (spec local 2026-10-31-len-movil, §5.4), like Claude
// Duet's Tasks: what needs the person, what Len is doing, their scheduled tasks and what was resolved,
// across every project they can see (`buildTasksOverview`, with the real stores here).
import { liveTurns } from "@/lib/agent/direcciones";
import { pendingCardsOfProjects } from "@/lib/event-tasks/cards";
import { eventTasksEnabled } from "@/lib/event-tasks/enabled";
import { listEventTasksOfProjects, recordsOf } from "@/lib/event-tasks/store";
import { deliveriesBetween } from "@/lib/agent/skills/delivery-index";
import { activeIncident, resolvedSince } from "@/lib/len-watch/store";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { usuarioDeLaPeticion } from "@/lib/movil/quien";
import { buildTasksOverview } from "@/lib/movil/tasks-overview";
import { goalOfProject, lastFinishedTurnOf } from "@/lib/projects/chat";
import { findFallbackChat } from "@/lib/agent-chats/store";

/** The installed phone names no chat: the Len chat a person wrote in last (spec local 2026-11-28-varios-chats-como-claude-code). */
async function lenChatOf(projectId: string): Promise<string | null> {
  return (await findFallbackChat({ projectId, assistantId: null }))?.id ?? null;
}
import { visibleProjects } from "@/lib/projects/visible-projects";
import { getRun, listTasksOfProjects, runsSince } from "@/lib/scheduled-tasks/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = paraLaApp(async (req: Request): Promise<Response> => {
  const userId = await usuarioDeLaPeticion(req);
  if (!userId) return Response.json({ error: "unauthorized" }, { status: 401 });
  const overview = await buildTasksOverview(userId, {
    visibleProjects,
    now: () => new Date(),
    liveTurns: () => liveTurns(),
    tasksOf: listTasksOfProjects,
    runOf: getRun,
    runsSince,
    goalOf: async (projectId) => {
      const chat = await lenChatOf(projectId);
      return chat ? goalOfProject(projectId, chat) : null;
    },
    lastTurnOf: async (projectId, who, isOwner) => {
      const chat = await lenChatOf(projectId);
      return chat ? lastFinishedTurnOf(projectId, chat, who, isOwner) : null;
    },
    incidentOf: activeIncident,
    resolvedIncidents: resolvedSince,
    deliveriesBetween,
    // Event tasks (spec local 2026-11-03-len-que-avisa, §8), when they are on.
    ...(eventTasksEnabled() ? { eventTasksOf: listEventTasksOfProjects, eventRecordsOf: recordsOf, pendingCardsOf: pendingCardsOfProjects } : {}),
    // An agent's task shows under its name and only to its person (spec local 2026-11-19-agentes-para-todos, §6.4): the
    // person's own agents, and their space, where those agents live.
    agentsOf: async (ids) => {
      const { assistantsOf } = await import("@/lib/assistants/store");
      return new Map((await assistantsOf(userId)).filter((a) => ids.includes(a.id)).map((a) => [a.id, { name: a.name, slug: a.slug }] as const));
    },
    spaceOf: async (personId) => {
      const { spaceIdOf } = await import("@/lib/space/store");
      return spaceIdOf(personId);
    },
  });
  return Response.json(overview, { headers: { "cache-control": "no-store" } });
});

export const OPTIONS = respuestaPrevia;
