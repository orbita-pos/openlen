// THE PERSON'S CONNECTORS for the Len that works in a folder: the ones they have in OpenLen (`~/.len/mcp.json`), with
// their keys, which never leave the server. The app is told their names; the server declares them and makes each call.
// Signing in, and adding one, are the web's.
import { connectorsEnabled } from "@/lib/mcp-connectors/enabled";
import { AUTHENTICATE_TOOL } from "@/lib/mcp-connectors/tool-names";
import type { TurnConnectors } from "@/lib/mcp-connectors/turn";
import { CLAVE_TOOL_RESULT } from "@/lib/agent/ficheros/resultado";
import type { ToolOutcome } from "@/lib/agent/tools";
import { EXTRA_NAME, type LocalConnectors } from "./contract";

async function mine(userId: string): Promise<TurnConnectors | null> {
  if (!connectorsEnabled()) return null;
  const [{ connectorsForTurn }, { realTurnDeps }] = await Promise.all([import("@/lib/mcp-connectors/turn"), import("@/lib/mcp-connectors/real")]);
  return connectorsForTurn(userId, realTurnDeps());
}

const isIts = (name: string): boolean => EXTRA_NAME.test(name) && !name.endsWith(`__${AUTHENTICATE_TOOL}`);

/** The names there are now, before a message. What has to be asked of its server again is, meanwhile. */
export async function connectorNames(userId: string): Promise<string[]> {
  const its = await mine(userId);
  if (!its) return [];
  if (its.toMount.length > 0) void import("@/lib/mcp-connectors/real").then(({ mountInBackground }) => mountInBackground(userId, its.toMount)).catch(() => {});
  return its.declarations.map((d) => String(d.name)).filter(isIts);
}

/** Of the ones the app knows, those there still are (nothing if it never asked): how they are declared, and what their servers say of them. */
export async function declaredConnectors(userId: string, known: readonly string[] | undefined): Promise<LocalConnectors | null> {
  const its = known ? await mine(userId) : null;
  if (!known || !its) return null;
  const names = new Set(known.filter(isIts));
  const tools = its.declarations.filter((d) => names.has(String(d.name)));
  const waiting = [...(its.needsAuth?.keys() ?? [])];
  return tools.length + waiting.length > 0 ? { tools, instructions: its.instructions ?? "", waiting } : null;
}

export async function callConnector(userId: string, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Pick<ToolOutcome, "response" | "images">> {
  const its = isIts(name) ? await mine(userId) : null;
  if (!its?.routes.has(name)) return said(false, `${name} isn't connected now.`);
  const [{ TurnConnections }, { realCallDeps }] = await Promise.all([import("@/lib/mcp-connectors/turn"), import("@/lib/mcp-connectors/real")]);
  const connections = new TurnConnections(userId, its, realCallDeps(), { attended: false });
  try {
    const { response, images } = await connections.call(name, args, signal);
    const pieces = Array.isArray(response.content) ? (response.content as { type?: string; text?: string }[]) : [];
    const text = pieces.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n");
    return { ...said(response.isError !== true, text || (images ? "The image follows." : "(nothing)")), ...(images ? { images } : {}) };
  } finally {
    await connections.closeAll().catch(() => {});
  }
}

const said = (ok: boolean, text: string) => ({ response: ok ? { ok, [CLAVE_TOOL_RESULT]: text } : { ok, error: text.slice(0, 400), [CLAVE_TOOL_RESULT]: text } });
