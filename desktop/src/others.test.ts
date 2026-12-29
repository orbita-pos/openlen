import { expect, it, vi } from "vitest";
import type { LocalEvent } from "@/components/workspace-v2/chat/runtime/types";
import { createClaudeRuntime } from "./claude-runtime";
import { sayStep } from "./openlen";
import { askForChats } from "./others";
import { aboutChatGPT, loadText } from "./text";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), Channel: class { onmessage = () => {}; } }));

it("says who wants to see the chats, whose they are and who will read them", async () => {
  const text = await loadText("es");
  const claude = askForChats(text.own, "claude", { of: "codex", same: false });
  expect(claude.title).toBe("Ver tus chats de ChatGPT en esta carpeta");
  expect(claude.detail).toMatch(/^Anthropic podrá leer/);
  const chatgpt = askForChats(aboutChatGPT(text).own, "codex", { of: "claude", same: false });
  expect(chatgpt.title).toBe("Ver tus chats de Claude en esta carpeta");
  expect(chatgpt.detail).toMatch(/^OpenAI podrá leer/);
  const same = askForChats(text.own, "claude", { of: "claude", same: true });
  expect(same.title).toContain("otra cuenta");
  expect(same.detail).not.toContain("{");
});

it("asks in the chat, in the reader's words", async () => {
  const { own } = await loadText("es");
  let updates!: { onmessage(u: object): void };
  const call = (async (command: string, args?: Record<string, unknown>) => { if (command === "start_run") updates = args!.updates as typeof updates; }) as unknown as NonNullable<Parameters<typeof createClaudeRuntime>[2]>;
  const key = { threadId: "a", runId: "r", projectId: "local" };
  const run = createClaudeRuntime(own.ends, { chats: (chats) => askForChats(own, "claude", chats) }, call).start(key, "how is the menu chat going?");
  updates.onmessage({ key, seq: 0, event: { kind: "permission", id: "p1", title: "codex", detail: null, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], openlen: null, site: null, chats: { of: "codex", same: false } } });
  const { value } = await run.events[Symbol.asyncIterator]().next();
  expect(value as LocalEvent).toMatchObject({ title: "Ver tus chats de ChatGPT en esta carpeta", options: [{ id: "yes", label: "Permitir en este chat" }, { id: "no", label: "No permitir" }] });
  expect(value).not.toHaveProperty("chats");
});

it("names its steps", async () => {
  const { openlen } = (await loadText("es")).own;
  expect(sayStep(openlen, "mcp__len_desktop__list_chats")).toBe("Buscar otros chats");
  expect(sayStep(openlen, "len_desktop: read_chat")).toBe("Leer otro chat");
});
