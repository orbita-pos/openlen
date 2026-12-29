// Going back to before a message: several turns as one change, and nobody else's work lost.
import { describe, expect, it } from "vitest";
import type { CambioDelTurno } from "./deshacer-turno-plan";
import { copiedRowId, originalRowId } from "./copied-row";
import { planRewind } from "./rewind-plan";

const c = (ruta: string, antes: string | null, despues: string | null, deshacible = true): CambioDelTurno => ({ ruta, antes, despues, deshacible });
const now = (html: string, ficheros: Record<string, string> = {}) => ({ data: { html }, ficheros });

describe("planRewind", () => {
  it("joins what several turns did to a file: from what there is to what there was", () => {
    const r = planRewind([[c("/index.html", "A", "B")], [], [c("/index.html", "B", "C"), c("/css/x.css", null, "x")]], now("C", { "/css/x.css": "x" }));
    expect(r).toEqual({ ok: true, stays: [], changes: [c("/index.html", "A", "C"), c("/css/x.css", null, "x")] });
  });
  it("🔴 does nothing if somebody else wrote after, or in between, and says where", () => {
    expect(planRewind([[c("/index.html", "A", "B")]], now("by hand"))).toEqual({ ok: false, clash: ["/index.html"] });
    expect(planRewind([[c("/index.html", "A", "B")], [c("/index.html", "B by hand", "C")]], now("C"))).toEqual({ ok: false, clash: ["/index.html"] });
  });
  it("a turn that was undone, and one done again, are versions of its own", () => {
    expect(planRewind([[c("/index.html", "A", "B")]], now("A"))).toEqual({ ok: true, changes: [], stays: [] });
    expect(planRewind([[c("/index.html", "A", "B")], [c("/index.html", "A", "C")]], now("C"))).toEqual({ ok: true, changes: [c("/index.html", "A", "C")], stays: [] });
  });
  it("says what doesn't go back", () => {
    expect(planRewind([[c("/supabase/migrations/1.sql", null, null, false), c("/index.html", "A", "B")]], now("B"))).toMatchObject({ ok: true, stays: ["/supabase/migrations/1.sql"] });
  });
});

describe("the copies of a row", () => {
  it("know which one they come from, however many times they are copied", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const copy = copiedRowId("aaaaaaaa", id);
    expect(originalRowId(copy)).toBe(id);
    expect(copiedRowId("bbbbbbbb", copy)).toBe(`bbbbbbbb.${id}`);
    expect(originalRowId(id)).toBe(id);
  });
});
