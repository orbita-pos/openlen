import { describe, expect, it } from "vitest";

import { factsToCheck } from "@/lib/agent/facts-to-check";

const html = `<h1>Casas Muñoz</h1><p>Casa en Cumbres, $4,850,000</p><a href="https://instagram.com/casasmunoz">Instagram</a><a href="mailto:hola@casasmunoz.mx">Escríbenos</a>`;

describe("factsToCheck", () => {
  it("🔴 lists what nobody gave, what reaches a stranger first, with its page and only once", () => {
    const list = factsToCheck({ html, pages: { contacto: { html: `<p>hola@casasmunoz.mx</p><p>Tel. 81 1824 5937</p>` } }, sources: ["una página para Casas Muñoz"] });
    expect(list.map((f) => [f.kind, f.page])).toEqual([["phone", "contacto"], ["email", null], ["account", null], ["price", null]]);
  });

  it("an example is listed too: it must not go public", () => {
    expect(factsToCheck({ html: "<p>name@example.com</p>", sources: [] })).toMatchObject([{ kind: "email", text: "name@example.com" }]);
  });

  it("nothing when the owner gave it all", () => {
    expect(factsToCheck({ html, sources: ["la de Cumbres cuesta 4850000, instagram casasmunoz, hola@casasmunoz.mx"] })).toEqual([]);
  });
});
