// A FILE'S BYTES AS TEXT, and back with the same marks and the same encoding it had.
export type Encoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be" | "windows-1252";
export interface Text {
  readonly text: string;
  readonly encoding: Encoding;
}

const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const western = new TextDecoder("windows-1252");
let backwards: Map<string, number> | null = null;

const swapped = (bytes: Buffer): Buffer => Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16();

/** Null: it isn't text. */
export function decode(bytes: Buffer): Text | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe && bytes.length % 2 === 0) return { text: bytes.toString("utf16le", 2), encoding: "utf16le" };
  if (bytes[0] === 0xfe && bytes[1] === 0xff && bytes.length % 2 === 0) return { text: swapped(bytes).toString("utf16le", 2), encoding: "utf16be" };
  if (bytes.subarray(0, 8000).includes(0)) return null;
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    return { text: strict.decode(bom ? bytes.subarray(3) : bytes), encoding: bom ? "utf8-bom" : "utf8" };
  } catch {
    // What Windows wrote before UTF-8. With control characters it is something else.
    return /[\x00-\x08\x0e-\x1f]/.test(bytes.toString("latin1")) ? null : { text: western.decode(bytes), encoding: "windows-1252" };
  }
}

/** Null: it has a character that encoding has no place for. */
export function encode({ text, encoding }: Text): Buffer | null {
  if (encoding === "utf8") return Buffer.from(text);
  if (encoding === "utf8-bom") return Buffer.from(`\uFEFF${text}`);
  if (encoding === "utf16le") return Buffer.from(`\uFEFF${text}`, "utf16le");
  if (encoding === "utf16be") return swapped(Buffer.from(`\uFEFF${text}`, "utf16le"));
  backwards ??= new Map(Array.from({ length: 256 }, (_, byte) => [western.decode(Uint8Array.of(byte)), byte]));
  const bytes = Array.from(text, (c) => backwards!.get(c));
  return bytes.includes(undefined) ? null : Buffer.from(bytes as number[]);
}
