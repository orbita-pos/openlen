// TELEGRAM FOR THE PERSON'S OWN ASSISTANTS: the tables `assistantTelegram` and `assistantTelegramMessages`. Additive and
// idempotent (IF NOT EXISTS); after `assistants:migrate`.
//
// 🔴 MANDATORY in the same deploy as the code: without them «Conectar Telegram» fails.
//
// Run: npm run telegram:migrate

import { sql } from "drizzle-orm";

import { db } from "../lib/db";
import { CREATE_TELEGRAM } from "./telegram-migrate-sql";

async function main() {
  for (const statement of CREATE_TELEGRAM) await db.execute(sql.raw(statement));
  console.log("[telegram:migrate] assistantTelegram and assistantTelegramMessages ready.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[telegram:migrate] failed", err);
  process.exit(1);
});
