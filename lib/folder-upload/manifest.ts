// What a folder's upload put in its project (spec local 2026-12-26-carpeta-a-openlen, §5): each file's hash on the
// person's computer and as it was kept here. With it, the next upload knows which side changed what: a file changed on
// one side is taken from that side, one changed on both is asked about, and one made in OpenLen is never touched.
import { createHash } from "node:crypto";

import { parsePointer } from "@/lib/files/blob-pointer";

export const UPLOAD_PATH = "/.openlen/upload.json";

export interface UploadManifest {
  readonly v: 1;
  /** The one that made it: the same one again changes nothing. */
  readonly request: string;
  /** What it brought: the same request with something else in it is another upload. */
  readonly mark?: string;
  readonly at: string;
  readonly files: Readonly<Record<string, { readonly raw: string; readonly stored: string }>>;
}

const HASH = /^[0-9a-f]{64}$/;

export const sha256 = (bytes: Uint8Array | string): string => createHash("sha256").update(bytes).digest("hex");
/** A binary is kept as a pointer, which carries it. */
export const hashOf = (content: string): string => parsePointer(content)?.sha256 ?? sha256(content);

export const markOf = (raw: Readonly<Record<string, string>>, out: string): string =>
  sha256(JSON.stringify([out, Object.entries(raw).sort(([a], [b]) => (a < b ? -1 : 1))]));

export function readManifest(files: Readonly<Record<string, string>>): UploadManifest | null {
  try {
    const m = JSON.parse(files[UPLOAD_PATH] ?? "null") as UploadManifest | null;
    if (m?.v !== 1 || typeof m.request !== "string" || !m.files || typeof m.files !== "object") return null;
    return Object.values(m.files).every((f) => HASH.test(f?.raw) && HASH.test(f?.stored)) ? m : null;
  } catch {
    return null;
  }
}

export interface UploadPlan {
  readonly added: string[];
  readonly changed: string[];
  readonly gone: string[];
  /** Changed on both sides: none of these is written without the person's word. */
  readonly clash: string[];
  /** Changed in OpenLen only: they stay as they are there. */
  readonly kept: string[];
}

/** `now`: the project's files, by hash. `next`: the folder's. */
export function planUpload(m: UploadManifest | null, now: Readonly<Record<string, string>>, next: Readonly<Record<string, string>>): UploadPlan {
  const plan: UploadPlan = { added: [], changed: [], gone: [], clash: [], kept: [] };
  const known = m?.files ?? {};
  const at = (files: Readonly<Record<string, string>>, path: string) => (Object.hasOwn(files, path) ? files[path]! : null);
  for (const path of [...new Set([...Object.keys(next), ...Object.keys(known)])].sort()) {
    const was = Object.hasOwn(known, path) ? known[path]! : null;
    const [here, there] = [at(now, path), at(next, path)];
    if (here === there) continue;
    const folderMoved = there !== (was?.raw ?? null);
    const openlenMoved = here !== (was?.stored ?? null);
    if (folderMoved && openlenMoved) plan.clash.push(path);
    else if (openlenMoved) plan.kept.push(path);
    else if (!folderMoved) continue;
    else if (there === null) plan.gone.push(path);
    else (here === null ? plan.added : plan.changed).push(path);
  }
  return plan;
}
