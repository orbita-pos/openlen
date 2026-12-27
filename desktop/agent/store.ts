// WHAT WAS SAID, kept in this computer and nowhere else: a file with a line for each message, on the disk before the next call is
// made. If the app is closed in the middle, the chat goes on from there.
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { InlineImage, Message } from "@/lib/ai-gateway";
import type { CompactionMark } from "@/lib/agent/compaction/mark";

type Kept = Omit<Message, "images"> & { readonly pictures?: readonly string[] };
type Line =
  | { readonly v: 1 }
  /** A turn begins, with what the person said. Null: with something that isn't for the model. */
  | { readonly turn: Kept | null }
  /** One more of the turn's. */
  | { readonly m: Kept }
  /** What was being done: it only counts if nothing came after. */
  | { readonly doing: readonly Kept[] }
  | { readonly mark: Omit<CompactionMark, "messages"> & { readonly messages: readonly Kept[] } };

const TYPES: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
export const SESSION = /^[0-9a-f-]{36}$/;

export class Store {
  private readonly file: string;
  /** Before this turn, with what the person said in it. */
  private before: Message[] = [];
  private own: Message[] = [];
  private mark: CompactionMark | null = null;
  private doing: Message[] = [];

  private constructor(readonly folder: string) {
    this.file = join(folder, "chat.jsonl");
  }

  static create(home: string, id: string): Store {
    const store = new Store(join(home, id));
    mkdirSync(store.folder, { recursive: true });
    store.write([{ v: 1 }]);
    return store;
  }

  /** Null: there isn't one, or it can't be read. */
  static open(home: string, id: string): Store | null {
    if (!SESSION.test(id)) return null;
    const store = new Store(join(home, id));
    if (!existsSync(store.file)) return null;
    const bytes = readFileSync(store.file);
    let good = 0;
    while (good < bytes.length) {
      const end = bytes.indexOf(10, good);
      if (end === -1) break;
      try {
        store.take(JSON.parse(bytes.toString("utf8", good, end)) as Line);
      } catch {
        break;
      }
      good = end + 1;
    }
    if (good === 0) return null;
    // It was being written when all ended.
    if (good < bytes.length) truncateSync(store.file, good);
    return store;
  }

  /** The conversation as the model has it. */
  get messages(): Message[] {
    const said = this.mark ? [...this.mark.messages, ...this.own.slice(this.mark.fromTranscript)] : [...this.before, ...this.own];
    return [...said, ...this.doing];
  }

  begin(said: Message | null): Message[] {
    this.write([{ turn: said && this.freeze(said) }]);
    this.start(said);
    return this.messages;
  }

  /** All of the turn's so far: those that weren't kept yet are. */
  keep(own: readonly Message[]): void {
    const fresh = own.slice(this.own.length);
    if (fresh.length === 0) return;
    this.write(fresh.map((m) => ({ m: this.freeze(m) })));
    this.own.push(...fresh);
    this.doing = [];
  }

  /** Before something that can't be undone is done. */
  about(own: readonly Message[]): void {
    this.write([{ doing: own.slice(this.own.length).map((m) => this.freeze(m)) }]);
  }

  summarized(mark: CompactionMark, own: readonly Message[]): void {
    this.keep(own);
    this.write([{ mark: { ...mark, messages: mark.messages.map((m) => this.freeze(m)) } }]);
    this.mark = mark;
  }

  private start(said: Message | null): void {
    this.before = [...this.messages, ...(said ? [said] : [])];
    this.own = [];
    this.doing = [];
    this.mark = null;
  }

  private take(line: Line): void {
    if ("turn" in line) this.start(line.turn && this.thaw(line.turn));
    else if ("m" in line) {
      this.doing = [];
      this.own.push(this.thaw(line.m));
    } else if ("doing" in line) this.doing = line.doing.map((m) => this.thaw(m));
    else if ("mark" in line) this.mark = { ...line.mark, messages: line.mark.messages.map((m) => this.thaw(m)) };
  }

  private write(lines: readonly Line[]): void {
    const file = openSync(this.file, "a");
    try {
      const bytes = Buffer.from(lines.map((l) => `${JSON.stringify(l)}\n`).join(""));
      for (let at = 0; at < bytes.length; ) at += writeSync(file, bytes, at);
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
  }

  /** Its images go beside, once each. */
  private freeze({ images, ...m }: Message): Kept {
    if (!images?.length) return m;
    const pictures = images.map(({ mimeType, dataBase64 }) => {
      const name = `${createHash("sha256").update(dataBase64).digest("hex").slice(0, 32)}.${TYPES[mimeType] ?? "png"}`;
      const at = join(this.folder, "images", name);
      if (!existsSync(at)) {
        mkdirSync(join(this.folder, "images"), { recursive: true });
        writeFileSync(at, Buffer.from(dataBase64, "base64"), { flush: true });
      }
      return name;
    });
    return { ...m, pictures };
  }

  private thaw({ pictures, ...m }: Kept): Message {
    if (!pictures?.length) return m;
    const images = pictures.flatMap((name): InlineImage[] => {
      const mimeType = Object.keys(TYPES).find((t) => name.endsWith(`.${TYPES[t]}`));
      try {
        return mimeType && /^[0-9a-f]{32}\.\w+$/.test(name) ? [{ mimeType, dataBase64: readFileSync(join(this.folder, "images", name)).toString("base64") }] : [];
      } catch {
        return [];
      }
    });
    return images.length > 0 ? { ...m, images } : m;
  }
}
