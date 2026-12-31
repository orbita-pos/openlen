// The SQL of the free Len's tables, apart so the PGlite test creates the very same ones
// (lib/agent/free-len/store.pglite.test.ts). Keep in step with lib/db/schema.ts (`freeLenUsage`, `freeLenDays`).
export const CREATE_FREE_LEN: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "freeLenUsage" (
    "userId" text PRIMARY KEY,
    "windowStartedAt" timestamptz NOT NULL,
    "windowMicroUsd" bigint NOT NULL DEFAULT 0,
    "weekStartedAt" timestamptz NOT NULL,
    "weekMicroUsd" bigint NOT NULL DEFAULT 0,
    "runningTurnId" text,
    CONSTRAINT "freeLenUsage_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
  );`,
  `CREATE INDEX IF NOT EXISTS "freeLenUsage_runningTurnId_idx" ON "freeLenUsage" ("runningTurnId");`,
  `CREATE TABLE IF NOT EXISTS "freeLenDays" (
    "day" text PRIMARY KEY,
    "microUsd" bigint NOT NULL DEFAULT 0
  );`,
];
