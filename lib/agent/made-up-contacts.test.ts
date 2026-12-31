import { describe, expect, it } from "vitest";

import { madeUpContacts } from "@/lib/agent/made-up-contacts";

const found = (despues: string, fuentes: string[] = [], antes = "") => madeUpContacts({ antes, despues, fuentes });

describe("madeUpContacts", () => {
  it("🔴 an email worked out from the business name", () => {
    expect(found(`<a href="mailto:hello@benahistore.com?subject=hi">hello@benahistore.com</a>`, ["change the name to Benahi Store"])).toEqual([
      { kind: "email", text: "hello@benahistore.com", example: false },
    ]);
  });

  it("🔴 a phone, once for its link and its text", () => {
    expect(found(`<a href="tel:+523318245937">33 1824 5937</a><p>Tel. 33 1824 5937</p>`)).toEqual([{ kind: "phone", text: "+523318245937", example: false }]);
    expect(found(`<p>Llámanos: 33 1824 5937</p>`)).toMatchObject([{ text: "33 1824 5937" }]);
    expect(found(`<p>(33) 1824-5937</p>`)).toHaveLength(1);
  });

  it("says nothing of what somebody gave: the user, the page or its script, with or without the country", () => {
    const page = `<a href="tel:+5544991238455">+55 44 99123-8455</a> <a href="mailto:Ana@Luna.mx">ana@luna.mx</a>`;
    expect(found(page, ["meu telefone é (44) 99123-8455 e ana@luna.mx"])).toEqual([]);
    expect(found(page, [], `<script>const c={tel:"44991238455",mail:"ana@luna.mx"}</script>`)).toEqual([]);
  });

  it("tells an example from one that passes for real", () => {
    for (const p of ["+7 900 000-00-00", "+39 02 1234 5678", "(415) 555-0132", "(555) 014-2280", "+91 98765 43210", "+00 000 000 0000"]) expect(found(`<p>${p}</p>`)).toMatchObject([{ example: true }]);
    for (const e of ["hello@staynest.example", "name@example.com", "tu@correo.com", "info@esempio.it", "ana@tudominio.com"]) expect(found(`<p>${e}</p>`)).toMatchObject([{ example: true }]);
    expect(found("<p>ana@correosdemexico.com</p>")).toMatchObject([{ example: false }]);
  });

  it("in a source file only its links count: the rest is demo data, tests and fonts", () => {
    const code = `const demo = { email: "ana@edificio.mx", phone: "+52 33 1824 5937" }; /* U+0152-0153 */ <a href="mailto:hola@luna.mx">x</a>`;
    expect(madeUpContacts({ antes: "", despues: code, fuentes: [], linksOnly: true }).map((c) => c.text)).toEqual(["hola@luna.mx"]);
  });

  it("other numbers are not phones, nor is what only a field or the code has", () => {
    expect(
      found(`<p>$12,500,000 · 2019-2024 · ISBN 978 84 376 0494 7 · 12 500 000 · 10:00 18:00 · CP 45400</p>
        <input placeholder="33 1824 5937"><input placeholder="ana@gmail.com"><script>const id="+523318245937"</script><img src="a@2x.png">`),
    ).toEqual([]);
  });
});
