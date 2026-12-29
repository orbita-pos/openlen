// WHAT AN ASSISTANT'S ANSWER TO A VISITOR COSTS ITS OWNER (29/12): the person's own assistants answer with Len Spark, so
// it is what the providers charged OpenLen; the list rate when the account doesn't have Spark or the cost isn't known.
import "server-only";

import { miniAvailable } from "@/lib/agent/len-mini";
import { creditsForTurnMode, creditsForUsage, type ServedBy, type TurnUsage } from "@/lib/credits";
import { creditRateForRole, roleForOperation } from "@/lib/generation/model-policy";

export function assistantPrice(o: {
  readonly ownerId: string;
  readonly operation: "assistant_visitor" | "assistant_requests";
  readonly usage: TurnUsage;
  readonly uses: readonly ServedBy[];
  readonly at: Date;
}): { readonly centicredits: number; readonly listCenticredits: number } {
  const rate = creditRateForRole(roleForOperation(o.operation));
  return {
    centicredits: creditsForTurnMode(miniAvailable({ userId: o.ownerId }) ? "mini" : "len", o.usage, rate, o.uses, o.at),
    listCenticredits: creditsForUsage(o.usage.inputTokens, o.usage.outputTokens, rate, o.usage.cachedTokens),
  };
}
