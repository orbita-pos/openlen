// LEN CALLS LEN SPARK: a subagent that runs in Len Spark (`mode: "mini"`, lib/agent/len-mini.ts) while its Len goes
// on in his own mode, as Claude Code's Agent tool takes `model` to run one agent on Sonnet or Haiku. Asked in the
// call (`model: "len-spark"`) or fixed in a custom type's file; without either, the child runs in Len's mode as always.
//
// Only accounts with Len Spark have it, and `OPENLEN_SUBAGENT_SPARK=0` turns it off alone: the parameter is then not
// declared and a type's `model` is ignored.
//
// Cache effect: the parameter is in `subagent`'s declaration by account, never by mode, so switching between Len and
// Len Spark in a chat keeps its prefix.
import { miniAvailable } from "@/lib/agent/len-mini";

export { SPARK_MODEL, type SubagentModel } from "./card";

export function sparkSubagentsAvailable(
  access: { readonly userId?: string | null },
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return env.OPENLEN_SUBAGENT_SPARK?.trim() !== "0" && miniAvailable(access, env);
}
