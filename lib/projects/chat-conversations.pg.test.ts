// @vitest-environment node
//
// LAS CHARLAS Y EL 👍/👎 DEL CHAT NUEVO (plans/new-chat/), CONTRA POSTGRES.
//
// «Empezar de cero» archiva en vez de borrar, y volver a una charla la pone en
// curso en UNA sentencia. Lo que hay que impedir no se ve con la base doblada:
// que el panel o el historial del modelo lean una charla archivada, que el
// recorte de 50 se coma las archivadas, que se cambie de charla con un turno
// trabajando. Sólo contra la base LOCAL (`exigirBaseLocal`).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { exigirBaseLocal } from "@/lib/len-bench/entorno";
import {
  abrirFilaDelTurno,
  appendChatMessage,
  chatHasRunningTurn,
  firstPromptsOf,
  getChatMessages,
  isProjectOwner,
  registrarTurnoDelServidor,
  turnosParaElHistorial,
} from "@/lib/projects/chat";
import { listTurnFeedback, removeTurnFeedback, saveTurnFeedback } from "@/lib/chat/feedback";

const USUARIO = "prueba-charlas-user";
const OTRO = "prueba-charlas-otro";
const PROYECTO = "prueba-charlas";
const CHAT_A = "prueba-charlas-a";
const CHAT_B = "prueba-charlas-b";

beforeAll(async () => {
  await exigirBaseLocal();
  await db
    .insert(schema.users)
    .values([
      { id: USUARIO, email: `${USUARIO}@ejemplo.invalido` },
      { id: OTRO, email: `${OTRO}@ejemplo.invalido` },
    ])
    .onConflictDoNothing();
  await db
    .insert(schema.projects)
    .values({
      id: PROYECTO,
      userId: USUARIO,
      title: "charlas",
      brief: "charlas",
      data: { html: "<!doctype html><html><body><h1>uno</h1></body></html>" },
    })
    .onConflictDoNothing();
  await db.insert(schema.agentChats).values([{ id: CHAT_A, projectId: PROYECTO }, { id: CHAT_B, projectId: PROYECTO }]).onConflictDoNothing();
});

afterAll(async () => {
  // Las filas y los votos caen con el proyecto (`onDelete: cascade`).
  await db.delete(schema.projects).where(eq(schema.projects.id, PROYECTO));
  await db.delete(schema.users).where(eq(schema.users.id, USUARIO));
  await db.delete(schema.users).where(eq(schema.users.id, OTRO));
});

const turno = (id: string, texto: string) => ({
  id,
  userText: texto,
  assistantReasoning: `hecho: ${texto}`,
  status: "applied" as const,
  page: null,
});

describe("los chats del proyecto, contra Postgres", () => {
  it("el proyecto es de su dueño y de nadie más", async () => {
    expect(await isProjectOwner(PROYECTO, USUARIO)).toBe(true);
    expect(await isProjectOwner(PROYECTO, OTRO)).toBe(false);
  });

  // Spec local 2026-11-28-varios-chats-como-claude-code: «Empezar de cero» es un chat nuevo; el de antes sigue entero.
  it("dos chats: cada uno ve sólo lo suyo, en el panel y en el historial del modelo", async () => {
    await appendChatMessage(PROYECTO, CHAT_A, turno("c1-a", "pon fotos"));
    await appendChatMessage(PROYECTO, CHAT_A, turno("c1-b", "y un formulario"));
    await appendChatMessage(PROYECTO, CHAT_B, turno("c2-a", "cambia el color"));
    expect((await getChatMessages(PROYECTO, { conversationId: CHAT_A })).map((t) => t.id)).toEqual(["c1-a", "c1-b"]);
    expect((await turnosParaElHistorial(PROYECTO, CHAT_B)).map((t) => t.userText)).toEqual(["cambia el color"]);
    expect((await firstPromptsOf(PROYECTO, [CHAT_A, CHAT_B])).get(CHAT_A)).toBe("pon fotos");
  });

  it("un turno trabajando se ve en su chat y en ningún otro", async () => {
    await abrirFilaDelTurno(PROYECTO, { id: "c3-en-curso", userText: "hazme la tienda", page: null }, CHAT_B);
    expect(await chatHasRunningTurn(PROYECTO, CHAT_B)).toBe(true);
    expect(await chatHasRunningTurn(PROYECTO, CHAT_A)).toBe(false);
    await registrarTurnoDelServidor(PROYECTO, {
      ...turno("c3-en-curso", "hazme la tienda"),
      toolResults: null,
      centicredits: 118,
      durationMs: 26_400,
    }, CHAT_B);
    expect(await chatHasRunningTurn(PROYECTO, CHAT_B)).toBe(false);
  });

  it("lo que cobró y tardó el turno vuelve al recargar", async () => {
    const t = (await getChatMessages(PROYECTO, { conversationId: CHAT_B })).find((x) => x.id === "c3-en-curso");
    expect(t?.centicredits).toBe(118);
    expect(t?.durationMs).toBe(26_400);
  });
});

describe("el 👍/👎 de un turno, contra Postgres", () => {
  it("se guarda, se cambia y se quita; los motivos de un 👍 no cuentan", async () => {
    await saveTurnFeedback(PROYECTO, USUARIO, "c1-a", { rating: "down", reasons: ["made_up", "too_slow"], note: " tardó " });
    expect((await listTurnFeedback(PROYECTO, USUARIO))["c1-a"]).toEqual({
      rating: "down",
      reasons: ["made_up", "too_slow"],
      note: "tardó",
    });
    await saveTurnFeedback(PROYECTO, USUARIO, "c1-a", { rating: "up", reasons: ["made_up"], note: null });
    expect((await listTurnFeedback(PROYECTO, USUARIO))["c1-a"]).toEqual({ rating: "up", reasons: [], note: null });
    expect(await listTurnFeedback(PROYECTO, OTRO)).toEqual({});
    await removeTurnFeedback(PROYECTO, USUARIO, "c1-a");
    expect(await listTurnFeedback(PROYECTO, USUARIO)).toEqual({});
  });
});
