import { expect, it } from "vitest";

import { teamOfTurn } from "./of-turn";

const DEVICE = "3f0c1b9e-2a44-4c7e-9d5a-1b2c3d4e5f60";
const BASE = {
  body: { team: { deviceId: DEVICE, agents: ["gemini"], askRowId: "forged" } },
  userId: "u1", rowId: "row9", env: { OPENLEN_LOCAL_TEAM: "1" }, isMember: false, assistant: false, ownChat: true, subagentsOn: true, byPerson: true,
};
const SERVER = { deviceId: DEVICE, agents: ["gemini"] as const, askRowId: "row1" };

it("the owner's own message brings it, counted from its own row", () => {
  expect(teamOfTurn(BASE)).toEqual({ deviceId: DEVICE, agents: ["gemini"], askRowId: "row9" });
});

it.each([
  ["switched off", { env: {} }],
  ["a member", { isMember: true }],
  ["an assistant's", { assistant: true }],
  ["another project's chat", { ownChat: false }],
  ["no subagents", { subagentsOn: false }],
  ["not sent by the person", { byPerson: false }],
  ["no team in it", { body: {} }],
])("%s: none", (_name, o) => expect(teamOfTurn({ ...BASE, ...o })).toBeNull());

it("the turn that tells the results keeps the launch's, never the body's", () => {
  expect(teamOfTurn({ ...BASE, byPerson: false, fromServer: SERVER })).toEqual(SERVER);
  expect(teamOfTurn({ ...BASE, byPerson: false, fromServer: SERVER, env: { OPENLEN_LOCAL_TEAM: "0" } })).toBeNull();
});
