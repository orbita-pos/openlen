// /api/projects/[id]/chat/mensajes — EL CHAT DEL EQUIPO (lib/projects/chat-equipo.ts).
//
// POST { texto, menciones, idioma? } → { id, mencionados }: un mensaje para
//   personas del proyecto; Len no contesta. Cualquier rol (un lector también:
//   escribir a alguien es comentar, no editar). Con `@Len` es un turno y va por
//   /api/agent (400 lleva_len).
// GET ?solo=sinVer → { sinVer, compartido, esperando? }: las menciones del chat
//   sin ver de quien pide, y si hay miembros; sin ellos el carril deja de
//   preguntar, salvo que haya una invitación pendiente (`esperando`).
// GET ?solo=firma[&chat=<id>] → { firma }: la firma de ese chat de Len (`firmaDelChat`; sin `chat`, el de respaldo),
//   para que un chat compartido abierto lo relea sólo si cambió.
import { z } from "zod";

import { MAX_TEXTO_DEL_HILO, mencionesValidas, personasDelProyecto } from "@/lib/projects/hilos";
import { escribirMensajeDelEquipo, firmaDelChat, mencionesDelChatSinVer } from "@/lib/projects/chat-equipo";
import { findFallbackChat, resolveChat, touchChat } from "@/lib/agent-chats/store";
import { scheduleNotification } from "@/lib/notifications/dispatch";
import { MAX_PHOTOS_PER_MESSAGE } from "@/lib/projects/chat-photos";
import { hayInvitacionesPendientes } from "@/lib/projects/miembros";
import { mencionesDe } from "@/lib/workspace-v2/menciones";
import { paraLaApp, respuestaPrevia } from "@/lib/movil/cors";
import { json, whoInProject } from "../../hilos/_comun";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const Cuerpo = z.object({
  texto: z.string().trim().min(1).max(MAX_TEXTO_DEL_HILO),
  menciones: z.array(z.string().max(100)).max(20).default([]),
  idioma: z.string().max(8).optional(),
  // The Len chat the panel has open; none (an old tab) → the fallback chat.
  conversationId: z.string().min(1).max(100).optional(),
  // Las fotos adjuntas, como en un turno: direcciones http(s) del subidor.
  fotos: z
    .array(
      z.object({
        url: z.string().max(2048).refine((u) => /^https?:\/\//i.test(u) || (u.startsWith("/") && !u.startsWith("//")), "url"),
        alt: z.string().max(300).optional(),
      }),
    )
    .max(MAX_PHOTOS_PER_MESSAGE)
    .default([]),
});

export const GET = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const { id } = await ctx.params;
  const q = await whoInProject(req, id);
  if (!q.ok) return q.respuesta;
  const solo = new URL(req.url).searchParams.get("solo");
  if (solo === "sinVer") {
    const [sinVer, personas] = await Promise.all([mencionesDelChatSinVer(id, q.userId), personasDelProyecto(id)]);
    if (personas.length > 1) return json({ sinVer, compartido: true });
    return json({ sinVer, compartido: false, ...((await hayInvitacionesPendientes(id)) ? { esperando: true } : {}) });
  }
  if (solo === "firma") {
    const chatId = new URL(req.url).searchParams.get("chat");
    const chat = chatId ? await resolveChat({ projectId: id, assistantId: null }, chatId, q.userId) : await findFallbackChat({ projectId: id, assistantId: null });
    if (chatId && !chat) return json({ error: "not_found" }, 404);
    return json({ firma: chat ? await firmaDelChat(id, chat.id) : "0::0:0" });
  }
  return json({ error: "invalid_query" }, 400);
});

export const POST = paraLaApp(async (req: Request, ctx: Ctx): Promise<Response> => {
  const { id } = await ctx.params;
  const q = await whoInProject(req, id);
  if (!q.ok) return q.respuesta;
  const body = Cuerpo.safeParse(await req.json().catch(() => null));
  if (!body.success) return json({ error: "invalid_body" }, 400);
  const personas = await personasDelProyecto(id);
  if (mencionesDe(body.data.texto, personas).len) {
    return json({ error: "lleva_len", message: "Messages to Len are turns: send them to /api/agent." }, 400);
  }
  if (mencionesValidas(body.data.menciones, personas, q.userId).length === 0) return json({ error: "sin_mencion" }, 400);
  const chat = await resolveChat({ projectId: id, assistantId: null }, body.data.conversationId, q.userId);
  if (!chat) return json({ error: "not_found" }, 404);
  const escrito = await escribirMensajeDelEquipo({ projectId: id, conversationId: chat.id, autorId: q.userId, texto: body.data.texto, menciones: body.data.menciones, fotos: body.data.fotos });
  await touchChat(chat.id, "person");
  for (const recipientUserId of escrito.mencionados) {
    await scheduleNotification({
      type: "mencion",
      donde: "chat",
      projectId: id,
      recipientUserId,
      quien: q.nombre,
      preview: body.data.texto.slice(0, 200),
      idioma: body.data.idioma ?? null,
    },
    // Como Slack: el aviso espera un minuto (si lo ve antes, no sale) y las
    // menciones seguidas a la misma persona se juntan en UN aviso.
    `mencion-chat:${id}:${recipientUserId}`,
    { retrasoMs: 60_000 },
    ).catch((err) => console.error("[chat-equipo] no se pudo programar el aviso de mención", err));
  }
  return json({ id: escrito.id, mencionados: escrito.mencionados });
});

export const OPTIONS = respuestaPrevia;
