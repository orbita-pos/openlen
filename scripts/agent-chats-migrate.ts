// SEVERAL CHATS PER LEN AND PER AGENT (spec local 2026-11-28-varios-chats-como-claude-code): the table `agentChats`,
// the chat each server-started thing was born in, and the backfill that turns every existing chat into one.
// Additive and idempotent; run it again after the deploy to sweep rows an old tab wrote with no chat.
//
// 🔴 MANDATORY in the same deploy as the code: without it, every turn fails to find its chat.
//
// Run: npm run agent-chats:migrate

import { sql } from "drizzle-orm";

import { db } from "../lib/db";
import { backfillAgentChats } from "../lib/agent-chats/backfill";
import { CONVERSATION_COLUMNS, CREATE_AGENT_CHATS, CREATE_CHAT_PEER_MESSAGES, CREATE_CHAT_PROPOSALS } from "./agent-chats-migrate-sql";

async function main() {
  for (const statement of [...CREATE_AGENT_CHATS, ...CONVERSATION_COLUMNS, ...CREATE_CHAT_PEER_MESSAGES, ...CREATE_CHAT_PROPOSALS]) {
    await db.execute(sql.raw(statement));
  }
  const r = await backfillAgentChats();
  console.log(`[agent-chats:migrate] agentChats & chatPeerMessages ready; ${r.created} chats created, ${r.rowsMoved} rows moved.`);
  process.exit(0);
}

main().catch((err) => {
  console.error("[agent-chats:migrate] failed", err);
  process.exit(1);
});
