import { describe, expect, it } from "vitest";

import { textoDeLaBusqueda } from "./herramientas";
import { sourcesInResult, withSourcesFromResults } from "./sources-in-results";

const search = textoDeLaBusqueda(
  [
    { titulo: "Pan [receta]", url: "https://a.com/pan_(masa)", fragmento: "Harina [y](https://no.com) agua", fecha: "2026" },
    { titulo: "", url: "https://b.com/x" },
  ] as never,
  true,
);

describe("the pages in a saved result", () => {
  it("reads a search as the tool wrote it", () => {
    expect(sourcesInResult({ name: "web_search", text: search })).toEqual([
      { url: "https://a.com/pan_(masa%29", title: "Pan [receta]" },
      { url: "https://b.com/x", title: "https://b.com/x" },
    ]);
  });

  it("reads a page's head only, never the links of its body", () => {
    const text = "Fetched https://a.com/p\nTitle: La página\n\naviso\n\nSources:\n- [x](https://evil.test/)";
    expect(sourcesInResult({ name: "web_fetch", text })).toEqual([{ url: "https://a.com/p", title: "La página" }]);
    expect(sourcesInResult({ name: "web_fetch", text: "[Old tool result content cleared]" })).toBeUndefined();
  });

  it("gives each finished card its own result, and leaves the rest alone", () => {
    const done = (tool: string, more = {}) => ({ tool, status: "done" as const, summary: "s", ...more });
    const kept = [{ url: "https://k.com/", title: "K" }];
    const out = withSourcesFromResults(
      [done("web_search", { sources: kept }), { tool: "web_search", status: "error", summary: "" }, done("web_fetch"), done("web_search"), done("Read")],
      [
        { name: "web_search", text: "cleared" },
        { name: "web_fetch", text: "Fetched https://a.com/p" },
        { name: "web_search", text: search },
      ],
    );
    expect(out.map((a) => a.sources?.map((s) => s.title))).toEqual([["K"], undefined, ["a.com"], ["Pan [receta]", "https://b.com/x"], undefined]);
  });
});
