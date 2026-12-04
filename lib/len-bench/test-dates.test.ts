// @vitest-environment node
import { describe, expect, it } from "vitest";

import { testDates } from "./graders";

describe("testDates — what the graders type into a date field", () => {
  it("starts a month ahead, two days apart, never in the past", () => {
    expect(testDates(new Date(2026, 11, 4), 3)).toEqual(["2027-01-03", "2027-01-05", "2027-01-07"]);
  });
  it("is always after today, whatever today is (the fixed December dates expired on 04/12/2026)", () => {
    const today = new Date();
    const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    for (const d of testDates()) expect(d > iso).toBe(true);
  });
});
