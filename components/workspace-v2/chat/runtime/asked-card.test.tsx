// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import en from "@/messages/en/panelsChat.json";
import { AskedCard } from "./asked-card";
import type { Decide, PermissionAsked } from "./types";

let root: Root;
let box: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => { await act(async () => root.unmount()); box.remove(); });

const colour = { id: "question_0", question: "Which colour?", header: "Colour", options: [{ label: "Red (Recommended)", description: "Warm" }, { label: "Blue" }], multiSelect: false };
const pages = { id: "question_1", question: "Which pages?", options: [{ label: "Home" }, { label: "Menu" }], multiSelect: true };
const show = (asked: Partial<PermissionAsked>, onDecide: Decide) =>
  act(async () => root.render(<NextIntlClientProvider locale="en" messages={{ panelsChat: en }}><AskedCard asked={{ id: "p1", options: [], ...asked }} heading="Claude asks for your permission" asks="Claude is asking you" onDecide={onDecide} /></NextIntlClientProvider>));
const button = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent!.includes(text))!;
const press = (text: string) => act(async () => button(text).click());

it("one tap answers one question, with the words it was offered in", async () => {
  const decide = vi.fn(async () => {});
  await show({ questions: [colour] }, decide);
  expect(box.textContent).toContain("Claude is asking you");
  expect(box.textContent).not.toContain("permission");
  await press("Red");
  expect(decide).toHaveBeenCalledWith("p1", "answer", [{ id: "question_0", selected: ["Red (Recommended)"] }]);
  expect(button("Blue").disabled).toBe(true);
});

it("several go together, once all are answered", async () => {
  const decide = vi.fn(async () => {});
  await show({ questions: [colour, pages] }, decide);
  expect(button("Answer").disabled).toBe(true);
  for (const it of ["Blue", "Home", "Menu", "Answer"]) await press(it);
  expect(decide).toHaveBeenCalledWith("p1", "answer", [{ id: "question_0", selected: ["Blue"] }, { id: "question_1", selected: ["Home", "Menu"] }]);
});

it("it can be skipped, and one that didn't arrive can be answered again", async () => {
  const decide = vi.fn(async () => {}).mockRejectedValueOnce(new Error("stale"));
  await show({ questions: [colour] }, decide);
  await press("Skip");
  expect(decide).toHaveBeenCalledWith("p1", "skip");
  expect(box.querySelector('[role="alert"]')).not.toBeNull();
  await press("Blue");
  expect(decide).toHaveBeenLastCalledWith("p1", "answer", [{ id: "question_0", selected: ["Blue"] }]);
  expect(box.querySelector('[role="alert"]')).toBeNull();
});

it("a permission is still a permission", async () => {
  const decide = vi.fn(async () => {});
  await show({ title: "rm -rf build", options: [{ id: "once", label: "Yes" }] }, decide);
  expect(box.textContent).toContain("Claude asks for your permission");
  await press("Yes");
  expect(decide).toHaveBeenCalledWith("p1", "once");
});
