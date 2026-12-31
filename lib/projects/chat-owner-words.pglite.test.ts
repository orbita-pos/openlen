// @vitest-environment node
//
// WHAT THE OWNER HAS SAID IN A CONVERSATION: `publish` asks for it before calling an address made up. Only their own
// words count — never Len's, a member's, a turn the server started or a goal round. Against Postgres (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { goalRoundPrompt } from "@/lib/agent/goal";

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

const { ownerWordsOfConversation, ownerWordsOfProject } = await import("./chat");

let pg: PGlite;
let minute = 0;

async function row(o: { text: string; conversation?: string; actions?: unknown; compaction?: unknown; author?: string; origin?: unknown; kind?: string; reply?: string }) {
  const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
  minute += 1;
  await pg.query(
    `insert into "projectChatMessages" ("id", "projectId", "userText", "assistantReasoning", "status", "createdAt", "conversation", "actions", "compaction", "autorId", "origen", "tipo")
     values ($1, 'p1', $2, $3, 'applied', $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb, $10)`,
    [`r${minute}`, o.text, o.reply ?? "ok", new Date(1_700_000_000_000 + minute * 60_000), o.conversation ?? "c0", json(o.actions), json(o.compaction), o.author ?? null, json(o.origin), o.kind ?? null],
  );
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
    insert into "projects" ("id", "userId") values ('p1', 'u1');
  `);
  base.db = drizzle(pg, { schema });
});

describe("ownerWordsOfConversation", () => {
  it("brings every message and answered question, even from before a summary", async () => {
    await row({ text: "llámala cafe-luna", reply: "la llamaré cafe-sol" });
    await row({
      text: "sigue",
      compaction: { summary: "s" },
      actions: [
        { tool: "ask_user_question", status: "done", summary: "¿Dirección?", respuesta: "cafe-luna-centro" },
        { tool: "Write", status: "done", summary: "cafe-inventada" },
      ],
    });
    expect(await ownerWordsOfConversation("p1", "c0")).toEqual(["llámala cafe-luna", "sigue", "cafe-luna-centro"]);
  });

  it("leaves out what the owner didn't write", async () => {
    await row({ text: "otra charla", conversation: "c1" });
    await row({ text: "un miembro", author: "u2" });
    await row({ text: "entre personas", kind: "persona" });
    await row({ text: "la tarea programada", origin: { kind: "scheduled", taskId: "t1" } });
    await row({ text: "otro chat", origin: { kind: "chat-peer", fromChatId: "c9" } });
    await row({ text: goalRoundPrompt({ objective: "publicar en cafe-sol", maxGoalRounds: 3 }, 1) });
    await row({ text: "desde el código", origin: { hiloId: "h1", ruta: "/index.html", linea: 3 } });
    expect(await ownerWordsOfConversation("p1", "c0")).toEqual(["desde el código"]);
  });

  it("of the whole project: every chat and its members, and still nothing the server wrote", async () => {
    await row({ text: "otra charla", conversation: "c1" });
    await row({ text: "un miembro", author: "u2" });
    await row({ text: "la tarea programada", origin: { kind: "scheduled", taskId: "t1" } });
    expect(await ownerWordsOfProject("p1")).toEqual(["otra charla", "un miembro"]);
  });
});
