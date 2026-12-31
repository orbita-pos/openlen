// THE FREE LEN (spec local 2026-12-30-len-mini-propuesta): what each person and each day has spent.
// Idempotent (IF NOT EXISTS). Keep in step with lib/db/schema.ts.
//
// 🔴 Before turning it on: without the tables no free turn starts. On the box it runs from scripts/build-migrations.mjs.
//
// Run: npx tsx --env-file=.env.local --tsconfig tsconfig.eval.json scripts/free-len-migrate.ts

import { sql } from "drizzle-orm";

import { db } from "../lib/db";
import { CREATE_FREE_LEN } from "./free-len-migrate-sql";

async function main() {
  for (const statement of CREATE_FREE_LEN) await db.execute(sql.raw(statement));
  console.log("[free-len:migrate] listo");
  process.exit(0);
}

main().catch((err) => {
  console.error("[free-len:migrate] falló", err);
  process.exit(1);
});
