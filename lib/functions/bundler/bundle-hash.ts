// lib/functions/bundler/bundle-hash.ts — a functions bundle's identity: what the
// engine and the deployment store compare. Its own file so that what only needs
// the hash (live-core.ts, when Stripe's live ids go into the bundle) doesn't load
// the bundler.

import { createHash } from "node:crypto";

export function bundleHash(
  files: Readonly<Record<string, string>>,
  wasm?: Readonly<Record<string, Uint8Array>>,
): string {
  const hash = createHash("sha256").update(
    JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))),
  );
  if (wasm) {
    const entries = Object.entries(wasm).sort(([a], [b]) => a.localeCompare(b));
    if (entries.length > 0) {
      for (const [name, bytes] of entries) {
        hash.update("\u0000wasm:").update(name).update("\u0000").update(bytes);
      }
    }
  }
  return hash.digest("hex");
}
