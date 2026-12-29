// WHAT LEN DOES, as the window is told: with Claude Code's names, which are the ones it already understands.
import { relative } from "node:path";
import type { ToolOutcome } from "@/lib/agent/tools";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import type { Change } from "./disk";
import { absolute } from "./paths";

export type Content = { readonly type: "diff"; path: string; oldText: string | null; newText: string } | { readonly type: "content"; content: { type: "text"; text: string } };
export interface Step {
  readonly toolCallId: string;
  readonly title: string;
  readonly kind: "read" | "search" | "edit" | "execute" | "fetch" | "other";
  readonly rawInput?: Record<string, unknown>;
  readonly content?: Content[];
  readonly locations?: { path: string; line?: number }[];
  readonly _meta: { claudeCode: { toolName: string } };
}
const SHOWN = 20_000;
const AROUND = 3;

const NAMES: Readonly<Record<string, string>> = { bash: "Bash", powershell: "PowerShell", bash_output: "BashOutput", kill_shell: "KillShell", web_search: "WebSearch", web_fetch: "WebFetch" };

export function stepOf(toolCallId: string, tool: string, args: Readonly<Record<string, unknown>>, cwd: string): Step {
  const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  const path = text("file_path") || text("path");
  const whole = path ? absolute(path, cwd) : null;
  const at = whole && "path" in whole ? whole.path : null;
  const near = at ? (/^\.\.|^[a-zA-Z]:/.test(relative(cwd, at)) ? at : relative(cwd, at) || ".") : path;
  const base = { toolCallId, rawInput: { ...args }, ...(at ? { locations: [{ path: at }] } : {}), _meta: { claudeCode: { toolName: NAMES[tool] ?? tool } } };
  switch (tool) {
    case "Read":
      return { ...base, kind: "read", title: `Read ${near}` };
    case "Glob":
    case "Grep":
      return { ...base, kind: "search", title: `${tool} ${text("pattern")}${path ? ` in ${near}` : ""}` };
    case "Edit":
    case "MultiEdit":
    case "Write": {
      // The change says it.
      const { rawInput: _said, ...rest } = base;
      return { ...rest, kind: "edit", title: `${tool === "Write" ? "Write" : "Edit"} ${near}` };
    }
    case "bash":
    case "powershell":
      return { ...base, kind: "execute", title: text("command").trim() || tool };
    case "bash_output":
      return { ...base, kind: "read", title: `Output of ${text("id")}` };
    case "kill_shell":
      return { ...base, kind: "execute", title: `End ${text("id")}` };
    case "web_search":
      return { ...base, kind: "fetch", title: `Search the web: ${text("query")}` };
    case "web_fetch":
      return { ...base, kind: "fetch", title: `Read ${text("url")}` };
    default:
      return { ...base, kind: "other", title: tool.replace(/^mcp__[^_]+(?:_[^_]+)*__/, "") };
  }
}

/** One of a connector's says whose it is. */
export const serviceTitle = (tool: string): string => tool.replace(/^mcp__(.+?)__/, "$1: ");

/** The part of the file that changes, with a few lines around. */
export function changeOf({ path, before, after }: Change): { content: Content[]; locations: { path: string; line: number }[] } {
  if (before === null) return { content: [{ type: "diff", path, oldText: null, newText: after }], locations: [{ path, line: 1 }] };
  const [old, now] = [before.split("\n"), after.split("\n")];
  let top = 0;
  while (top < old.length && top < now.length && old[top] === now[top]) top += 1;
  let end = 0;
  while (end < old.length - top && end < now.length - top && old[old.length - 1 - end] === now[now.length - 1 - end]) end += 1;
  const from = Math.max(0, top - AROUND);
  const to = Math.max(0, end - AROUND);
  const part = (lines: string[]) => lines.slice(from, lines.length - to).join("\n");
  return { content: [{ type: "diff", path, oldText: part(old), newText: part(now) }], locations: [{ path, line: from + 1 }] };
}

export function saidBy(outcome: ToolOutcome): Content[] {
  const said = outcome.response[CLAVE_TOOL_RESULT] ?? outcome.response.error;
  if (typeof said !== "string" || said === "") return [];
  return [{ type: "content", content: { type: "text", text: said.length > SHOWN ? `${said.slice(0, SHOWN)}\n…` : said } }];
}
