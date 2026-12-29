// The SQL of `npm run whatsapp:migrate`, apart so the PGlite tests create the very same tables
// (lib/whatsapp/*.pglite.test.ts). Keep in step with lib/db/schema.ts (`assistantWhatsapp…`).
export const CREATE_WHATSAPP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "assistantWhatsapp" (
    "assistantId" text PRIMARY KEY REFERENCES "assistants"("id") ON DELETE CASCADE,
    "customerId" text NOT NULL,
    "numberId" text UNIQUE,
    "number" text,
    "hookKey" text NOT NULL UNIQUE,
    "hookSecret" text NOT NULL,
    "locale" text NOT NULL,
    "connectedAt" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE TABLE IF NOT EXISTS "assistantWhatsappChats" (
    "id" text PRIMARY KEY,
    "assistantId" text NOT NULL REFERENCES "assistantWhatsapp"("assistantId") ON DELETE CASCADE,
    "visitorId" text NOT NULL,
    "phone" text,
    "userId" text,
    "name" text,
    "lastInboundAt" timestamp with time zone,
    "ownerAt" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "assistantWhatsappChats_visitor_uq" ON "assistantWhatsappChats" ("assistantId", "visitorId");`,
  `CREATE TABLE IF NOT EXISTS "assistantWhatsappMessages" (
    "id" text PRIMARY KEY,
    "chatId" text NOT NULL REFERENCES "assistantWhatsappChats"("id") ON DELETE CASCADE,
    "waId" text NOT NULL,
    "text" text NOT NULL,
    "audioId" text,
    "at" timestamp with time zone NOT NULL,
    "turnId" text,
    "reply" text,
    "sentParts" integer NOT NULL DEFAULT 0,
    "doneAt" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "assistantWhatsappMessages_wa_uq" ON "assistantWhatsappMessages" ("chatId", "waId");`,
];
