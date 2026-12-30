// TELEGRAM'S BOT API, only what a person's bot needs. The token is part of every address, so no error thrown here
// carries an address or the error it came from.

const API = "https://api.telegram.org";
const TIMEOUT_MS = 30_000;
/** A file takes longer than a message. */
const FILE_TIMEOUT_MS = 120_000;
/** Telegram's own limit on what a bot may download. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
/** Longest wait a 429 may ask for before the send is given up. */
const MAX_RETRY_WAIT_S = 30;

/** BotFather's `123456789:AAH…`. */
export const BOT_TOKEN = /^\d{5,20}:[A-Za-z0-9_-]{30,64}$/;

export class TelegramError extends Error {
  constructor(
    /** Telegram's error_code, or 0 when it didn't answer. */
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface BotUser {
  readonly id: number;
  readonly username?: string;
  readonly first_name: string;
}

interface Answer {
  ok?: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(token: string, method: string, body: Record<string, unknown> | FormData): Promise<Answer> {
  const form = body instanceof FormData;
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      ...(form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      redirect: "error",
      signal: AbortSignal.timeout(form ? FILE_TIMEOUT_MS : TIMEOUT_MS),
    });
    return ((await res.json().catch(() => null)) as Answer | null) ?? { ok: false, error_code: res.status };
  } catch {
    throw new TelegramError(0, `${method}: Telegram did not answer`);
  }
}

/** Calls a method; a 429 is waited for once, as long as Telegram says. */
export async function callTelegram<T>(token: string, method: string, body: Record<string, unknown> | FormData = {}): Promise<T> {
  let answer = await post(token, method, body);
  const wait = answer.error_code === 429 ? (answer.parameters?.retry_after ?? 1) : null;
  if (wait !== null && wait <= MAX_RETRY_WAIT_S) {
    await pause(wait * 1000);
    answer = await post(token, method, body);
  }
  if (!answer.ok) throw new TelegramError(answer.error_code ?? 0, `${method}: ${(answer.description ?? "failed").slice(0, 200)}`);
  return answer.result as T;
}

/** A file somebody sent to the bot; null when it is over the limit. */
export async function downloadTelegramFile(token: string, fileId: string): Promise<{ bytes: Buffer; path: string } | null> {
  const file = await callTelegram<{ file_path?: string; file_size?: number }>(token, "getFile", { file_id: fileId });
  if (!file.file_path || (file.file_size ?? 0) > MAX_DOWNLOAD_BYTES) return null;
  try {
    const res = await fetch(`${API}/file/bot${token}/${file.file_path}`, { redirect: "error", signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
    if (!res.ok) throw new Error();
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.byteLength > MAX_DOWNLOAD_BYTES ? null : { bytes, path: file.file_path };
  } catch {
    throw new TelegramError(0, "the file could not be downloaded");
  }
}

const PHOTO = /\.(jpe?g|png|webp)$/i;

/** A file for the person: a picture is seen in the chat, anything else is a document (Claude Code's rule). A picture
 *  Telegram won't take as a photo (its size or shape) goes as a document. */
export async function sendTelegramFile(token: string, chatId: string, file: { filename: string; content: Buffer }): Promise<void> {
  const form = (field: string) => {
    const f = new FormData();
    f.append("chat_id", chatId);
    f.append(field, new Blob([new Uint8Array(file.content)]), file.filename);
    return f;
  };
  if (PHOTO.test(file.filename)) {
    try {
      await callTelegram(token, "sendPhoto", form("photo"));
      return;
    } catch (err) {
      if (!(err instanceof TelegramError) || err.code !== 400) throw err;
    }
  }
  await callTelegram(token, "sendDocument", form("document"));
}
