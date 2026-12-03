// KILL SWITCH AND CONFIGURATION FOR `search_places` (spec local 2026-12-02-mapas-y-lugares-en-el-chat-design.md, §4.1).
// Off when `OPENLEN_PLACES=0` or `SERPER_API_KEY` is absent — leaving Len's catalog byte-for-byte unchanged.

type Env = Readonly<Record<string, string | undefined>>;

export function placesEnabled(env: Env = process.env): boolean {
  if (env.OPENLEN_PLACES === "0") return false;
  return Boolean(env.SERPER_API_KEY?.trim());
}
