// @vitest-environment node
//
// The credits for a confirmed email (lib/credits.ts, 18/12/2026) against a LOCAL database with
// `credit-ledger:migrate` and `verification-bonus:migrate` applied: once per account, never twice even with
// reads racing each other, and gone with the month at the next refill.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";

import { CREDITS_BY_PLAN, REFILL_MS, VERIFICATION_BONUS, getCreditState } from "@/lib/credits";
import { db, schema } from "@/lib/db";
import { exigirBaseLocal } from "@/lib/len-bench/entorno";

const PASSWORD = "test-bonus-password";
const GOOGLE = "test-bonus-google";
const IDS = [PASSWORD, GOOGLE];

async function account(id: string, o: { password: boolean; credits: number; refreshedAt: Date }) {
  // Raw SQL with only the columns this needs: a local database a few migrations behind would fail on the rest.
  await db.execute(sql`INSERT INTO "users" ("id", "email", "name", "passwordHash", "plan", "credits", "creditsRefreshedAt")
    VALUES (${id}, ${`${id}@example.invalid`}, ${id}, ${o.password ? "x" : null}, 'free', ${o.credits}, ${o.refreshedAt.toISOString()}::timestamp)`);
}
async function balance(id: string): Promise<number> {
  const [u] = await db.select({ credits: schema.users.credits }).from(schema.users).where(eq(schema.users.id, id));
  return u.credits;
}
async function grants(id: string) {
  return (await db.select().from(schema.creditLedger).where(eq(schema.creditLedger.userId, id))).filter((r) => r.surface === "verification_bonus");
}

const lastWeek = () => new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

beforeAll(async () => {
  await exigirBaseLocal();
});
beforeEach(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, IDS));
});
afterAll(async () => {
  await db.delete(schema.users).where(inArray(schema.users.id, IDS));
});

describe("🔴 the credits for a confirmed email", () => {
  it("a password account gets nothing until its link is opened, then 25 once", async () => {
    await account(PASSWORD, { password: true, credits: 3000, refreshedAt: lastWeek() });
    expect((await getCreditState(PASSWORD)).balance).toBe(3000);
    expect(await grants(PASSWORD)).toHaveLength(0);

    await db.update(schema.users).set({ emailVerified: new Date() }).where(eq(schema.users.id, PASSWORD));
    const st = await getCreditState(PASSWORD);
    expect(st.balance).toBe(3000 + VERIFICATION_BONUS);
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free + VERIFICATION_BONUS);
    const [row] = await grants(PASSWORD);
    expect(row).toMatchObject({ plan: "free", centicredits: -VERIFICATION_BONUS, balanceAfter: 3000 + VERIFICATION_BONUS, outcome: "grant" });

    const again = await getCreditState(PASSWORD);
    expect(again.balance).toBe(3000 + VERIFICATION_BONUS);
    expect(again.allotment).toBe(CREDITS_BY_PLAN.free + VERIFICATION_BONUS);
    expect(await grants(PASSWORD)).toHaveLength(1);
  });

  it("ten reads at once on a Google account give them exactly once", async () => {
    await account(GOOGLE, { password: false, credits: 1000, refreshedAt: lastWeek() });
    await Promise.all(Array.from({ length: 10 }, () => getCreditState(GOOGLE)));
    expect(await balance(GOOGLE)).toBe(1000 + VERIFICATION_BONUS);
    expect(await grants(GOOGLE)).toHaveLength(1);
  });

  it("they go with the month at the next refill, and never come back", async () => {
    await account(GOOGLE, { password: false, credits: 1000, refreshedAt: lastWeek() });
    await getCreditState(GOOGLE);
    await db
      .update(schema.users)
      .set({ creditsRefreshedAt: new Date(Date.now() - REFILL_MS - 1000) })
      .where(eq(schema.users.id, GOOGLE));
    const st = await getCreditState(GOOGLE);
    expect(st.balance).toBe(CREDITS_BY_PLAN.free);
    expect(st.allotment).toBe(CREDITS_BY_PLAN.free);
    expect(await grants(GOOGLE)).toHaveLength(1);
  });
});
