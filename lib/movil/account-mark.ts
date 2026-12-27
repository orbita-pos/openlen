import { createHash } from "node:crypto";

/** Which account it is, for Len Desktop to tell one from another without learning whose it is. */
export const accountMark = (userId: string): string => createHash("sha256").update(`openlen-local:${userId}`).digest("hex").slice(0, 32);
