// @vitest-environment node
//
// Where a fact on a page may come from (`factSources`), against Postgres (PGlite).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";

const base = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", async () => ({
  schema: await import("@/lib/db/schema"),
  get db() {
    return base.db;
  },
}));

const { factSources } = await import("./fact-sources");
let pg: PGlite;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    create table "projects" ("id" text primary key, "brief" text not null, "publishedAt" timestamp, "publishedHtml" text);
    create table "projectChatMessages" ("id" text primary key, "projectId" text not null, "userText" text not null, "actions" jsonb, "origen" jsonb, "createdAt" timestamp not null default now());
    create table "projectVersions" ("id" text primary key, "projectId" text not null, "source" text not null, "label" text not null, "html" text not null);
    create table "securityReviews" ("projectId" text not null, "fingerprint" text not null, "baseFiles" jsonb, "publishedAt" timestamp);
    insert into "projectChatMessages" ("id", "projectId", "userText") values ('m1', 'p1', 'mi tel es 33 1824 5937');
  `);
  base.db = drizzle(pg, { schema });
});

const project = (brief: string, live = false) =>
  pg.query(`insert into "projects" values ('p1', $1, $2, $3)`, [brief, live ? new Date() : null, "<p>live home</p>"]);
const version = (label: string, html: string, source = "initial") =>
  pg.query(`insert into "projectVersions" values ($1, 'p1', $2, $3, $4)`, [html, source, label, html]);

describe("factSources", () => {
  it("the words and the page they brought; never a chat's version", async () => {
    await project("Pasted HTML");
    await version("Pasted HTML", "<p>theirs</p>");
    await version("añade un teléfono", "<p>Len's</p>", "chat");
    expect(await factSources("p1")).toEqual(["mi tel es 33 1824 5937", "<p>theirs</p>"]);
  });

  it("🔴 a template's phone and a remixed page's are nobody's here", async () => {
    await project("Curated template: Mirror");
    await version("Mirror", "<p>template</p>");
    expect(await factSources("p1")).toEqual(["mi tel es 33 1824 5937"]);
    await pg.exec(`update "projects" set "brief" = 'x'; delete from "projectVersions"`);
    await version("Remix: Luna", "<p>somebody's</p>");
    expect(await factSources("p1")).toEqual(["mi tel es 33 1824 5937"]);
  });

  it("what is live already went through its card; once unpublished it counts no more", async () => {
    await project("", true);
    await pg.query(`insert into "securityReviews" values ('p1', 'f', $1::jsonb, now())`, [JSON.stringify({ "/contacto/index.html": "<p>live page</p>" })]);
    expect(await factSources("p1")).toEqual(["mi tel es 33 1824 5937", "<p>live home</p>", "<p>live page</p>"]);
    await pg.exec(`update "projects" set "publishedAt" = null`);
    expect(await factSources("p1")).toEqual(["mi tel es 33 1824 5937"]);
  });
});
