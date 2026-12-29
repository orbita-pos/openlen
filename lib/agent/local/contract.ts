// WHAT LEN DESKTOP AND THE SERVER SAY TO EACH OTHER when Len works in a folder (spec local 2026-12-26-len-en-local-design,
// §4): one call to the model at a time. The app carries this same file inside, so nothing here may import the server.
import type { Message, StreamEvent } from "@/lib/ai-gateway";
import type { AgentMode } from "@/lib/agent/dynamis";
import type { NivelEsfuerzo } from "@/lib/agent/esfuerzo";
import type { CompactionPolicy } from "@/lib/agent/compaction/policy";

/** Raised when an app of before would no longer be understood. */
export const LOCAL_CONTRACT = 1;
export const MAX_CALL_BYTES = 8 * 1024 * 1024;
export const MAX_EXTRAS = 16;
export const MAX_EXTRAS_CHARS = 32 * 1024;
export const MAX_INSTRUCTIONS_CHARS = 40 * 1024;
export const MAX_SKILLS_CHARS = 12 * 1024;
export const MAX_CONNECTOR_TOOLS = 128;
/** The names the app gives to its own tools: nothing else can be declared from outside. */
export const EXTRA_NAME = /^mcp__[a-zA-Z0-9_-]{1,120}$/;
export const LOCAL_WEB_TOOLS = ["web_search", "web_fetch"] as const;
export type LocalWebTool = (typeof LOCAL_WEB_TOOLS)[number];
/** Asked where the web's tools are, by the app and not by Len: what the person has in OpenLen. */
export const LOCAL_LISTS = ["skills", "connectors"] as const;

/** The person's connectors in a call, as the server knows them. */
export interface LocalConnectors {
  readonly tools: readonly Record<string, unknown>[];
  readonly instructions: string;
  /** Those that need the person to sign in again. */
  readonly waiting: readonly string[];
}

export interface LocalExtra {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface LocalPlace {
  readonly cwd: string;
  readonly platform: string;
  readonly instructions: string | null;
  /** The skills there are, a line each. */
  readonly skills?: string | null;
}

export interface LocalCall {
  readonly v: number;
  /** Of this call: asked again with the same one, it is the same answer and is paid once. */
  readonly id: string;
  /** Of the conversation: whoever serves it keeps it in cache by it. */
  readonly chat: string;
  readonly mode: AgentMode;
  /** `close`: the same tools, and none can be used (the summary, the last word). */
  readonly kind: "step" | "close";
  readonly plan: boolean;
  readonly shell: "bash" | "powershell";
  readonly place: LocalPlace;
  readonly extras: readonly LocalExtra[];
  /** Without a system message: that one is the server's. */
  readonly messages: readonly Message[];
  readonly unlock?: "high";
  /** How much it thinks, when the person has chosen it for this chat. */
  readonly effort?: NivelEsfuerzo;
  /** The names of the person's connectors' tools that the app knows how to ask for. */
  readonly connectors?: readonly string[];
}

export type LocalLine = StreamEvent | { readonly type: "charged"; readonly centicredits: number; readonly balance: number };

/** What the app is told before anything is sent. */
export interface LocalOffer {
  readonly v: number;
  /** Always the same for the person, and only for this: the app keeps their conversations apart from another's. */
  readonly who: string;
  readonly modes: readonly { readonly id: AgentMode; readonly name: string; readonly compaction: CompactionPolicy; readonly efforts?: readonly NivelEsfuerzo[] }[];
  /** What it thinks when nobody chooses. */
  readonly effort?: NivelEsfuerzo;
  readonly balance: number;
  readonly allotment: number;
}

export type LocalRefusal = "unauthorized" | "off" | "update_app" | "too_big" | "invalid" | "no_credits" | "plan" | "busy" | "id_reused";
