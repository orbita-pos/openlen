// @vitest-environment node
//
// A site's logo: which hosts, which addresses, which images, and how often it is fetched. DNS and the network are injected.
import { describe, expect, it } from "vitest";

import { fetchPublic, readCapped, type PinnedAnswer, type PinnedGet } from "./fetch";
import { publicHost } from "./host";
import { iconCandidates, imageType } from "./icon";
import { createSiteLogos } from "./logos";

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);
const ICO = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0]), Buffer.alloc(16)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>');

const dns = (map: Record<string, string> = {}) => async (host: string) => [{ address: map[host] ?? "93.184.216.34", family: 4 }];

/** A network of addresses: what each answers, and what was asked. */
function web(pages: Record<string, Buffer | string | PinnedAnswer>) {
  const asked: PinnedGet[] = [];
  const send = async (r: PinnedGet): Promise<PinnedAnswer> => {
    asked.push(r);
    const p = pages[r.url.href];
    if (p === undefined) return { status: 404, body: null };
    if (typeof p === "string") return { status: 200, body: Buffer.from(p) };
    return Buffer.isBuffer(p) ? { status: 200, body: p } : p;
  };
  return { send, asked, urls: () => asked.map((a) => a.url.href) };
}
const to = (location: string): PinnedAnswer => ({ status: 302, location, body: null });

describe("publicHost", () => {
  it("a public DNS name, in lower case", () => {
    expect(publicHost("ES.Wikipedia.org")).toBe("es.wikipedia.org");
    expect(publicHost("xn--espaa-rta.com")).toBe("xn--espaa-rta.com");
  });
  it.each([null, "", "localhost", "a.localhost", "db.internal", "nas.local", "127.0.0.1", "0x7f.1", "[::1]", "2130706433", "a.com:8080", "u@a.com", "a.com/x", "a.com.", "-a.com", "a..com", "a b.com", "españa.com", `${"a.".repeat(130)}com`])(
    "refuses %s",
    (h) => expect(publicHost(h)).toBeNull(),
  );
});

describe("iconCandidates", () => {
  it("prefers the raster ones of 32 px or more, and resolves them", () => {
    const html = `<link rel="icon" href="/16.png" sizes="16x16"><link rel='shortcut icon' href=plain.ico><link rel="apple-touch-icon" href="https://cdn.a.net/t.png?a=1&amp;b=2">
      <link rel="icon" type="image/png" sizes="48x48" href="/48.png"><link rel="icon" href="/l.svg"><link rel="icon" type="image/svg+xml" href="/v"><link rel="mask-icon" href="/m.png"><link rel="icon" href="data:image/png;base64,AA"><link rel="stylesheet" href="/s.css">`;
    expect(iconCandidates(html, new URL("https://www.a.com/es/")).map(String)).toEqual([
      "https://www.a.com/48.png",
      "https://cdn.a.net/t.png?a=1&b=2",
      "https://www.a.com/es/plain.ico",
      "https://www.a.com/16.png",
    ]);
  });
});

describe("imageType", () => {
  it("goes by the bytes, and refuses SVG and anything else", () => {
    expect(imageType(PNG)).toBe("image/png");
    expect(imageType(ICO)).toBe("image/x-icon");
    expect(imageType(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(16)]))).toBe("image/jpeg");
    expect(imageType(Buffer.from("RIFF....WEBPVP8 ...."))).toBe("image/webp");
    expect(imageType(Buffer.from("GIF89a.............."))).toBe("image/gif");
    expect(imageType(SVG)).toBeNull();
    expect(imageType(Buffer.from("<!doctype html><p>not found</p>"))).toBeNull();
    expect(imageType(Buffer.alloc(0))).toBeNull();
  });
});

describe("readCapped", () => {
  async function* chunks() {
    yield Buffer.from("abcd");
    yield Buffer.from("efgh");
  }
  it("cuts a page and refuses an image over the cap", async () => {
    expect(String(await readCapped(chunks(), 6, "cut"))).toBe("abcdef");
    expect(await readCapped(chunks(), 6, "refuse")).toBeNull();
    expect(String(await readCapped(chunks(), 8, "refuse"))).toBe("abcdefgh");
  });
});

describe("fetchPublic", () => {
  const opts = () => ({ accept: "*/*", maxBytes: 1000, over: "refuse" as const, signal: AbortSignal.timeout(2000) });

  it("connects to the address it checked", async () => {
    const w = web({ "https://a.com/": "hi" });
    expect(String((await fetchPublic(new URL("https://a.com/"), opts(), { send: w.send, lookup: dns() }))?.body)).toBe("hi");
    expect(w.asked[0]!.address).toBe("93.184.216.34");
  });

  it("a name that resolves to this network is never asked", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "192.168.1.1"]) {
      const w = web({ "https://a.com/": "secret" });
      expect(await fetchPublic(new URL("https://a.com/"), opts(), { send: w.send, lookup: dns({ "a.com": ip }) })).toBeNull();
      expect(w.asked).toHaveLength(0);
    }
  });

  it.each(["https://evil.com/x", "https://127.0.0.1/x", "http://b.com/x", "https://b.com:8443/x", "https://u:p@b.com/x", "https://localhost/x"])(
    "a redirect to %s is not followed",
    async (target) => {
      const w = web({ "https://a.com/": to(target), [target]: "secret" });
      expect(await fetchPublic(new URL("https://a.com/"), opts(), { send: w.send, lookup: dns({ "evil.com": "10.0.0.5" }) })).toBeNull();
      expect(w.urls()).toEqual(["https://a.com/"]);
    },
  );

  it("follows three redirects and no more", async () => {
    const w = web({ "https://a.com/": to("/1"), "https://a.com/1": to("/2"), "https://a.com/2": to("https://www.a.com/3"), "https://www.a.com/3": "hi" });
    expect((await fetchPublic(new URL("https://a.com/"), opts(), { send: w.send, lookup: dns() }))?.url.href).toBe("https://www.a.com/3");
    const loop = web({ "https://a.com/": to("/") });
    expect(await fetchPublic(new URL("https://a.com/"), opts(), { send: loop.send, lookup: dns() })).toBeNull();
    expect(loop.asked).toHaveLength(4);
  });

  it("gives up at the deadline, even when the DNS never answers", async () => {
    const never = () => new Promise<never>(() => {});
    expect(await fetchPublic(new URL("https://a.com/"), { ...opts(), signal: AbortSignal.timeout(20) }, { lookup: never })).toBeNull();
    expect(await fetchPublic(new URL("https://a.com/"), { ...opts(), signal: AbortSignal.timeout(20) }, { lookup: dns(), send: never })).toBeNull();
  });
});

describe("the logos", () => {
  const HOME = '<link rel="icon" sizes="32x32" href="/i.png">';

  it("takes the icon the home page declares", async () => {
    const w = web({ "https://a.com/": HOME, "https://a.com/i.png": PNG });
    expect(await createSiteLogos({ send: w.send, lookup: dns() }).get("a.com")).toEqual({ type: "image/png", bytes: PNG });
    expect(w.urls()).toEqual(["https://a.com/", "https://a.com/i.png"]);
  });

  it.each([
    ["isn't there", {}],
    ["answers LinkedIn's 999", { "https://a.com/": { status: 999, body: null } }],
    ["declares an icon that is an SVG", { "https://a.com/": HOME, "https://a.com/i.png": SVG }],
  ])("falls back to /favicon.ico when the page %s", async (_why, pages) => {
    const w = web({ ...(pages as Record<string, Buffer>), "https://a.com/favicon.ico": ICO });
    expect(await createSiteLogos({ send: w.send, lookup: dns() }).get("a.com")).toEqual({ type: "image/x-icon", bytes: ICO });
  });

  it("tries www. when the bare name doesn't answer", async () => {
    const w = web({ "https://www.a.com/favicon.ico": ICO });
    expect(await createSiteLogos({ send: w.send, lookup: dns() }).get("a.com")).toEqual({ type: "image/x-icon", bytes: ICO });
  });

  it("and takes the icon its www. page declares", async () => {
    const w = web({ "https://www.a.com/": HOME, "https://www.a.com/i.png": PNG });
    expect(await createSiteLogos({ send: w.send, lookup: dns() }).get("a.com")).toEqual({ type: "image/png", bytes: PNG });
  });

  it("asks once for a host asked for at the same time, remembers it for a day, and one without a logo too", async () => {
    let now = 0;
    const w = web({ "https://a.com/favicon.ico": ICO });
    const logos = createSiteLogos({ send: w.send, lookup: dns(), now: () => now });
    expect(logos.known("a.com")).toBeUndefined();
    const [x, y] = await Promise.all([logos.get("a.com"), logos.get("a.com")]);
    expect(x).toBe(y);
    expect(w.asked).toHaveLength(3);
    expect(await logos.known("a.com")).toBe(x);

    expect(await logos.get("b.com")).toBeNull();
    expect(await logos.get("b.com")).toBeNull();
    expect(w.asked).toHaveLength(7);

    now += 24 * 60 * 60 * 1000 + 1;
    await logos.get("a.com");
    expect(w.asked).toHaveLength(10);
  });

  it("forgets the least recently used host first, by number and by size", async () => {
    for (const limit of [{ maxHosts: 2 }, { maxBytes: ICO.length * 2 }]) {
      const w = web({ "https://a.com/favicon.ico": ICO, "https://b.com/favicon.ico": ICO, "https://c.com/favicon.ico": ICO });
      const logos = createSiteLogos({ send: w.send, lookup: dns(), ...limit });
      await logos.get("a.com");
      await logos.get("b.com");
      await logos.get("a.com");
      await logos.get("c.com");
      expect(logos.known("b.com")).toBeUndefined();
      expect(logos.known("a.com")).toBeDefined();
      expect(logos.known("c.com")).toBeDefined();
    }
  });

  it("only so many at once, and past the queue it says it is busy without remembering it", async () => {
    let live = 0;
    let most = 0;
    let open = () => {};
    const gate = new Promise<void>((r) => (open = r));
    const send = async (): Promise<PinnedAnswer> => {
      most = Math.max(most, ++live);
      await gate;
      live--;
      return { status: 404, body: null };
    };
    const logos = createSiteLogos({ send, lookup: dns(), maxActive: 2, maxWaiting: 1 });
    const three = ["a.com", "b.com", "c.com"].map((h) => logos.get(h));
    expect(await logos.get("d.com")).toBe("busy");
    expect(logos.known("d.com")).toBeUndefined();
    open();
    expect(await Promise.all(three)).toEqual([null, null, null]);
    expect(most).toBe(2);
    expect(await logos.get("d.com")).toBeNull();
  });
});
