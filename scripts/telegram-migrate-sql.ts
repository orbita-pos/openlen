// The SQL of `npm run telegram:migrate`, apart so the PGlite tests create the very same tables
// (lib/telegram/*.pglite.test.ts). Keep in step with lib/db/schema.ts (`assistantTelegram`, `assistantTelegramMessages`).
export const CREATE_TELEGRAM: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "assistantTelegram" (
    "assistantId" text PRIMARY KEY REFERENCES "assistants"("id") ON DELETE CASCADE,
    "botId" text NOT NULL UNIQUE,
    "botUsername" text NOT NULL,
    "token" text NOT NULL,
    "hookKey" text NOT NULL UNIQUE,
    "hookSecretHash" text NOT NULL,
    "locale" text NOT NULL,
    "pending" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "allowedId" text,
    "allowedName" text,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE TABLE IF NOT EXISTS "assistantTelegramMessages" (
    "id" text PRIMARY KEY,
    "assistantId" text NOT NULL REFERENCES "assistantTelegram"("assistantId") ON DELETE CASCADE,
    "updateId" bigint NOT NULL,
    "chatId" text NOT NULL,
    "text" text NOT NULL,
    "file" jsonb,
    "turnId" text,
    "reply" text,
    "sentParts" integer NOT NULL DEFAULT 0,
    "doneAt" timestamp with time zone,
    "createdAt" timestamp with time zone NOT NULL DEFAULT now()
  );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "assistantTelegramMessages_update_uq" ON "assistantTelegramMessages" ("assistantId", "updateId");`,
];
