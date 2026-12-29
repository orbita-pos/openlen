// WHAT THE PERSON SENDS BESIDES WORDS, into the same places the chat's «+» puts it (app/api/upload): a picture the model
// sees, a document it reads, a video by its address, a voice note as its words. What can't arrive is told to the model.
import "server-only";

import { randomBytes } from "node:crypto";

import { ATTACHMENT_KINDS, VIDEO_KINDS, bytesLookLike, kindFromName, videoKindFromMime, videoKindFromName, type AttachedKind } from "@/lib/projects/chat-files";
import { getStorage } from "@/lib/storage";
import { MAX_BYTES_DE_NOTA, modeloDeNotas } from "@/lib/voz/modelo";
import { topeDeNotas } from "@/lib/voz/tope";
import { transcribirNota } from "@/lib/voz/transcribir";

import { MAX_DOWNLOAD_BYTES, downloadTelegramFile } from "./api";
import type { TelegramFile } from "./inbound";

/** The largest picture the model is given (lib/agent/fotos-de-la-conversacion.ts). */
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

export type Arrived =
  | { readonly as: "photo"; readonly url: string }
  | { readonly as: "file"; readonly url: string; readonly name: string; readonly size: number }
  | { readonly as: "words"; readonly text: string }
  /** What it was and why it didn't arrive, for the model. */
  | { readonly as: "missing"; readonly note: string };

function pictureType(bytes: Buffer): { ext: string; mime: string } | null {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { ext: "jpg", mime: "image/jpeg" };
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return { ext: "png", mime: "image/png" };
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
  if (bytes.toString("latin1", 0, 4) === "GIF8") return { ext: "gif", mime: "image/gif" };
  return null;
}

/** What it is called when it has no name. */
const label = (f: TelegramFile) => (f.name ? `${f.kind} "${f.name}"` : f.kind);

async function keep(projectId: string, ext: string, contentType: string, body: Buffer): Promise<string> {
  const { url } = await getStorage().upload({ key: `uploads/${projectId}/${randomBytes(8).toString("hex")}.${ext}`, contentType, body });
  return url;
}

async function words(bytes: Buffer, mime: string | undefined, locale: string): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || process.env.OPENLEN_VOZ?.trim() === "0" || bytes.byteLength > MAX_BYTES_DE_NOTA || !topeDeNotas.intentar()) return null;
  const r = await transcribirNota({ audio: new Blob([new Uint8Array(bytes)], { type: mime ?? "audio/ogg" }), idioma: locale, modelo: modeloDeNotas(), apiKey });
  if (!r.ok) console.error(`[telegram] voice note not transcribed: ${r.status} ${r.motivo}`);
  return r.ok && r.texto ? r.texto : null;
}

export async function bringFile(token: string, projectId: string, locale: string, file: TelegramFile): Promise<Arrived> {
  const missing = (why: string): Arrived => ({ as: "missing", note: `${label(file)}: ${why}` });
  if (file.kind === "sticker") return missing("a sticker, not shown to you");
  if ((file.size ?? 0) > MAX_DOWNLOAD_BYTES) return missing("over 20 MB, more than Telegram lets a bot download");
  const got = await downloadTelegramFile(token, file.fileId).catch(() => undefined);
  if (got === null) return missing("over 20 MB, more than Telegram lets a bot download");
  if (!got) return missing("it could not be downloaded from Telegram");
  const { bytes, path } = got;

  if (file.kind === "voice") {
    const text = await words(bytes, file.mime, locale);
    return text ? { as: "words", text } : missing("it could not be turned into text; ask them to write it");
  }
  if (file.kind === "photo" || file.mime?.startsWith("image/")) {
    const type = pictureType(bytes);
    if (!type) return missing("not a picture you can see (JPEG, PNG, WebP and GIF are)");
    if (bytes.byteLength > MAX_PHOTO_BYTES) return missing("a picture over 4 MB; ask them to send it as a photo, not as a file");
    return { as: "photo", url: await keep(projectId, type.ext, type.mime, bytes) };
  }
  const video = videoKindFromMime(file.mime ?? "") ?? videoKindFromName(file.name ?? path);
  if (video) {
    const url = await keep(projectId, video, VIDEO_KINDS[video].mime, bytes);
    return { as: "file", url, name: file.name ?? `video.${video}`, size: bytes.byteLength };
  }
  const kind: AttachedKind | null = file.mime === "application/pdf" ? "pdf" : kindFromName(file.name ?? path);
  if (!kind || !bytesLookLike(kind, bytes)) return missing("a kind of file you can't open (PDF, Word, Excel, PowerPoint and CSV are)");
  const url = await keep(projectId, kind, ATTACHMENT_KINDS[kind].mime, bytes);
  return { as: "file", url, name: file.name ?? `document.${kind}`, size: bytes.byteLength };
}
