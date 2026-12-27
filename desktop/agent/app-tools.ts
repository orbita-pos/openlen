// THE APP'S OWN TOOLS (the browser and the other chats), from the small server it opens in this computer for this chat. No other
// server is spoken to, whatever address is given.
import { request } from "node:http";
import type { ToolOutcome } from "@/lib/agent/tools";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import { EXTRA_NAME, MAX_EXTRAS, type LocalExtra } from "@/lib/agent/local/contract";

export interface AppServer {
  readonly name: string;
  readonly url: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
}
interface Tool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema?: Record<string, unknown>;
}
interface Piece {
  readonly type: string;
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
}

export class AppTools {
  readonly extras: LocalExtra[] = [];
  private readonly from = new Map<string, { server: AppServer; tool: string }>();
  private last = 0;

  async open(servers: unknown): Promise<void> {
    for (const server of Array.isArray(servers) ? (servers as AppServer[]) : []) {
      if (!isHere(server)) continue;
      try {
        await this.ask(server, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "len", version: "1" } });
        const { tools } = (await this.ask(server, "tools/list", {})) as { tools: Tool[] };
        for (const tool of tools) {
          const name = `mcp__${server.name}__${tool.name}`;
          if (!EXTRA_NAME.test(name) || this.from.has(name) || this.extras.length >= MAX_EXTRAS) continue;
          this.from.set(name, { server, tool: tool.name });
          this.extras.push({ name, description: tool.description ?? "", parameters: tool.inputSchema ?? { type: "object", properties: {} } });
        }
      } catch {
        // Without them the chat goes on.
      }
    }
  }

  async run(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolOutcome> {
    const its = this.from.get(name);
    if (!its) return said(false, `${name} isn't here now.`);
    try {
      const done = (await this.ask(its.server, "tools/call", { name: its.tool, arguments: args }, signal)) as { content?: Piece[]; isError?: boolean };
      const pieces = done.content ?? [];
      const text = pieces.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n");
      const images = pieces.flatMap((p) => (p.type === "image" && p.data && p.mimeType ? [{ mimeType: p.mimeType, dataBase64: p.data }] : []));
      return { ...said(done.isError !== true, text || (images.length > 0 ? "The image follows." : "(nothing)")), ...(images.length > 0 ? { images } : {}) };
    } catch (err) {
      return said(false, signal.aborted ? "Stopped by the user." : `Len Desktop didn't answer: ${err instanceof Error ? err.message : "failed"}`);
    }
  }

  /** The person may take their time to say yes: it waits as long as it takes. */
  private ask(server: AppServer, method: string, params: object, signal?: AbortSignal): Promise<unknown> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: ++this.last, method, params });
    const headers = Object.fromEntries(server.headers.map((h) => [h.name, h.value]));
    return new Promise((yes, no) => {
      const asked = request(server.url, { method: "POST", signal, headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream", "content-length": Buffer.byteLength(body) } }, (res) => {
        const parts: Buffer[] = [];
        res.on("data", (part: Buffer) => parts.push(part));
        res.on("error", no);
        res.on("end", () => {
          try {
            const answer = JSON.parse(Buffer.concat(parts).toString("utf8")) as { result?: unknown; error?: { message: string } };
            if (answer.error) no(new Error(answer.error.message));
            else yes(answer.result);
          } catch {
            no(new Error(`status ${res.statusCode}`));
          }
        });
      });
      asked.on("error", no);
      asked.end(body);
    });
  }
}

const said = (ok: boolean, text: string): ToolOutcome => ({ response: ok ? { ok, [CLAVE_TOOL_RESULT]: text } : { ok, error: text.slice(0, 400), [CLAVE_TOOL_RESULT]: text } });

function isHere(server: AppServer): boolean {
  try {
    const url = new URL(server.url);
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && /^[\w-]{1,40}$/.test(server.name) && Array.isArray(server.headers);
  } catch {
    return false;
  }
}
