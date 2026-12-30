import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string, v?: Record<string, unknown>) => (v ? `${key} ${JSON.stringify(v)}` : key),
  useLocale: () => "es",
}));

import { HerTelegram } from "./her-telegram";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const answers: [number, unknown][] = [];
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
  const [status, body] = answers.shift()!;
  return new Response(JSON.stringify(body), { status });
});
async function mount(...said: [number, unknown][]) {
  answers.splice(0, answers.length, ...said);
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<HerTelegram assistantId="a1" name="Lucía" />));
}
const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q);
const click = (q: string) => act(async () => $(q)!.click());
const type = (value: string) =>
  act(() => {
    const input = $<HTMLInputElement>("[data-telegram-input]")!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const sentBody = (n: number) => JSON.parse(String(fetchMock.mock.calls[n]![1]!.body)) as unknown;

it("isn't there when Telegram is off", async () => {
  await mount([404, { error: "telegram_off" }]);
  expect($("[data-telegram-open]")).toBeNull();
});

it("the key, then the code, then it is theirs, and it can be taken away", async () => {
  await mount([200, { telegram: null }], [200, { telegram: { username: "lucia_bot", person: null } }], [400, { error: "bad_code" }], [200, { telegram: { username: "lucia_bot", person: "@ana" } }], [200, { telegram: null }]);
  await click("[data-telegram-open]");
  expect($<HTMLInputElement>("[data-telegram-input]")!.type).toBe("password");
  type("123:key");
  await click("[data-telegram-next]");
  expect(sentBody(1)).toEqual({ token: "123:key", locale: "es" });
  expect($("[data-telegram=code]")).not.toBeNull();
  expect($<HTMLInputElement>("[data-telegram-input]")!.value).toBe("");
  type("abc");
  await click("[data-telegram-next]");
  expect($("[role=alert]")!.textContent).toBe("ownAssistant.telegram.errors.bad_code");
  await click("[data-telegram-next]");
  expect($("[data-telegram=paired]")!.textContent).toContain("@ana");
  await click("[data-telegram-disconnect]");
  expect($("[data-telegram=key]")).not.toBeNull();
});
