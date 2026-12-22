import { expect, it } from "vitest";

import { FinishBody } from "./requests";
import { fitResult, RESULT_MAX } from "./store";

it("what Postgres can't keep (a NUL, half an emoji) is cleaned, not refused", () => {
  const bad = "a\u0000b\ud83d";
  const r = FinishBody.parse({ deviceId: "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60", status: "completed", text: bad, diagnostic: bad, steps: [{ status: "done", summary: bad }], files: [bad], refused: [bad], fetched: false });
  expect([r.text, r.diagnostic, r.steps[0]!.summary, r.files[0], r.refused[0]]).toEqual(Array(5).fill("ab\ufffd"));
});

it("cutting a long result leaves no half emoji", () => {
  for (const text of ["\u{1f600}".repeat(RESULT_MAX), "a" + "\u{1f600}".repeat(RESULT_MAX)]) {
    const cut = fitResult(text);
    expect(Buffer.from(cut, "utf8").toString("utf8")).toBe(cut);
  }
});
