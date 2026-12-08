// A page's icons, from its HTML, and what an image really is, from its first bytes.

const WANTED = 64;

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? "").trim().replace(/&amp;/gi, "&") : null;
};

/** The side a <link> declares; an apple-touch-icon without one is 180. Null if unknown. */
function sideOf(tag: string, rel: readonly string[]): number | null {
  const sides = [...(attr(tag, "sizes") ?? "").matchAll(/(\d{1,4})x\d{1,4}/gi)].map((m) => Number(m[1]));
  if (sides.length) return Math.max(...sides);
  return rel.includes("icon") ? null : 180;
}

/** Best first: at least 32 px and near what the chat paints, then the ones that don't say, then the small ones. */
function rank(side: number | null): number {
  if (side === null) return 10_000;
  return side >= 32 ? Math.abs(side - WANTED) : 20_000 - side;
}

/** The raster icons a page declares, best first. */
export function iconCandidates(html: string, pageUrl: URL): URL[] {
  const found: { url: URL; rank: number }[] = [];
  let base = pageUrl;
  const baseTag = /<base\s[^>]{1,2000}>/i.exec(html);
  try {
    const href = baseTag && attr(baseTag[0], "href");
    if (href) base = new URL(href, pageUrl);
  } catch {
    // A broken <base> counts for nothing.
  }
  for (const [tag] of html.matchAll(/<link\s[^>]{1,4000}>/gi)) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.some((r) => r === "icon" || r === "apple-touch-icon" || r === "apple-touch-icon-precomposed")) continue;
    const href = attr(tag, "href");
    if (!href || /svg/i.test(attr(tag, "type") ?? "")) continue;
    try {
      const url = new URL(href, base);
      if (url.protocol === "https:" && !/\.svg$/i.test(url.pathname)) found.push({ url, rank: rank(sideOf(tag, rel)) });
    } catch {
      // Not an address.
    }
  }
  found.sort((a, b) => a.rank - b.rank);
  return [...new Map(found.map((f) => [f.url.href, f.url])).values()];
}

export type LogoType = "image/png" | "image/x-icon" | "image/jpeg" | "image/webp" | "image/gif";

/** By its first bytes, never by its header. Null for anything else: SVG too, which is a document that can run code. */
export function imageType(b: Buffer): LogoType | null {
  if (b.length < 16) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.readUInt32BE(0) === 0x00000100 && b.readUInt16LE(4) > 0) return "image/x-icon";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  const ascii = b.toString("latin1", 0, 12);
  if (ascii.startsWith("RIFF") && ascii.endsWith("WEBP")) return "image/webp";
  return /^GIF8[79]a/.test(ascii) ? "image/gif" : null;
}
