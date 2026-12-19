// scripts/verification-bonus-migrate.ts
// Adds `users.verificationBonusAt` (idempotent): when the account got its credits for a confirmed email
// (lib/credits.ts, 18/12/2026). Keep in step with `users` in lib/db/schema.ts.
//
// Born NULL for every row, which is right: nobody has had them yet. The first balance read of an account
// whose address is proven gives them, once.
//
// Run: npm run verification-bonus:migrate

import { sql } from "drizzle-orm";
import { db } from "../lib/db";

async function main() {
  await db.execute(sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "verificationBonusAt" timestamp;`);

  const res = (await db.execute(
    sql`SELECT COUNT(*)::int AS "total",
               COUNT("verificationBonusAt")::int AS "given",
               COUNT(*) FILTER (WHERE "emailVerified" IS NOT NULL OR "passwordHash" IS NULL)::int AS "proven"
        FROM "users";`,
  )) as unknown;
  // `db.execute` returns a node-postgres result (with `.rows`), not an array: both shapes are accepted.
  const rows = Array.isArray(res)
    ? (res as Record<string, unknown>[])
    : ((res as { rows?: Record<string, unknown>[] }).rows ?? []);
  const row = rows[0] ?? {};
  console.log(
    `users.verificationBonusAt ready — ${row.total ?? "?"} users, ${row.proven ?? "?"} with a proven email, ${row.given ?? 0} already given.`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
