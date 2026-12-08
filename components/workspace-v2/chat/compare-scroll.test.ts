import { expect, it } from "vitest";

import { firstChange, reportFrom, withCompareScroll, type CompareReport } from "./compare-scroll";

const page = (...parts: [string, number][]): CompareReport => ({ max: 2000, height: 600, parts });

it("goes to the first change, only if it is out of sight", () => {
  const before = page(["H1|Hola", 50], ["LI|Latte $4", 1500], ["P|x", 1600]);
  expect(firstChange(before, page(["H1|Hola", 50], ["LI|Latte $5", 1500], ["P|y", 1600]))).toBe(1300);
  expect(firstChange(before, page(["H1|Adiós", 50], ["LI|Latte $4", 1500]))).toBe(0);
  expect(firstChange(before, before)).toBe(0);
});

it("something added or removed at the end is a change", () => {
  expect(firstChange(page(["A", 0]), page(["A", 0], ["B", 1000]))).toBe(800);
  expect(firstChange(page(["A", 0], ["B", 1000]), page(["A", 0]))).toBe(800);
});

it("takes only what its own script says", () => {
  expect(reportFrom({ type: "other", max: 1, height: 1, parts: [] })).toBeNull();
  expect(reportFrom({ type: "openlen-compare", max: NaN, height: 1, parts: [] })).toBeNull();
  expect(reportFrom({ type: "openlen-compare", max: -5, height: 10, parts: [["a", 1], [2, 3], null] })).toEqual({ max: 0, height: 10, parts: [["a", 1]] });
  expect(withCompareScroll("<p>x</p>").startsWith("<p>x</p><script>")).toBe(true);
});
