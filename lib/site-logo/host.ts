// Which hosts a logo may be asked for: a public DNS name, never an address or a name of this network. The IP it resolves
// to is checked apart, at the connection (`fetch.ts`).

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** Names that never live on the public internet. */
const RESERVED = new Set(["localhost", "local", "internal", "test", "example", "invalid", "onion", "arpa", "lan", "home", "corp", "intranet"]);

/** The host in lower case, or null if it isn't a public DNS name. */
export function publicHost(raw: string | null): string | null {
  if (!raw || raw.length > 253) return null;
  const host = raw.toLowerCase();
  const labels = host.split(".");
  const tld = labels.at(-1)!;
  if (labels.length < 2 || !TLD.test(tld) || RESERVED.has(tld)) return null;
  return labels.every((l) => LABEL.test(l)) ? host : null;
}
