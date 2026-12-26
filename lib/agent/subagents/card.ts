// The run a `subagent` launch card names (spec local 2026-11-01-subagentes-de-len, §4.8): the chat's card
// follows it, also after a reload. It travels in the turn's cards, which the client saves back, so it is
// cleaned like any other field there. Pure and client-safe.

import { SEND_MESSAGE_TOOL, SUBAGENT_FORK_TOOL, SUBAGENT_TOOL } from "./enabled";

/** The one model a subagent can be given (./spark.ts): Len Spark, `mode: "mini"` inside. */
export const SPARK_MODEL = "len-spark" as const;
export type SubagentModel = typeof SPARK_MODEL;
/** What people read on its card: a product name, the same in every language. */
export const SPARK_NAME = "Len Spark";

export interface SubagentRef {
  readonly id: string;
  readonly preset: string;
  /** Present when it runs in Len Spark. */
  readonly model?: SubagentModel;
}

/** The actions that carry a run's card when they name one: a launch, a fork, and a message that woke a child. */
export const SUBAGENT_CARD_TOOLS: ReadonlySet<string> = new Set([SUBAGENT_TOOL, SUBAGENT_FORK_TOOL, SEND_MESSAGE_TOOL, "skill"]);

const ID = /^[\w-]{1,64}$/;
const PRESET = /^[\w-]{1,64}$/;

export function subagentRefFrom(v: unknown): SubagentRef | null {
  if (!v || typeof v !== "object") return null;
  const { id, preset, model } = v as { id?: unknown; preset?: unknown; model?: unknown };
  return typeof id === "string" && ID.test(id) && typeof preset === "string" && PRESET.test(preset)
    ? { id, preset, ...(model === SPARK_MODEL ? { model } : {}) }
    : null;
}
