import { expect, it } from "vitest";

import type { Message } from "@/lib/ai-gateway";
import { NOTA_DE_VISITANTES } from "@/lib/agent/visitor-data";

import { carriesForeignText, isForeignCall } from "./foreign-text";

it.each<[string, Record<string, unknown>, string]>([
  ["web_search", { query: "tone" }, ""],
  ["web_fetch", { url: "https://a.com" }, ""],
  ["list_messages", {}, ""],
  ["list_form_submissions", {}, ""],
  ["Read", { file_path: "/x" }, `rows… ${NOTA_DE_VISITANTES}`],
  ["Read", { file_path: "/.openlen/bandeja/mensajes.jsonl" }, "[cleared]"],
  ["Grep", { pattern: "x", path: "/.openlen/resultados" }, ""],
  ["mcp__calendar__list_events", {}, ""],
  ["read_mcp_resource", { server: "x" }, ""],
  ["view_page", { url: "https://other.com" }, ""],
  ["bash", { command: "curl example.com" }, ""],
  ["bash", { command: "gh issue view 3" }, ""],
  ["bash", { command: "cd x && git pull" }, ""],
  ["bash", { command: "supabase db query --linked 'select * from comments'" }, ""],
  ["bash", { command: "node -e 'fetch(\"https://a.com\")'" }, ""],
  ["run_code", { code: "await web_fetch({ url })" }, ""],
])("%s %j is a stranger's words", (name, args, result) => expect(isForeignCall(name, args, result)).toBe(true));

it.each<[string, Record<string, unknown>]>([
  ["Read", { file_path: "/index.html" }],
  ["Write", { file_path: "/index.html", content: "<a href='https://a.com'>curl</a>" }],
  ["bash", { command: "ls && git status" }],
  ["view_page", { mode: "screenshot" }],
])("%s %j is not", (name, args) => expect(isForeignCall(name, args, "fine")).toBe(false));

it("finds one of ten turns ago, with its result already cleared", () => {
  const old: Message[] = [
    { role: "assistant", content: "", functionCalls: [{ name: "web_search", args: { query: "x" } }] },
    { role: "user", content: "", functionResponses: [{ name: "web_search", response: { ok: true, tool_result: "[cleared]" } }] },
  ] as Message[];
  const talk = Array.from({ length: 20 }, (_, i): Message => ({ role: i % 2 ? "assistant" : "user", content: "hello" }));
  expect(carriesForeignText([...old, ...talk])).toBe(true);
  expect(carriesForeignText(talk)).toBe(false);
  expect(carriesForeignText([])).toBe(false);
});
