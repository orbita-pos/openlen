// How a site's logo is fetched: by our server, so the site never sees the person's browser. The address comes from a page
// Len read, so it is untrusted: https on 443 only, each hop of a redirect checked again, only a public IPv4 and pinned to
// it (`decidePublicEgress`), no cookies, and the answer read through a byte cap.
//
// Not `sendPinned` (lib/mcp-connectors/fetch.ts): it builds a `Response` inside the event, which throws on a status over
// 599 — and LinkedIn answers 999.
import https from "node:https";
import type { LookupFunction } from "node:net";

import { decidePublicEgress } from "@/lib/security/egress-proxy";

import { publicHost } from "./host";

const MAX_REDIRECTS = 3;
const USER_AGENT = "Mozilla/5.0 (compatible; OpenLenBot/1.0)";

export type Lookup = Parameters<typeof decidePublicEgress>[2];
/** Over the cap: `cut` keeps what fits (a page's head is at the top), `refuse` gives up (half an image is no image). */
export type OverCap = "cut" | "refuse";

export interface PinnedGet {
  readonly url: URL;
  /** The IPv4 the host resolved to: the only place this request may connect. */
  readonly address: string;
  readonly accept: string;
  readonly maxBytes: number;
  readonly over: OverCap;
  readonly signal: AbortSignal;
}

export interface PinnedAnswer {
  readonly status: number;
  readonly location?: string;
  /** Null when it was over the cap, or wasn't read (a redirect, an error). */
  readonly body: Buffer | null;
}

export type Send = (r: PinnedGet) => Promise<PinnedAnswer>;

export async function readCapped(chunks: AsyncIterable<Uint8Array>, maxBytes: number, over: OverCap): Promise<Buffer | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const c of chunks) {
    if (size + c.byteLength > maxBytes) {
      if (over === "refuse") return null;
      parts.push(c.subarray(0, maxBytes - size));
      break;
    }
    size += c.byteLength;
    parts.push(c);
  }
  return Buffer.concat(parts);
}

/** The real network: one GET to the pinned address, on a connection of its own. */
const sendOverTls: Send = (r) =>
  new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_host, options, callback) => {
      if (options.all) (callback as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: r.address, family: 4 }]);
      else callback(null, r.address, 4);
    };
    const req = https.get(
      {
        hostname: r.url.hostname,
        servername: r.url.hostname,
        port: 443,
        path: `${r.url.pathname}${r.url.search}`,
        headers: { accept: r.accept, "accept-encoding": "identity", "user-agent": USER_AGENT },
        lookup,
        agent: false,
        signal: r.signal,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status !== 200 || (res.headers["content-encoding"] ?? "identity") !== "identity") {
          req.destroy();
          resolve({ status, location: res.headers.location, body: null });
          return;
        }
        readCapped(res, r.maxBytes, r.over)
          .then((body) => resolve({ status, body }), reject)
          .finally(() => req.destroy());
      },
    );
    req.on("error", reject);
  });

export interface Fetched {
  /** Where it ended, after the redirects. */
  readonly url: URL;
  readonly body: Buffer;
}

export interface Network {
  readonly lookup?: Lookup;
  readonly send?: Send;
}

/** `p`, or null once the signal fires: a DNS lookup can't be aborted. */
function within<T>(p: Promise<T>, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const stop = () => resolve(null);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** A public https address read to the end of its redirects, or null: refused, missing or too slow are the same here. */
export async function fetchPublic(start: URL, o: Omit<PinnedGet, "url" | "address">, net: Network = {}): Promise<Fetched | null> {
  const send = net.send ?? sendOverTls;
  let url = start;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.protocol !== "https:" || url.port || url.username || url.password || !publicHost(url.hostname)) return null;
      const egress = await within(decidePublicEgress(url.hostname, 443, net.lookup), o.signal);
      if (!egress?.ok) return null;
      const answer = await within(send({ url, address: egress.address, ...o }), o.signal);
      if (!answer) return null;
      if (answer.status >= 300 && answer.status < 400 && answer.location) {
        url = new URL(answer.location, url);
        continue;
      }
      return answer.status === 200 && answer.body ? { url, body: answer.body } : null;
    }
  } catch {
    // A refused connection, a bad certificate, a broken Location.
  }
  return null;
}
