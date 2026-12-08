import { describe, expect, it } from "vitest";

import { siteHost, sourcesFrom } from "./sources";

describe("siteHost", () => {
  it("is the host without www., or null when it isn't a web address", () => {
    expect(siteHost("https://www.nytimes.com/a?b=1")).toBe("nytimes.com");
    expect(siteHost("http://es.wikipedia.org:8080/wiki/Pan")).toBe("es.wikipedia.org");
    expect(siteHost("javascript:alert(1)")).toBeNull();
    expect(siteHost("not a url")).toBeNull();
  });
});

describe("sourcesFrom", () => {
  it("keeps web pages, trims the title and falls back to the host", () => {
    expect(
      sourcesFrom([
        { url: "https://a.example/x", title: `  ${"t".repeat(300)}`, extra: 1 },
        { url: "http://www.b.example/", title: " " },
      ]),
    ).toEqual([
      { url: "https://a.example/x", title: "t".repeat(160) },
      { url: "http://www.b.example/", title: "b.example" },
    ]);
  });

  it("drops what isn't a plain web address, and repeated ones", () => {
    const ok = { url: "https://a.example/", title: "A" };
    expect(
      sourcesFrom([
        null,
        "https://a.example/",
        { url: "javascript:alert(1)", title: "x" },
        { url: "data:text/html,x", title: "x" },
        { url: "https://user:pw@a.example/", title: "x" },
        { url: `https://a.example/${"x".repeat(2100)}`, title: "x" },
        { title: "no url" },
        ok,
        { url: "https://a.example", title: "again" },
      ]),
    ).toEqual([ok]);
  });

  it("at most 8, and undefined when nothing survives", () => {
    expect(sourcesFrom(Array.from({ length: 20 }, (_, i) => ({ url: `https://a.example/${i}`, title: "" })))).toHaveLength(8);
    for (const v of [undefined, null, {}, "x", [], [{ url: "ftp://a.example" }]]) expect(sourcesFrom(v)).toBeUndefined();
  });
});
