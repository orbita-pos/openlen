// A VOICE NOTE THAT CAME FROM ANOTHER APP (Telegram, WhatsApp), as its words; null when it can't be.
import { MAX_BYTES_DE_NOTA, modeloDeNotas } from "./modelo";
import { topeDeNotas } from "./tope";
import { transcribirNota } from "./transcribir";

export async function noteWords(bytes: Buffer, mime: string | undefined, locale: string): Promise<string | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || process.env.OPENLEN_VOZ?.trim() === "0" || bytes.byteLength > MAX_BYTES_DE_NOTA || !topeDeNotas.intentar()) return null;
  const r = await transcribirNota({ audio: new Blob([new Uint8Array(bytes)], { type: mime ?? "audio/ogg" }), idioma: locale, modelo: modeloDeNotas(), apiKey });
  if (!r.ok) console.error(`[voice] a note was not transcribed: ${r.status} ${r.motivo}`);
  return r.ok && r.texto ? r.texto : null;
}
