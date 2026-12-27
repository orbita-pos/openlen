// LEN AS THE APP'S FIFTH AGENT: what it answers of the ACP.
import { randomUUID } from "node:crypto";
import type { Readable, Writable } from "node:stream";
import type { LocalOffer } from "@/lib/agent/local/contract";
import { AppTools } from "./app-tools";
import { realOf } from "./paths";
import { connect, RpcError } from "./rpc";
import { CODES, Session, type Block, type Computer } from "./session";
import { Store } from "./store";
import type { Refusal } from "./brain";

export function serve(o: { input: Readable; output: Writable; home: string; version: string; computer: Computer; closed(): void }): void {
  const sessions = new Map<string, Session>();
  const its = (params: Record<string, unknown>): Session => {
    const session = sessions.get(String(params.sessionId));
    if (!session) throw new RpcError(-32002, "There is no such conversation.");
    return session;
  };

  const open = async (params: Record<string, unknown>, id: string, store: () => Store | null) => {
    const said = await host.request<{ status: number; body?: LocalOffer & { code?: string } }>("_openlen/offer", {});
    if (said.status !== 200 || !said.body?.modes?.length) {
      const code = (said.body?.code ?? (said.status === 0 ? "network" : said.status === 404 ? "off" : "server")) as Refusal;
      throw new RpcError(CODES[code] ?? CODES.server, "");
    }
    const cwd = realOf(String(params.cwd));
    if (!cwd) throw new RpcError(-32602, "That folder isn't there.");
    const kept = store();
    if (!kept) throw new RpcError(-32002, "There is no such conversation.");
    const apps = new AppTools();
    await apps.open(params.mcpServers);
    const more = Array.isArray(params.additionalDirectories) ? params.additionalDirectories.map(String) : [];
    const session = new Session(id, cwd, more, { host, offer: said.body, store: kept, computer: o.computer, apps, version: o.version });
    sessions.set(id, session);
    host.notify("session/update", {
      sessionId: id,
      update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "Summarize the conversation to make room", input: { hint: "what to keep" } }] },
    });
    return { sessionId: id, configOptions: session.options };
  };

  const host = connect(
    o.input,
    o.output,
    (method, params) => {
      switch (method) {
        case "initialize":
          return {
            protocolVersion: 1,
            agentInfo: { name: "len", version: o.version },
            agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true }, mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } },
            _meta: { steering: { supported: true } },
          };
        case "session/new": {
          const id = randomUUID();
          return open(params, id, () => Store.create(o.home, id));
        }
        case "session/resume": {
          const id = String(params.sessionId);
          return open(params, id, () => Store.open(o.home, id));
        }
        case "session/prompt":
          return its(params).prompt(params.prompt as Block[]);
        case "session/cancel":
          return its(params).cancel();
        case "session/set_mode":
          its(params).setMode(params.modeId);
          return {};
        case "session/set_config_option":
          if (params.configId !== "model") throw new RpcError(-32602, "unknown option");
          its(params).setModel(params.value);
          return { configOptions: its(params).options };
        case "_session/steering":
          return { outcome: its(params).steer(params.prompt as Block[]) ? "injected" : "promptRequired" };
        case "_openlen/line":
          for (const session of sessions.values()) session.line(params.id, params.line);
          return null;
        default:
          throw new RpcError(-32601, "Method not found");
      }
    },
    () => void Promise.all([...sessions.values()].map((s) => s.close())).finally(o.closed),
  );
}
