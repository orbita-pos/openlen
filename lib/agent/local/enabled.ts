// LEN IN A FOLDER OF THE PERSON'S COMPUTER (spec local 2026-12-26-len-en-local-design): the switch. Off unless
// OPENLEN_LOCAL_LEN=1, or for the people in OPENLEN_LOCAL_LEN_ONLY_USERS; OPENLEN_LOCAL_LEN=0 turns it off for them too.
type Env = Readonly<Record<string, string | undefined>>;

export function localLenEnabled(userId: string, env: Env = process.env): boolean {
  const on = env.OPENLEN_LOCAL_LEN?.trim();
  if (on === "0") return false;
  if (on === "1") return true;
  return (env.OPENLEN_LOCAL_LEN_ONLY_USERS ?? "").split(",").some((id) => id.trim() !== "" && id.trim() === userId);
}
