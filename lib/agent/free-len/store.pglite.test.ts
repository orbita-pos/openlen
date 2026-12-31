// @vitest-environment node
//
// What the free Len has spent, against real Postgres (PGlite), with the tables exactly as `npm run free-len:migrate` makes them.
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const { CREATE_FREE_LEN } = await import("@/scripts/free-len-migrate-sql");
const store = await import("./store");

const t0 = new Date("2026-12-30T12:00:00Z");
const later = (hours: number) => new Date(t0.getTime() + hours * 3_600_000);

beforeEach(async () => {
  const pg = new PGlite();
  await pg.exec(`CREATE TABLE "users" ("id" text PRIMARY KEY, "emailVerified" timestamp, "passwordHash" text);
    INSERT INTO "users" VALUES ('confirmed', now(), 'h'), ('google', NULL, NULL), ('unconfirmed', NULL, 'h');`);
  for (const s of [...CREATE_FREE_LEN, ...CREATE_FREE_LEN]) await pg.exec(s);
  base.db = drizzle(pg, { schema });
});

describe("the free Len's count", () => {
  it("adds inside the window, and starts it again by itself once it ran out while the week goes on", async () => {
    expect((await store.readUsage("confirmed")).windowMicroUsd).toBe(0);
    await store.addUsage("confirmed", 0, t0, "turn-1");
    await store.addUsage("confirmed", 10_000, later(1));
    await store.addUsage("confirmed", 5_000, later(4.9));
    expect(await store.readUsage("confirmed")).toMatchObject({ windowStartedAt: t0, windowMicroUsd: 15_000, weekStartedAt: t0, weekMicroUsd: 15_000 });
    await store.addUsage("confirmed", 700, later(5));
    expect(await store.readUsage("confirmed")).toMatchObject({ windowStartedAt: later(5), windowMicroUsd: 700, weekStartedAt: t0, weekMicroUsd: 15_700 });
    await store.addUsage("confirmed", 1, later(24 * 7));
    expect(await store.readUsage("confirmed")).toMatchObject({ weekStartedAt: later(24 * 7), weekMicroUsd: 1, windowMicroUsd: 1 });
  });

  it("two costs at once are both counted", async () => {
    await store.addUsage("confirmed", 0, t0);
    await Promise.all(Array.from({ length: 10 }, () => store.addUsage("confirmed", 100, later(1))));
    expect((await store.readUsage("confirmed")).weekMicroUsd).toBe(1_000);
  });

  it("each UTC day has its own sum", async () => {
    await store.addToDay(300, t0);
    await store.addToDay(200, later(11));
    await store.addToDay(50, later(12));
    await store.addToDay(0, later(48));
    expect([await store.readDay(t0), await store.readDay(later(12)), await store.readDay(later(48))]).toEqual([500, 50, 0]);
  });

  it("knows whose free turn a dead one was, also after charging", async () => {
    await store.addUsage("confirmed", 0, t0, "turn-1");
    await store.addUsage("confirmed", 10, later(1));
    expect([...(await store.peopleOfFreeTurns(["turn-1", "someone-elses"]))]).toEqual([["turn-1", "confirmed"]]);
    expect((await store.peopleOfFreeTurns([])).size).toBe(0);
  });

  it("an address is proven by its link or by Google", async () => {
    expect([await store.hasProvenEmail("confirmed"), await store.hasProvenEmail("google"), await store.hasProvenEmail("unconfirmed"), await store.hasProvenEmail("nobody")]).toEqual([true, true, false, false]);
  });
});
