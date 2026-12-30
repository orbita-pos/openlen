// AN UPDATE FROM TELEGRAM, read: only a person's message in a private chat counts (groups are never answered). The names
// of files are the sender's text, cleaned as Claude Code does (`safeName`).

export interface TelegramFile {
  readonly kind: "photo" | "document" | "video" | "voice" | "audio" | "sticker";
  readonly fileId: string;
  readonly size?: number;
  readonly mime?: string;
  readonly name?: string;
  readonly seconds?: number;
}

export interface InboundMessage {
  readonly updateId: number;
  readonly sender: { readonly id: string; readonly name: string };
  readonly chatId: string;
  readonly text: string;
  readonly file: TelegramFile | null;
  /** Several pictures sent together arrive as one message each. */
  readonly album: boolean;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const safeName = (v: unknown): string | undefined => str(v)?.replace(/[<>[\]"\r\n;]/g, "_").slice(0, 120);

function fileOf(m: Raw): TelegramFile | null {
  const photos = Array.isArray(m.photo) ? m.photo : [];
  // The largest is the last one.
  const photo = obj(photos[photos.length - 1]);
  const picked: [TelegramFile["kind"], Raw | null][] = [
    ["photo", photo],
    // A GIF comes as an animation AND a document: it is a small MP4.
    ["video", obj(m.animation) ?? obj(m.video) ?? obj(m.video_note)],
    ["document", obj(m.document)],
    ["voice", obj(m.voice)],
    ["audio", obj(m.audio)],
    ["sticker", obj(m.sticker)],
  ];
  for (const [kind, raw] of picked) {
    const fileId = str(raw?.file_id);
    if (!raw || !fileId) continue;
    const [size, mime, name, seconds] = [num(raw.file_size), str(raw.mime_type), safeName(raw.file_name), num(raw.duration)];
    return { kind, fileId, ...(size !== undefined ? { size } : {}), ...(mime ? { mime } : {}), ...(name ? { name } : {}), ...(seconds !== undefined ? { seconds } : {}) };
  }
  return null;
}

/** Null: nothing for the assistant (a group, a bot, a message without words or files). */
export function readUpdate(update: unknown): InboundMessage | null {
  const u = obj(update);
  const m = obj(u?.message);
  const from = obj(m?.from);
  const chat = obj(m?.chat);
  const updateId = num(u?.update_id);
  const senderId = num(from?.id);
  const chatId = num(chat?.id);
  if (!m || updateId === undefined || senderId === undefined || chatId === undefined) return null;
  if (chat?.type !== "private" || from?.is_bot === true) return null;
  const text = (str(m.text) ?? str(m.caption) ?? "").trim();
  const file = fileOf(m);
  if (!text && !file) return null;
  const username = str(from?.username);
  const name = username ? `@${username}` : (safeName(from?.first_name) ?? String(senderId));
  return { updateId, sender: { id: String(senderId), name }, chatId: String(chatId), text, file, album: m.media_group_id !== undefined };
}
