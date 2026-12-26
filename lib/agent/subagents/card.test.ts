import { describe, expect, it } from "vitest";

import { subagentRefFrom } from "./card";

describe("a launch card's run, cleaned", () => {
  it("keeps an id and a preset", () => {
    expect(subagentRefFrom({ id: "3f2c-r1", preset: "Explore" })).toEqual({ id: "3f2c-r1", preset: "Explore" });
  });

  it("drops anything else, and what is not that shape", () => {
    expect(subagentRefFrom({ id: "r1", preset: "Plan", extra: 1 })).toEqual({ id: "r1", preset: "Plan" });
    expect(subagentRefFrom({ id: "r1" })).toBeNull();
    expect(subagentRefFrom({ id: "../x", preset: "Plan" })).toBeNull();
    expect(subagentRefFrom({ id: "r1", preset: "<b>" })).toBeNull();
    expect(subagentRefFrom("r1")).toBeNull();
    expect(subagentRefFrom(null)).toBeNull();
  });
});

it("a run in Len Spark keeps its model; any other value is dropped", () => {
  expect(subagentRefFrom({ id: "r1", preset: "Explore", model: "len-spark" })).toEqual({ id: "r1", preset: "Explore", model: "len-spark" });
  expect(subagentRefFrom({ id: "r1", preset: "Explore", model: "gpt" })).toEqual({ id: "r1", preset: "Explore" });
});
