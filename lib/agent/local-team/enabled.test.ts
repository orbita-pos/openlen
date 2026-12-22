import { expect, it } from "vitest";
import { localTeamEnabled, localTeamPossible, teamFrom } from "./enabled";

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";

it("is off until it is turned on, for all or for some", () => {
  expect(localTeamEnabled("u1", {})).toBe(false);
  expect(localTeamEnabled("u1", { OPENLEN_LOCAL_TEAM: "1" })).toBe(true);
  expect(localTeamEnabled("u1", { OPENLEN_LOCAL_TEAM_ONLY_USERS: "u0, u1" })).toBe(true);
  expect(localTeamEnabled("u2", { OPENLEN_LOCAL_TEAM_ONLY_USERS: "u0, u1" })).toBe(false);
  expect(localTeamEnabled("u1", { OPENLEN_LOCAL_TEAM: "0", OPENLEN_LOCAL_TEAM_ONLY_USERS: "u1" })).toBe(false);
  expect(localTeamEnabled("", { OPENLEN_LOCAL_TEAM_ONLY_USERS: "" })).toBe(false);
  expect(localTeamPossible({})).toBe(false);
  expect(localTeamPossible({ OPENLEN_LOCAL_TEAM_ONLY_USERS: "u1" })).toBe(true);
});

it("takes only a computer's id and the agents it knows", () => {
  expect(teamFrom({ deviceId: DEVICE, agents: ["gemini", "other"], askRowId: "forged" }, "row")).toEqual({ deviceId: DEVICE, agents: ["gemini"], askRowId: "row" });
  for (const bad of [null, "x", {}, { deviceId: "x", agents: ["gemini"] }, { deviceId: DEVICE, agents: [] }, { deviceId: DEVICE, agents: "gemini" }, { deviceId: DEVICE, agents: ["other"] }]) {
    expect(teamFrom(bad, "row")).toBeNull();
  }
});
