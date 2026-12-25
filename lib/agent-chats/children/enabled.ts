/** CHILD CHATS (spec local 2026-12-24-chats-hijos): `OPENLEN_CHILD_CHATS=0` takes the tool and its cards away. The
 *  children that exist go on being chats, and their results still come back. */
export function childChatsEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.OPENLEN_CHILD_CHATS?.trim() !== "0";
}
