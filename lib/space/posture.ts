// LEN IN THE PERSON'S SPACE (spec local 2026-11-19-agentes-para-todos, §6.3): the space holds the person's agents and
// their files; it has no pages and nothing is published from it. The details live in the `agent-creation` skill, loaded
// when needed, as the tool posture leaves its own to `tool-development`.
//
// Cache effect: only in the space does the system prompt gain this section and the tool list drop page-only tools; every other prompt and tool list stays byte for byte.

import { CONNECT_EMAIL_DOMAIN, REQUEST_SECRETS } from "@/lib/agent/ask-user-question";
import { CONNECT_SHOPIFY_STORE } from "@/lib/agent/connect-shopify-store";
import { CONVERTIR_EN_APP } from "@/lib/agent/convertir-en-app";
import { SET_FORM_AUTO_REPLY } from "@/lib/agent/form-auto-reply";
import { CREATE_AB_VARIANT } from "@/lib/agent/tools-ab-name";
import { ARTIFACT_TOOLS } from "@/lib/artifacts/tools";
import { ARTIFACT_DATA, PUBLISH_ARTIFACT } from "@/lib/len-artifacts/tools";

export const SPACE_POSTURE = `SPACE POSTURE
This project is the person's private SPACE: where their own agents live — each with its own name, figure, memory and job, that they talk to in its own place — and the files those agents keep. It has no pages and nothing is published from it. When the person asks for an agent of their own (a teacher, a coach, a helper for anything), or to change one they have, load the agent-creation skill first: it says how to write the agent's file in ~/.len/agents/, which skill it carries, and how to hand them the card that creates it. If they ask you for a page, an app, a game or a tool, it belongs in a project of its own: say so, and tell them to start it from the home.`;

export function promptOfSpace(prompt: string): string {
  return `${prompt}\n\n${SPACE_POSTURE}`;
}

/** Website, canvas-page, visitor-inbox and project-deliverable tools that have no meaning in Len's space turns
 *  (never applied to an assistant's own turn, which uses `assistantTools`). */
export const OUT_IN_SPACE: ReadonlySet<string> = new Set([
  "publish",
  "toggle_module",
  "view_page",
  "use_page",
  "find_photo",
  "edit_image",
  "undo_last_change",
  CONVERTIR_EN_APP,
  CREATE_AB_VARIANT,
  REQUEST_SECRETS,
  CONNECT_EMAIL_DOMAIN,
  SET_FORM_AUTO_REPLY,
  CONNECT_SHOPIFY_STORE,
  PUBLISH_ARTIFACT,
  ARTIFACT_DATA,
  "get_visits",
  "list_form_submissions",
  "list_messages",
  "draft_reply",
  ...ARTIFACT_TOOLS,
]);

export function declarationsOfSpace(declarations: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return declarations.filter((d) => !OUT_IN_SPACE.has(String(d.name)));
}
