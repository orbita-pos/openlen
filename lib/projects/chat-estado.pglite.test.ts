// @vitest-environment node
//
// EL ESTADO DE LA CHARLA CONTRA POSTGRES DE VERDAD (lote 7-8 de Len 2.5). El SQL
// de jsonb de las piezas 7 y 8 —`transcript->>'planMode'`, `->'goal'`,
// `jsonb_typeof`, `jsonb_set`— sólo tenía dobles. PGlite es Postgres en memoria
// con el esquema de Drizzle: la semántica es la de producción. De `projects`,
// sólo las columnas que se tocan; `projectChatMessages`, entera.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import type { GoalSnapshot } from "@/lib/agent/goal";
import { CREATE_AGENT_CHATS } from "@/scripts/agent-chats-migrate-sql";

const base = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async () => {
  const s = await import("@/lib/db/schema");
  return {
    schema: s,
    get db() {
      return base.db;
    },
  };
});

const { chatCarriesConnectorResults, goalOfProject, lastFinishedTurnOf, abrirFilaDelTurno, cutOffRowsOpenedBeforeBoot, guardarMarcaDelTurno, marcarCortadaSiSigueEnCurso, CHAT_RETENTION_DAYS, filasParaElHistorialConEquipo, getChatMessages, pruneOldConversations, latestTodoListForChat, leerTurnoDelUsuario, quitarEncargo, registrarTurnoDelServidor, turnosParaElHistorial } =
  await import("./chat");

const ENCARGO: GoalSnapshot = {
  id: "g1",
  revision: 3,
  objective: "Montar la tienda",
  phase: "active",
  maxGoalRounds: 256,
  roundsStarted: 2,
};
let pg: PGlite;

/** Una fila de la charla en curso; sin `transcript`, la columna queda NULL. */
async function fila(o: { id: string; minuto: number; status?: string; transcript?: unknown }) {
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "transcript", "conversation")
     values ($1, 'p1', 'hola', '', $2, $3, $4::jsonb, 'c0')`,
    [o.id, o.status ?? "applied", new Date(Date.UTC(2026, 9, 5, 12, o.minuto)), o.transcript === undefined ? null : JSON.stringify(o.transcript)],
  );
}

/** Una fila con tarjetas (la lista de progreso vive en las de `todo_write`). */
async function filaConTarjetas(o: { id: string; minuto: number; status?: string; actions: unknown; conversation?: string }) {
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "actions", "conversation")
     values ($1, 'p1', 'hola', '', $2, $3, $4::jsonb, $5)`,
    [o.id, o.status ?? "applied", new Date(Date.UTC(2026, 9, 5, 12, o.minuto)), JSON.stringify(o.actions), o.conversation ?? "c0"],
  );
}

/** El encargo de una fila tal como lo guarda Postgres, y su tipo jsonb. */
async function goalCrudo(id: string) {
  const r = await pg.query<{ g: unknown; tipo: string | null }>(
    `select "transcript"->'goal' as g, jsonb_typeof("transcript"->'goal') as tipo from "projectChatMessages" where id = $1`,
    [id],
  );
  return r.rows[0];
}

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projects" ("id" text primary key, "userId" text not null);
    create table "projectChatMessages" (
      "id" text primary key,
      "projectId" text not null references "projects"("id") on delete cascade,
      "userText" text not null, "attachedImage" jsonb, "attachedFiles" jsonb, "assistantReasoning" text not null,
      "page" text, "actions" jsonb, "noDocChange" boolean, "toolResults" jsonb, "transcript" jsonb,
      "status" text not null, "createdAt" timestamp not null default now(),
      "conversation" text, "centicredits" integer, "durationMs" integer, "autorId" text, "origen" jsonb, "tipo" text, "menciones" jsonb, "endReason" text,
      "compaction" jsonb);
    create table "projectMembers" ("id" text primary key, "projectId" text not null, "userId" text not null, "rol" text not null);
    insert into "projects" ("id", "userId") values ('p1', 'u1'), ('p2', 'u2');
  `);
  for (const statement of CREATE_AGENT_CHATS) await pg.exec(statement);
  // Spec local 2026-11-28-varios-chats-como-claude-code: every row lives in an `agentChats` chat. This base makes the
  // chat of any id a test writes (an agent's, from the old prefix), last active at its newest row — what the
  // retention counts from, as the chat's rows did before.
  await pg.exec(`
    create table "scheduledTasks" ("id" text primary key, "projectId" text not null, "status" text not null, "conversationId" text);
    create function chat_of_row() returns trigger language plpgsql as $$ begin
      -- A row a test writes with no chat is in p1's chat «c0».
      if new."conversation" is null and new."projectId" = 'p1' then new."conversation" := 'c0'; end if;
      if new."conversation" is not null then
        insert into "agentChats" ("id", "projectId", "assistantId", "lastActiveAt")
        values (new."conversation", new."projectId", case when new."conversation" like 'assistant:%' then substr(new."conversation", 11) end, new."createdAt" at time zone 'UTC')
        on conflict ("id") do update set "lastActiveAt" = greatest("agentChats"."lastActiveAt", excluded."lastActiveAt");
      end if;
      return new;
    end $$;
    create trigger chat_of_row before insert on "projectChatMessages" for each row execute function chat_of_row();
  `);
  base.db = drizzle(pg, { schema });
});

// A11 (spec local 2026-10-25-a11-continuity): el resumen se guarda como marca en
// la fila del turno, como el `compact_boundary` de Claude Code en su transcripción.
describe("A11 · la marca de compactación en la fila", () => {
  const MARCA = {
    messages: [{ role: "user", content: "<compacted-summary>\nx\n</compacted-summary>" }],
    fromTranscript: 3,
    trigger: "pressure",
    preTokens: 900000,
    postTokens: 120000,
  };
  it("🔴 la fila guarda la marca de compactación y la devuelve tal cual (jsonb)", async () => {
    await registrarTurnoDelServidor("p1", {
      id: "t1",
      userText: "sigue",
      assistantReasoning: "Hecho.",
      status: "applied",
      compaction: MARCA,
    } as Parameters<typeof registrarTurnoDelServidor>[1], "c0");
    const r = await pg.query<{ compaction: unknown }>(`select "compaction" from "projectChatMessages" where id = 't1'`);
    expect(r.rows[0]?.compaction).toEqual(MARCA);
  });
  it("sin marca, la columna queda NULL", async () => {
    await registrarTurnoDelServidor("p1", { id: "t2", userText: "hola", assistantReasoning: "Hola.", status: "applied" }, "c0");
    const r = await pg.query<{ compaction: unknown }>(`select "compaction" from "projectChatMessages" where id = 't2'`);
    expect(r.rows[0]?.compaction).toBeNull();
  });
});

describe("A11 · el historial es la charla entera, desde la última marca", () => {
  // Como Claude Code, que anota el `compact_boundary` en cuanto resume: la marca
  // entra en la fila del turno que sigue en curso, y si el servidor se reinicia
  // a mitad (la fila acaba cortada) el turno siguiente arranca en ella.
  it("🔴 la marca guardada a mitad de turno sobrevive a un turno cortado; una fila ya cerrada no se toca", async () => {
    const marca = { messages: [{ role: "user" as const, content: "resumen" }], fromTranscript: 0, trigger: "pressure" as const, preTokens: 900, postTokens: 90 };
    await abrirFilaDelTurno("p1", { id: "viva", userText: "sigue", page: null }, "c0");
    await guardarMarcaDelTurno("p1", "viva", marca);
    await marcarCortadaSiSigueEnCurso("viva");
    const historial = await turnosParaElHistorial("p1", "c0");
    expect(historial.at(-1)?.compaction).toEqual(marca);
    await guardarMarcaDelTurno("p1", "viva", { ...marca, preTokens: 1 });
    expect((await turnosParaElHistorial("p1", "c0")).at(-1)?.compaction?.preTokens).toBe(900);
  });

  const marca = (texto: string) => ({ messages: [{ role: "user", content: `<compacted-summary>
${texto}
</compacted-summary>` }], fromTranscript: 0, trigger: "pressure", preTokens: 9, postTokens: 1 });
  /** Una fila cerrada; `tipo: "persona"` es un mensaje del equipo. */
  async function turno(o: { id: string; minuto: number; texto?: string; compaction?: unknown; tipo?: string; conversation?: string }) {
    await pg.query(
      `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "transcript", "compaction", "tipo", "conversation")
       values ($1, 'p1', $2, '', 'applied', $3, '{"mensajes":[],"leidos":[]}'::jsonb, $4::jsonb, $5, $6)`,
      [o.id, o.texto ?? `turno ${o.id}`, new Date(Date.UTC(2026, 9, 5, 12, o.minuto)), o.compaction === undefined ? null : JSON.stringify(o.compaction), o.tipo ?? null, o.conversation ?? "c0"],
    );
  }

  it("🔴 C01: sin marca, los 36 turnos, el primero incluido", async () => {
    await turno({ id: "t0", minuto: 0, texto: "NO_CAMBIAR_PRECIOS" });
    for (let i = 1; i < 36; i++) await turno({ id: `t${i}`, minuto: i });
    const filas = await turnosParaElHistorial("p1", "c0");
    expect(filas).toHaveLength(36);
    expect(filas[0]!.userText).toBe("NO_CAMBIAR_PRECIOS");
  });

  it("🔴 con una marca en el turno 20, del 20 al último, con la marca", async () => {
    for (let i = 0; i < 36; i++) await turno({ id: `t${i}`, minuto: i, compaction: i === 20 ? marca("lo de antes") : undefined });
    const filas = await turnosParaElHistorial("p1", "c0");
    expect(filas).toHaveLength(16);
    expect(filas[0]!.compaction).toEqual(marca("lo de antes"));
  });

  it("🔴 con miembros: el mensaje del equipo de después de la marca entra en su orden; el de antes, no", async () => {
    await turno({ id: "a", minuto: 0 });
    await turno({ id: "antes", minuto: 1, tipo: "persona", texto: "viejo" });
    await turno({ id: "m", minuto: 2, compaction: marca("resumen") });
    await turno({ id: "despues", minuto: 3, tipo: "persona", texto: "nuevo" });
    await turno({ id: "b", minuto: 4 });
    const filas = await filasParaElHistorialConEquipo("p1", "c0");
    expect(filas.map((f) => f.fila.userText)).toEqual(["turno m", "nuevo", "turno b"]);
  });

  // Lo que el historial necesita para decirle a Len que un turno se cortó
  // (`CUT_OFF_TURN_MARK`). Sólo en la cortada: las demás filas, como antes.
  it("🔴 la fila cortada llega marcada al historial, también con miembros; las demás, sin la propiedad", async () => {
    await turno({ id: "bien", minuto: 0 });
    // Como la deja el reenganche cuando nadie la corre (GET /api/agent/turno/[fila]).
    await abrirFilaDelTurno("p1", { id: "muerta", userText: "hazme la carta", page: null }, "c0");
    await marcarCortadaSiSigueEnCurso("muerta");
    const filas = await turnosParaElHistorial("p1", "c0");
    expect(filas.map((f) => f.userText)).toEqual(["turno bien", "hazme la carta"]);
    expect(filas[0]).not.toHaveProperty("cutOff");
    expect(filas[1]!.cutOff).toBe(true);
    const conEquipo = await filasParaElHistorialConEquipo("p1", "c0");
    expect(conEquipo.map((f) => f.fila.cutOff ?? false)).toEqual(filas.map((f) => f.cutOff ?? false));
  });

  // AL ARRANCAR (lib/agent/close-dead-turns.ts): lo que el proceso anterior dejó
  // en curso se corta de una vez, aunque nadie lo vuelva a mirar.
  it("🔴 al arrancar, la fila en curso del proceso anterior pasa a cortada y llega al historial; la de este proceso y las cerradas no se tocan", async () => {
    await turno({ id: "cerrada", minuto: 0 });
    // Un `@Len` de un hilo que un deploy mató: nadie la reengancha.
    await abrirFilaDelTurno("p1", { id: "del-hilo", userText: "@Len pon el horario", page: null }, "c0");
    await pg.query(`update "projectChatMessages" set "createdAt" = "createdAt" - interval '10 minutes' where id = 'del-hilo'`);
    await abrirFilaDelTurno("p1", { id: "viva", userText: "sigue", page: null }, "c0");
    // Este proceso arrancó hace 60 s.
    expect(await cutOffRowsOpenedBeforeBoot(60)).toBe(1);
    const estados = await pg.query<{ id: string; status: string }>(`select id, status from "projectChatMessages" order by id`);
    expect(estados.rows).toEqual([
      { id: "cerrada", status: "applied" },
      { id: "del-hilo", status: "cortado" },
      { id: "viva", status: "en_curso" },
    ]);
    const filas = await turnosParaElHistorial("p1", "c0");
    expect(filas.map((f) => f.userText)).toEqual(["turno cerrada", "@Len pon el horario"]);
    expect(filas.at(-1)!.cutOff).toBe(true);
  });

  // El chat decía «El turno fue cancelado.» de un turno que mató un reinicio
  // (ensayo de caja, 28/10): los dos cierres de una huérfana guardan el motivo.
  it("🔴 la huérfana se cierra con `interrupted`, por el arranque y por el reenganche, y el panel la lee así", async () => {
    await abrirFilaDelTurno("p1", { id: "al-arrancar", userText: "@Len pon el horario", page: null }, "c0");
    await pg.query(`update "projectChatMessages" set "createdAt" = "createdAt" - interval '10 minutes' where id = 'al-arrancar'`);
    expect(await cutOffRowsOpenedBeforeBoot(60)).toBe(1);
    await abrirFilaDelTurno("p1", { id: "al-reengancharse", userText: "cambia el título", page: null }, "c0");
    await marcarCortadaSiSigueEnCurso("al-reengancharse");
    const filas = await pg.query<{ id: string; status: string; endReason: string | null }>(`select id, status, "endReason" from "projectChatMessages" order by id`);
    expect(filas.rows).toEqual([
      { id: "al-arrancar", status: "cortado", endReason: "interrupted" },
      { id: "al-reengancharse", status: "cortado", endReason: "interrupted" },
    ]);
    const panel = await getChatMessages("p1", { conversationId: "c0" });
    expect(panel.map((t) => [t.id, t.cortado, t.endReason])).toEqual([
      ["al-arrancar", true, "interrupted"],
      ["al-reengancharse", true, "interrupted"],
    ]);
  });

  it("brazo de control: un turno que se cerró solo conserva su motivo; el cierre de huérfanas no lo toca", async () => {
    await abrirFilaDelTurno("p1", { id: "parado", userText: "hola", page: null }, "c0");
    await registrarTurnoDelServidor("p1", { id: "parado", userText: "hola", assistantReasoning: "", status: "cortado", endReason: "cancelled" } as Parameters<typeof registrarTurnoDelServidor>[1], "c0");
    await pg.query(`update "projectChatMessages" set "createdAt" = "createdAt" - interval '10 minutes' where id = 'parado'`);
    expect(await cutOffRowsOpenedBeforeBoot(60)).toBe(0);
    await marcarCortadaSiSigueEnCurso("parado");
    const r = await pg.query<{ status: string; endReason: string | null }>(`select status, "endReason" from "projectChatMessages" where id = 'parado'`);
    expect(r.rows[0]).toEqual({ status: "cortado", endReason: "cancelled" });
  });

  it("🔴 el corte va con el reloj de la base: con la base en otra zona, la fila que se acaba de abrir sigue viva", async () => {
    await pg.exec(`set time zone 'America/Mexico_City'`);
    await abrirFilaDelTurno("p1", { id: "recien", userText: "hola", page: null }, "c0");
    expect(await cutOffRowsOpenedBeforeBoot(60)).toBe(0);
    // Brazo de control: con la hora de arranque de Node (como manda Drizzle una
    // fecha a un `timestamp` sin zona) se la llevaría — `createdAt` es la hora local de la base.
    const conFechaDeNode = await pg.query<{ cortaria: boolean }>(
      `select "createdAt" < $1::timestamp as cortaria from "projectChatMessages" where id = 'recien'`,
      [new Date(Date.now() - 60_000).toISOString()],
    );
    expect(conFechaDeNode.rows[0]?.cortaria).toBe(true);
  });

  it("🔴 el historial de un chat arranca en SU marca, no en la de otro chat", async () => {
    // Reabrir borra antes lo que pasó los 30 días (A11), con el reloj de verdad. Las filas de
    // `turno` son del 05/10: desde el 04/11 caducaban y esta prueba medía la retención, no la
    // marca. El reloj se fija en el día de las filas (sólo `Date`: pglite sigue con sus timers).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 9, 5, 13, 0)));
    try {
      await turno({ id: "x1", minuto: 0, conversation: "c1" });
      await turno({ id: "x2", minuto: 1, conversation: "c1", compaction: marca("de c1") });
      await turno({ id: "x3", minuto: 2, conversation: "c1" });
      await turno({ id: "y1", minuto: 3, compaction: marca("de la en curso") });
      const filas = await turnosParaElHistorial("p1", "c1");
      expect(filas.map((f) => f.userText)).toEqual(["turno x2", "turno x3"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// A11: como Claude Code (`cleanupPeriodDays`, 30 por defecto): una charla se
// guarda entera 30 días desde su último mensaje; sin tope de filas ni de charlas.
// Los PDF del mensaje (26/10): la fila los guarda, el historial de Len los lee
// (su nota y Read) y el panel los trae para la burbuja.
describe("los PDF del mensaje en la fila", () => {
  it("🔴 se guardan al abrir el turno y vuelven en el historial y en el panel; sin ellos, NULL", async () => {
    const menu = { url: "https://cdn.example/uploads/p1/abc123.pdf", name: "menu.pdf", size: 2048 };
    await abrirFilaDelTurno("p1", { id: "con-pdf", userText: "pon mi menú", page: null, attachedFiles: [menu] }, "c0");
    await abrirFilaDelTurno("p1", { id: "sin-pdf", userText: "hola", page: null }, "c0");
    // El historial es de turnos cerrados: se cierran como lo haría un corte.
    await marcarCortadaSiSigueEnCurso("con-pdf");
    await marcarCortadaSiSigueEnCurso("sin-pdf");
    const historial = await turnosParaElHistorial("p1", "c0");
    expect(historial.map((f) => f.attachedFiles ?? null)).toEqual([[menu], null]);
    const panel = await getChatMessages("p1", { conversationId: "c0" });
    expect(panel.find((t) => t.id === "con-pdf")?.attachedFiles).toEqual([menu]);
    expect(panel.find((t) => t.id === "sin-pdf")?.attachedFiles).toBeUndefined();
  });
});

describe("A11 · retención de 30 días", () => {
  const AHORA = new Date(Date.UTC(2026, 9, 25, 12, 0));
  const haceDias = (d: number, minuto = 0) => new Date(AHORA.getTime() - d * 86_400_000 + minuto * 60_000);
  async function filaEn(o: { id: string; at: Date; conversation?: string }) {
    await pg.query(
      `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "conversation") values ($1, 'p1', 'x', '', 'applied', $2, $3)`,
      [o.id, o.at, o.conversation ?? "c0"],
    );
  }
  const cuantas = async (where = "true") => Number((await pg.query<{ n: number }>(`select count(*)::int as n from "projectChatMessages" where ${where}`)).rows[0]!.n);

  it("🔴 son 30 días, como Claude Code", () => {
    expect(CHAT_RETENTION_DAYS).toBe(30);
  });

  it("🔴 una charla de 60 filas recientes no pierde ninguna, tampoco al escribir un turno más", async () => {
    for (let i = 0; i < 60; i++) await filaEn({ id: `r${i}`, at: haceDias(1, i) });
    await registrarTurnoDelServidor("p1", { id: "nuevo", userText: "hola", assistantReasoning: "Hola.", status: "applied" }, "c0");
    expect(await cuantas()).toBe(61);
  });

  it("🔴 se borra entera la charla cuyo último mensaje tiene más de 30 días; la de 29 y 12 archivadas recientes, no", async () => {
    await filaEn({ id: "v1", at: haceDias(40), conversation: "vieja" });
    await filaEn({ id: "v2", at: haceDias(31), conversation: "vieja" });
    await filaEn({ id: "n1", at: haceDias(45), conversation: "casi" });
    await filaEn({ id: "n2", at: haceDias(29), conversation: "casi" });
    for (let i = 0; i < 12; i++) await filaEn({ id: `a${i}`, at: haceDias(2, i), conversation: `k${i}` });
    await pruneOldConversations("p1", AHORA);
    expect(await cuantas(`"conversation" = 'vieja'`)).toBe(0);
    expect(await cuantas(`"conversation" = 'casi'`)).toBe(2);
    expect(await cuantas(`"conversation" like 'k%'`)).toBe(12);
  });

  it("la charla en curso con su último mensaje de hace 31 días también se va; la de otro proyecto no se toca", async () => {
    await filaEn({ id: "e1", at: haceDias(31) });
    await pg.query(`insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt") values ('otro', 'p2', 'x', '', 'applied', $1)`, [haceDias(90)]);
    await pruneOldConversations("p1", AHORA);
    expect(await cuantas(`"projectId" = 'p1'`)).toBe(0);
    expect(await cuantas(`"projectId" = 'p2'`)).toBe(1);
  });

  // Como Claude Code, que borra al arrancar lo que pasó los 30 días: una charla
  // caducada no se lista, y volver a ella no archiva la de ahora para nada.
  it("🔴 un chat de hace 31 días se va con sus filas y su fila de chat; los recientes se quedan donde estaban", async () => {
    const ya = Date.now();
    const antes = (d: number) => new Date(ya - d * 86_400_000);
    await filaEn({ id: "cad1", at: antes(31), conversation: "caducada" });
    await filaEn({ id: "rec1", at: antes(2), conversation: "reciente" });
    await filaEn({ id: "hoy1", at: antes(0) });
    await pruneOldConversations("p1");
    expect(await cuantas(`"conversation" = 'caducada'`)).toBe(0);
    expect((await pg.query(`select 1 from "agentChats" where "id" = 'caducada'`)).rows).toHaveLength(0);
    expect(await cuantas(`"id" = 'rec1' and "conversation" = 'reciente'`)).toBe(1);
    expect(await cuantas(`"id" = 'hoy1' and "conversation" = 'c0'`)).toBe(1);
  });

  it("🔴 el chat carga las 50 más RECIENTES, de la más vieja a la más reciente", async () => {
    for (let i = 0; i < 60; i++) await filaEn({ id: `m${String(i).padStart(2, "0")}`, at: haceDias(1, i) });
    const turnos = await getChatMessages("p1", { conversationId: "c0" });
    expect(turnos).toHaveLength(50);
    expect(turnos[0]!.id).toBe("m10");
    expect(turnos.at(-1)!.id).toBe("m59");
  });

  it("🔴 C15: 120 filas por páginas de 50, de atrás hacia delante, hasta la primera", async () => {
    const id = (i: number) => `q${String(i).padStart(3, "0")}`;
    for (let i = 1; i <= 120; i++) await filaEn({ id: id(i), at: haceDias(1, i) });
    const primera = await getChatMessages("p1", { conversationId: "c0" });
    expect(primera.map((t) => t.id)).toEqual(Array.from({ length: 50 }, (_, k) => id(71 + k)));
    const segunda = await getChatMessages("p1", { conversationId: "c0", before: primera[0]!.id });
    expect(segunda.map((t) => t.id)).toEqual(Array.from({ length: 50 }, (_, k) => id(21 + k)));
    const tercera = await getChatMessages("p1", { conversationId: "c0", before: segunda[0]!.id });
    expect(tercera.map((t) => t.id)).toEqual(Array.from({ length: 20 }, (_, k) => id(1 + k)));
    expect(await getChatMessages("p1", { conversationId: "c0", before: tercera[0]!.id })).toEqual([]);
  });

  // El cursor es la FILA (fecha y, a igual fecha, id), como el `uuid` de cada
  // mensaje de Claude Code: un milisegundo del navegador no distingue filas que
  // la base guarda con microsegundos, ni dos con la misma hora exacta.
  it("🔴 en el borde de una página, las filas de la misma hora (y del mismo milisegundo) no se pierden", async () => {
    const en = async (id: string, at: string) =>
      pg.query(`insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt") values ($1, 'p1', 'x', '', 'applied', $2::timestamp)`, [id, at]);
    await en("e1", "2026-10-24 12:00:00.100100");
    await en("e2", "2026-10-24 12:00:00.100200");
    await en("e3", "2026-10-24 12:00:00.100300");
    await en("e4", "2026-10-24 12:00:01");
    await en("e5", "2026-10-24 12:00:01");
    const vistas: string[] = [];
    let pagina = await getChatMessages("p1", { conversationId: "c0", limit: 2 });
    while (pagina.length > 0) {
      vistas.unshift(...pagina.map((t) => t.id));
      pagina = await getChatMessages("p1", { conversationId: "c0", before: pagina[0]!.id, limit: 2 });
    }
    expect(vistas).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  });

  it("un cursor que no es una fila de esta charla no trae nada", async () => {
    await filaEn({ id: "z1", at: haceDias(1) });
    expect(await getChatMessages("p1", { conversationId: "c0", before: "no-existe" })).toEqual([]);
  });

  it("🔴 la fila con la marca dice cuántos tokens se resumieron; las demás, nada", async () => {
    await filaEn({ id: "s1", at: haceDias(1, 1) });
    await filaEn({ id: "s2", at: haceDias(1, 2) });
    await pg.query(`update "projectChatMessages" set "compaction" = $1 where "id" = 's2'`, [
      JSON.stringify({ messages: [{ role: "user", content: "resumen" }], fromTranscript: 0, trigger: "pressure", preTokens: 912000, postTokens: 9000 }),
    ]);
    const turnos = await getChatMessages("p1", { conversationId: "c0" });
    expect(turnos.find((t) => t.id === "s2")?.compactedTokens).toBe(912000);
    expect(turnos.find((t) => t.id === "s1")).not.toHaveProperty("compactedTokens");
  });
});

describe("el estado de la charla en Postgres", () => {
  it("🔴 manda la última fila CERRADA con transcripción: ni la en curso ni la de transcript NULL", async () => {
    await fila({ id: "a", minuto: 1, transcript: { mensajes: [], leidos: [], planMode: true, goal: ENCARGO } });
    await fila({ id: "b", minuto: 2 }); // cayó sin transcripción
    await fila({ id: "c", minuto: 3, status: "en_curso", transcript: { mensajes: [], leidos: [] } });
    const turnos = await getChatMessages("p1", { conversationId: "c0" });
    const cerrado = turnos.find((t) => t.id === "b")!;
    expect(cerrado.planMode).toBe(true);
    expect(cerrado.goal).toMatchObject({ id: "g1", objective: "Montar la tienda", roundsStarted: 2, activation: "disarmed" });
    const enCurso = turnos.find((t) => t.id === "c")!;
    expect(enCurso.enCurso).toBe(true);
    expect(enCurso.planMode).toBeUndefined();
  });

  it("un turno cerrado posterior sin modo plan ni encargo los apaga", async () => {
    await fila({ id: "a", minuto: 1, transcript: { mensajes: [], leidos: [], planMode: true, goal: ENCARGO } });
    await fila({ id: "b", minuto: 2, transcript: { mensajes: [{ role: "assistant", content: "hecho" }], leidos: [] } });
    const ultimo = (await getChatMessages("p1", { conversationId: "c0" })).at(-1)!;
    expect(ultimo.planMode).toBeUndefined();
    expect(ultimo.goal).toBeUndefined();
  });

  it("el turno del reenganche trae SU encargo, y el de otro usuario no existe", async () => {
    await fila({ id: "a", minuto: 1, transcript: { mensajes: [], leidos: [], goal: ENCARGO } });
    expect((await leerTurnoDelUsuario("a", "u1"))?.goal).toMatchObject({ id: "g1", revision: 3 });
    expect(await leerTurnoDelUsuario("a", "u2")).toBeNull();
  });

  it("🔴 quitarEncargo del dueño deja goal: null en la última fila con transcripción y el pliegue ya no lo ve", async () => {
    await fila({ id: "a", minuto: 1, transcript: { mensajes: [], leidos: [], planMode: true, goal: ENCARGO } });
    await fila({ id: "b", minuto: 2 });
    expect(await quitarEncargo("p1", "c0", "u1")).toBe("ok");
    expect(await goalCrudo("a")).toEqual({ g: null, tipo: "null" });
    const cerrado = (await getChatMessages("p1", { conversationId: "c0" })).find((t) => t.id === "b")!;
    expect(cerrado.goal).toBeUndefined();
    // Lo demás de la foto, intacto.
    expect(cerrado.planMode).toBe(true);
  });

  it("🔴 quitarEncargo de otro usuario: no_encontrado y no toca nada", async () => {
    await fila({ id: "a", minuto: 1, transcript: { mensajes: [], leidos: [], goal: ENCARGO } });
    expect(await quitarEncargo("p1", "c0", "u2")).toBe("no_encontrado");
    expect((await goalCrudo("a"))!.tipo).toBe("object");
  });
});

describe("latestTodoListForChat (la lista de progreso, spec local 2026-10-15)", () => {
  const lista = (estado: string) => [{ tool: "todo_write", status: "done", summary: "", todos: [{ content: "Galería", status: estado }] }];

  it("devuelve la lista de la última fila que la tiene, aunque luego haya turnos sin lista", async () => {
    await filaConTarjetas({ id: "a", minuto: 1, actions: lista("pending") });
    await filaConTarjetas({ id: "b", minuto: 2, actions: [{ tool: "Write", status: "done", summary: "" }] });
    expect(await latestTodoListForChat("p1", "c0")).toEqual([{ content: "Galería", status: "pending" }]);
  });

  it("🔴 no la saca de un turno DESHECHO, ni del que sigue en curso, ni de otra charla", async () => {
    await filaConTarjetas({ id: "a", minuto: 1, actions: lista("completed") });
    await filaConTarjetas({ id: "b", minuto: 2, status: "reverted", actions: lista("pending") });
    await filaConTarjetas({ id: "c", minuto: 3, status: "en_curso", actions: lista("in_progress") });
    await filaConTarjetas({ id: "d", minuto: 4, conversation: "archivada", actions: lista("pending") });
    expect(await latestTodoListForChat("p1", "c0")).toEqual([{ content: "Galería", status: "completed" }]);
  });

  it("sin ninguna lista, null", async () => {
    await filaConTarjetas({ id: "a", minuto: 1, actions: [{ tool: "Write", status: "done", summary: "" }] });
    expect(await latestTodoListForChat("p1", "c0")).toBeNull();
  });
});

// The phone's «Tareas» (spec local 2026-10-31-len-movil, §5.4): the goal of each project, and the last
// finished turn a person started, to see whether Len waits for them.
describe("goalOfProject / lastFinishedTurnOf", () => {
  it("goalOfProject gives the goal of the conversation and when it was saved", async () => {
    await fila({ id: "a", minuto: 1, transcript: { goal: ENCARGO } });
    const got = await goalOfProject("p1", "c0");
    expect(got?.goal).toMatchObject({ id: "g1", phase: "active" });
    expect(got?.at.toISOString()).toBe("2026-10-05T12:01:00.000Z");
    expect(await goalOfProject("p2", "c0")).toBeNull();
  });

  it("lastFinishedTurnOf takes the person's own last finished turn of the conversation", async () => {
    await pg.query(`insert into "projectChatMessages" ("id","projectId","userText","assistantReasoning","status","createdAt","actions","autorId") values ('m1','p1','x','','applied',$1,$2::jsonb,'member')`, [new Date(Date.UTC(2026, 9, 5, 12, 1)), JSON.stringify([{ tool: "ask_user_question", status: "done", summary: "¿Qué color?" }])]);
    await pg.query(`insert into "projectChatMessages" ("id","projectId","userText","assistantReasoning","status","createdAt","autorId") values ('o1','p1','x','','applied',$1,null)`, [new Date(Date.UTC(2026, 9, 5, 12, 2))]);
    await pg.query(`insert into "projectChatMessages" ("id","projectId","userText","assistantReasoning","status","createdAt","autorId") values ('m2','p1','x','','en_curso',$1,'member')`, [new Date(Date.UTC(2026, 9, 5, 12, 3))]);
    const member = await lastFinishedTurnOf("p1", "c0", "member", false);
    expect(member?.id).toBe("m1");
    expect(member?.actions).toEqual([{ tool: "ask_user_question", status: "done", summary: "¿Qué color?" }]);
    // The owner's rows carry no author (they were written before members existed, or by the owner).
    expect((await lastFinishedTurnOf("p1", "c0", "u1", true))?.id).toBe("o1");
    // A member never gets the owner's rows.
    expect(await lastFinishedTurnOf("p1", "c0", "other", false)).toBeNull();
  });

  it("another chat is not looked at", async () => {
    await filaConTarjetas({ id: "old", minuto: 1, actions: [], conversation: "c-archived" });
    expect(await lastFinishedTurnOf("p1", "c0", "u1", true)).toBeNull();
  });
});

// Spec local 2026-11-24-servidor-de-google-calendar, §5.6: what Len read from the owner's connectors before the project
// was shared stays in its chat, which every member reads. The invite dialog says so — as Claude Code says plainly when
// something is «visible to everyone with access … not private» —, and this is how it knows.
describe("chatCarriesConnectorResults", () => {
  const conCalendario = [{ role: "assistant", content: "", functionCalls: [{ name: "mcp__google-calendar__list_events", args: {} }] }];

  it("🔴 a turn of the project's chat that called a connector: yes", async () => {
    await fila({ id: "t1", minuto: 1, transcript: conCalendario });
    expect(await chatCarriesConnectorResults("p1")).toBe(true);
    expect(await chatCarriesConnectorResults("p2")).toBe(false);
  });

  it("another of Len's chats counts too: members can open it", async () => {
    await pg.query(
      `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "transcript", "conversation") values ('a1', 'p1', 'x', '', 'applied', $1::jsonb, 'c-archived')`,
      [JSON.stringify(conCalendario)],
    );
    expect(await chatCarriesConnectorResults("p1")).toBe(true);
  });

  it("🔴 the owner's own assistant's chat doesn't: members never see it", async () => {
    await pg.query(
      `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "transcript", "conversation") values ('s1', 'p1', 'x', '', 'applied', $1::jsonb, 'assistant:a1')`,
      [JSON.stringify(conCalendario)],
    );
    expect(await chatCarriesConnectorResults("p1")).toBe(false);
  });

  it("«mcp__» said in a message, or Len's own tools: no", async () => {
    await fila({ id: "t2", minuto: 2, transcript: [{ role: "user", content: "¿y mcp__google-calendar__list_events?" }] });
    await fila({ id: "t3", minuto: 3, transcript: [{ role: "assistant", content: "", functionCalls: [{ name: "Read", args: {} }] }] });
    expect(await chatCarriesConnectorResults("p1")).toBe(false);
  });
});
