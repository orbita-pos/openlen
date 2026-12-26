// The agents on the person's computer as types of Len's `subagent` tool: announced in a message like the person's own
// types (../subagents/agent-listing.ts), never in the declaration, and only in the turns that bring them.
//
// Pure.
import type { AgentDefinition } from "@/lib/agent/subagents/agent-file";

import type { LocalAgent, TurnTeam } from "./enabled";

const NAMES: Record<LocalAgent, string> = { gemini: "Gemini" };

const definition = (name: LocalAgent): AgentDefinition => ({
  name,
  description: `${NAMES[name]} on the person's computer. It can read and change files in the folder they chose, with their permission, and spends their own ${NAMES[name]} plan. It sees neither this conversation nor the OpenLen project. Use it only for what needs that folder.`,
  tools: ["its own, in that folder"],
  disallowedTools: [],
  skills: [],
  model: null,
  effort: null,
  maxTurns: null,
  omitLenMd: true,
  omitBasePrompt: true,
  isolation: null,
  readOnly: false,
  initialPrompt: null,
  body: "",
});

export function localAgentTypes(team: TurnTeam | null): readonly AgentDefinition[] {
  return team ? team.agents.map(definition) : [];
}

/** What the agent reads: Len's task first, so its chat is named after it, then who asks. */
export function taskText(prompt: string): string {
  return `${prompt}\n\n---\nThis task comes from Len, the person's assistant in OpenLen. Work only in this folder. Answer with one complete text: Len gets nothing else. Don't publish, send or upload anything.`;
}
