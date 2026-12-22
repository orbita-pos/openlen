// WHETHER A CONVERSATION HOLDS STRANGERS' WORDS — a website's, a visitor's, a connector's. A task Len writes after
// reading them could carry someone else's orders to the person's computer, so it waits for their yes (spec local
// 2026-12-22-equipo-de-len-desktop-design, §5). What was called counts, not what it answered: old results are cleared.
//
// Pure.
import type { Message } from "@/lib/ai-gateway";
import { RUN_CODE_TOOL } from "@/lib/agent/code-mode/enabled";
import { carriesVisitorData, VISITOR_DATA_TOOLS } from "@/lib/agent/visitor-data";
import { carriesConnectorResults } from "@/lib/mcp-connectors/connector-results";

const WEB = new Set(["web_search", "web_fetch"]);
const INBOX = /\/\.openlen\/(bandeja|resultados)\b/;
/** The internet, or an app's own rows, which its visitors write. */
const GOES_OUT = /https?:\/\/|\b(curl|wget|gh)\b|\bgit\s+(clone|fetch|pull)\b|\bsupabase\b[^\n]*\bquery\b/;
const IN_CODE = new RegExp([...WEB, ...VISITOR_DATA_TOOLS, "mcp__", "read_mcp_resource"].join("|"));

const text = (v: unknown) => (typeof v === "string" ? v : "");

export function isForeignCall(name: string, args: unknown, result: string): boolean {
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  if (WEB.has(name) || carriesVisitorData(name, result) || carriesConnectorResults({ name })) return true;
  if (name === "Write" || name === "Edit" || name === "MultiEdit") return false; // it wrote those words itself
  if (Object.values(a).some((v) => INBOX.test(text(v)))) return true;
  if (name === "bash") return GOES_OUT.test(text(a.command));
  if (name === RUN_CODE_TOOL) return Object.values(a).some((v) => IN_CODE.test(text(v)) || GOES_OUT.test(text(v)));
  return /^https?:\/\//.test(text(a.url));
}

export function carriesForeignText(messages: readonly Message[]): boolean {
  return messages.some(
    (m) =>
      m.functionCalls?.some((c) => isForeignCall(c.name, c.args, "")) ||
      m.functionResponses?.some((r) => isForeignCall(r.name, null, JSON.stringify(r.response ?? ""))),
  );
}
