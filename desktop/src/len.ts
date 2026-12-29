import { Channel, invoke } from "@tauri-apps/api/core";
import type { HostDrop } from "@/components/workspace-v2/chat/chat-host";
import type { LocalFiles } from "@/components/workspace-v2/chat/runtime/types";
import { dropsOf } from "./files";

/** `len.rs`'s other half: Len works on OpenLen's server, and this window's requests go there through the app. */

export type SignedIn = "in" | "out" | "waiting" | "failed";

export interface LenLink {
  onState(told: (state: SignedIn) => void): () => void;
  signIn(locale: string): Promise<void>;
  cancel(): Promise<void>;
  signOut(): Promise<void>;
  /** A page of OpenLen's, in the person's browser. */
  open(path: string): Promise<void>;
  /** Any web page, in the person's browser. */
  outside(url: string): Promise<void>;
  /** Hears what is dropped on the window. */
  onDrops?(hears: (now: HostDrop) => void): () => void;
}

type Said = { kind: "head"; status: number; headers: [string, string][] } | { kind: "end"; ok: boolean };

let last = 0;

function base64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** `fetch` for the paths of OpenLen's the shared chat asks for. The key is added outside, where this page can't see it. */
export async function askLen(path: string, init?: RequestInit): Promise<Response> {
  const { signal, ...rest } = init ?? {};
  const request = new Request(new URL(path, "https://openlen.com"), rest);
  const body = base64(new Uint8Array(await request.arrayBuffer()));
  signal?.throwIfAborted();
  const id = ++last;
  const stop = () => void invoke("stop_len", { id }).catch(() => {});
  return new Promise<Response>((resolve, reject) => {
    let out: ReadableStreamDefaultController<Uint8Array> | undefined;
    let over = false;
    const finish = (error?: unknown) => {
      if (over) return;
      over = true;
      signal?.removeEventListener("abort", abort);
      if (!error) return out?.close();
      out?.error(error);
      reject(error);
    };
    const abort = () => {
      stop();
      finish(signal!.reason);
    };
    signal?.addEventListener("abort", abort);
    const answer = new Channel<ArrayBuffer | Said>();
    answer.onmessage = (piece) => {
      if (over) return;
      if (!("kind" in piece)) return out?.enqueue(new Uint8Array(piece));
      if (piece.kind === "end") return finish(piece.ok ? undefined : new TypeError("Failed to fetch"));
      const { status, headers } = piece;
      if (status === 401 && /^\/api\/(projects|agent)$/.test(path)) void invoke("forget_len").catch(() => {});
      const stream = new ReadableStream<Uint8Array>({
        start: (controller) => { out = controller; },
        cancel: () => { over = true; stop(); },
      });
      const empty = status === 204 || status === 205 || status === 304;
      resolve(new Response(empty ? null : stream, { status, headers }));
    };
    invoke("ask_len", { id, method: request.method, path, headers: [...request.headers], body, answer }).catch(finish);
  });
}

/** The list of OpenLen's own photos: on the web a file of the site's, here one of the app's. */
const PHOTOS = "/openlen-images/manifest.json";
const photos = async () => Response.json((await import("../../public/openlen-images/manifest.json")).default);

/** Only what the shared chat asks of its own server changes road. */
export function bridgeFetch(real: typeof fetch): typeof fetch {
  return (input, init) => (input === PHOTOS ? photos() : typeof input === "string" && input.startsWith("/api/") ? askLen(input, init) : real(input, init));
}

const logos = new Map<string, Promise<string | null>>();
/** The logo of a site Len looked at: an <img> can't go through the app. Asked once while it is open, unless it failed on the way. */
export function logoOf(site: string): Promise<string | null> {
  const known = logos.get(site);
  if (known) return known;
  const asked = askLen(`/api/site-logo?host=${encodeURIComponent(site)}`)
    .then(async (r) => {
      if (r.ok) return URL.createObjectURL(await r.blob());
      if (r.status !== 404) logos.delete(site);
      return null;
    })
    .catch(() => {
      logos.delete(site);
      return null;
    });
  logos.set(site, asked);
  return asked;
}

export function createLen(files?: Pick<LocalFiles, "onDrag">): LenLink {
  let state: SignedIn | null = null;
  const hears = new Set<(state: SignedIn) => void>();
  return {
    onState(told) {
      hears.add(told);
      if (state) told(state);
      else if (hears.size === 1) {
        const states = new Channel<SignedIn>();
        states.onmessage = (now) => {
          state = now;
          for (const hear of hears) hear(now);
        };
        void invoke("watch_len", { states }).catch(() => {});
      }
      return () => void hears.delete(told);
    },
    signIn: (locale) => invoke("sign_in_len", { locale }),
    cancel: () => invoke("cancel_len"),
    signOut: () => invoke("sign_out_len"),
    open: (path) => invoke("open_len", { path }),
    outside: (url) => invoke("open_outside", { url }),
    ...(files ? { onDrops: dropsOf(files) } : {}),
  };
}
