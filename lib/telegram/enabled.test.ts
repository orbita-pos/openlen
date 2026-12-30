import { expect, it } from "vitest";

import { telegramEnabled } from "./enabled";

it.each([
  ["nothing set", {}, false],
  ["for everybody", { OPENLEN_TELEGRAM: "1" }, true],
  ["one of the list", { OPENLEN_TELEGRAM_ONLY_USERS: "u0, u1" }, true],
  ["not on the list", { OPENLEN_TELEGRAM_ONLY_USERS: "u0,u10," }, false],
  ["off beats the list", { OPENLEN_TELEGRAM: "0", OPENLEN_TELEGRAM_ONLY_USERS: "u1" }, false],
  ["assistants off", { OPENLEN_TELEGRAM: "1", OPENLEN_ASSISTANT: "0" }, false],
])("%s", (_name, env, on) => {
  expect(telegramEnabled("u1", env)).toBe(on);
});
