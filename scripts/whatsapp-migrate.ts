// WHATSAPP FOR THE CUSTOMERS OF A PERSON'S ASSISTANT: `assistantWhatsapp` and its chats and messages. Additive and
// idempotent (IF NOT EXISTS); after `assistants:migrate`.
//
// 🔴 MANDATORY in the same deploy as the code: without them «Conectar WhatsApp» and Conversaciones fail.
//
// Run: npm run whatsapp:migrate

import { sql } from "drizzle-orm";

import { db } from "../lib/db";
import { CREATE_WHATSAPP } from "./whatsapp-migrate-sql";

async function main() {
  for (const statement of CREATE_WHATSAPP) await db.execute(sql.raw(statement));
  console.log("[whatsapp:migrate] assistantWhatsapp and assistantWhatsappMessages ready.");
  process.exit(0);
}

main().catch((err) => {
  console.error("[whatsapp:migrate] failed", err);
  process.exit(1);
});
