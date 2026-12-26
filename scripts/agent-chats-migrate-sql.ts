// The SQL of `npm run agent-chats:migrate`, apart so the PGlite tests create the very same table
// (lib/agent-chats/*.pglite.test.ts). Keep in step with lib/db/schema.ts (`agentChats` and the columns below).
// Spec local 2026-11-28-varios-chats-como-claude-code. Additive and idempotent.
export const CREATE_AGENT_CHATS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "agentChats" (
    "id" text PRIMARY KEY,
    "projectId" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
    "assistantId" text,
    "title" text NOT NULL DEFAULT '',
    "customTitle" text,
    "titleAttempts" integer NOT NULL DEFAULT 0,
    "createdBy" text,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
    "lastActiveAt" timestamp with time zone NOT NULL DEFAULT now(),
    "lastPersonAt" timestamp with time zone,
    "deletedAt" timestamp with time zone
  );`,
  `CREATE INDEX IF NOT EXISTS "agentChats_owner_idx" ON "agentChats" ("projectId", "assistantId", "lastActiveAt");`,
  // A scheduled task's run: kept under its task, out of the chats list until a person writes in it.
  `ALTER TABLE "agentChats" ADD COLUMN IF NOT EXISTS "scheduledTaskId" text;`,
  // Child chats (spec local 2026-12-24-chats-hijos): who opened it, the mode it runs in, what it is doing.
  `ALTER TABLE "agentChats" ADD COLUMN IF NOT EXISTS "parentChatId" text;`,
  `ALTER TABLE "agentChats" ADD COLUMN IF NOT EXISTS "mode" text;`,
  `ALTER TABLE "agentChats" ADD COLUMN IF NOT EXISTS "childState" text;`,
  `ALTER TABLE "agentChats" ADD COLUMN IF NOT EXISTS "childWakes" integer NOT NULL DEFAULT 0;`,
  `CREATE INDEX IF NOT EXISTS "agentChats_parent_idx" ON "agentChats" ("parentChatId");`,
];

/** The chat each server-started thing was born in. `IF EXISTS`: a box without one of these tables skips it. */
export const CONVERSATION_COLUMNS: readonly string[] = [
  `ALTER TABLE IF EXISTS "scheduledTasks" ADD COLUMN IF NOT EXISTS "conversationId" text;`,
  `ALTER TABLE IF EXISTS "eventTasks" ADD COLUMN IF NOT EXISTS "conversationId" text;`,
  `ALTER TABLE IF EXISTS "agentLenMessages" ADD COLUMN IF NOT EXISTS "fromConversationId" text;`,
];

/** Paso 2b (spec local 2026-12-09-paso-2b-chats-entre-sesiones): durable mailbox between independent `agentChats`. */
export const CREATE_CHAT_PEER_MESSAGES: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "chatPeerMessages" (
    "id" text PRIMARY KEY,
    "fromProjectId" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
    "toProjectId" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
    "fromChatId" text NOT NULL REFERENCES "agentChats"("id") ON DELETE CASCADE,
    "toChatId" text NOT NULL REFERENCES "agentChats"("id") ON DELETE CASCADE,
    "senderUserId" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "text" text NOT NULL,
    "summary" text,
    "ownerWords" text,
    "priority" text NOT NULL DEFAULT 'now',
    "hopChain" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "status" text NOT NULL DEFAULT 'pending',
    "heldReason" text,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
    "deliveringAt" timestamp with time zone,
    "deliveredAt" timestamp with time zone,
    "readByRow" text
  );`,
  `CREATE INDEX IF NOT EXISTS "chatPeerMessages_to_status_idx" ON "chatPeerMessages" ("toChatId", "status", "createdAt");`,
  `CREATE INDEX IF NOT EXISTS "chatPeerMessages_pair_idx" ON "chatPeerMessages" ("fromChatId", "toChatId", "createdAt");`,
  `CREATE INDEX IF NOT EXISTS "chatPeerMessages_status_idx" ON "chatPeerMessages" ("status");`,
  `CREATE INDEX IF NOT EXISTS "chatPeerMessages_readByRow_idx" ON "chatPeerMessages" ("readByRow");`,
  `ALTER TABLE "chatPeerMessages" ADD COLUMN IF NOT EXISTS "kind" text NOT NULL DEFAULT 'message';`,
  `ALTER TABLE "chatPeerMessages" ADD COLUMN IF NOT EXISTS "wakes" boolean NOT NULL DEFAULT false;`,
];

/** The card where Len proposes a chat (spec local 2026-12-24-chats-hijos, §5.1). */
export const CREATE_CHAT_PROPOSALS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "chatProposals" (
    "id" text PRIMARY KEY,
    "projectId" text NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
    "chatId" text NOT NULL REFERENCES "agentChats"("id") ON DELETE CASCADE,
    "chatRowId" text NOT NULL,
    "personId" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "title" text NOT NULL,
    "message" text NOT NULL,
    "background" text NOT NULL,
    "model" text,
    "state" text NOT NULL DEFAULT 'proposed',
    "openedChatId" text,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now(),
    "updatedAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE INDEX IF NOT EXISTS "chatProposals_chat_idx" ON "chatProposals" ("chatId", "createdAt");`,
];
