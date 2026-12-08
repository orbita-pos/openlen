// @vitest-environment node
//
// A turn saved before its cards carried `sources` shows its pages, read from its transcript. Against Postgres (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";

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

const { withOldSources } = await import("./chat");

it("reads only the web results of the turns that lack their pages", async () => {
  const pg = new PGlite();
  await pg.exec(`create table "projectChatMessages" ("id" text primary key, "projectId" text not null, "transcript" jsonb)`);
  base.db = drizzle(pg, { schema });
  const fr = (name: string, response: object) => ({ role: "user", content: "", functionResponses: [{ name, response }] });
  const transcript = {
    leidos: [],
    mensajes: [
      { role: "assistant", content: "hi" },
      fr("Read", { tool_result: "Fetched https://no.com" }),
      fr("web_fetch", { ok: false, error: "unreadable" }),
      fr("web_fetch", { ok: true, tool_result: "Fetched https://a.com/p\nTitle: A" + "x".repeat(50_000) }),
      fr("web_fetch", { ok: true, tool_result: "Fetched https://b.com/p\nTitle: B" }),
    ],
  };
  const insert = `insert into "projectChatMessages" values ($1, $2, $3::jsonb)`;
  await pg.query(insert, ["t1", "p1", JSON.stringify(transcript)]);
  await pg.query(insert, ["t2", "p1", null]);
  const turn = (id: string, tools: string[]) => ({
    id, userText: "", assistantReasoning: "", status: "applied" as const, appliedAt: 1,
    actions: tools.map((tool) => ({ tool, status: "done" as const, summary: "" })),
  });
  const out = await withOldSources("p1", [turn("t1", ["Read", "web_fetch", "web_fetch"]), turn("t2", ["web_search"]), turn("t3", [])]);
  expect(out[0]!.actions!.map((a) => a.sources?.[0]?.url)).toEqual([undefined, "https://a.com/p", "https://b.com/p"]);
  expect(out[1]!.actions![0]!.sources).toBeUndefined();
  // Another project's row is not read.
  expect((await withOldSources("p2", [turn("t1", ["web_fetch"])]))[0]!.actions![0]!.sources).toBeUndefined();
});
