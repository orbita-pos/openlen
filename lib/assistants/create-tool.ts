// «QUIERO UN ASISTENTE» (spec local 2026-11-06-asistente-propio, §4.4): Len's `create_assistant` offers the owner the
// creator's card. It creates nothing: the owner names it and picks its look on the card (the creator, like Muse), and
// the card's button does the creating (`POST /api/assistants`). If the project already has one, Len hears which. If the
// owner already has one elsewhere (phase 4, step 2), Len hears its name and asks «¿la uso también aquí o creas otro?»;
// the card offers both.
//
// Len may suggest her figure (spec local 2026-11-10-figuras-del-asistente, §5.6): parts of the catalog and a color.
// The creator opens with it; the owner changes anything there, and Len never changes it afterwards.
import { personOf } from "@/lib/agent/person";
import type { AgentSession, ToolOutcome } from "@/lib/agent/tools";
import { DEFAULT_LOOK, checkLook, type FigureCategory, type FigureLook } from "@/lib/figure/look";
import { agentsEnabled } from "@/lib/space/enabled";

import { assistantsEnabled } from "./enabled";
import type { AssistantRow } from "./store";
import { summaryWithLook } from "./suggested-look";

export { suggestedAgentOf, suggestedLookOf } from "./suggested-look";

const PARTS: readonly FigureCategory[] = ["shape", "eyes", "eyewear", "accessory"];

/** WHAT LEN MAY NAME, KEPT HERE ON PURPOSE. Not `offered()`: Len's tool declarations are a cached prefix of every turn
 *  of every person, and a list read from the live catalog would move that prefix each time a shape or a hat is added.
 *  The catalog can grow without Len knowing; teaching him a new entry is adding it here, once, knowingly. An id the
 *  catalog later retires still draws (lib/figure/look.ts), and one it no longer knows is dropped when he names it. */
export const SUGGESTABLE: Readonly<Record<FigureCategory, readonly string[]>> = Object.freeze({
  shape: Object.freeze(["drop", "round", "capsule", "cube", "ears", "heart", "flower", "triangle", "star", "cloud", "diamond", "teardrop", "clover", "cat", "bean"]),
  eyes: Object.freeze(["oval", "round", "dot", "smile", "sleepy", "wink", "sparkle", "cheerful", "calm", "lash"]),
  eyewear: Object.freeze(["none", "round", "shades", "square", "heart", "star", "visor", "catEye"]),
  accessory: Object.freeze(["none", "beret", "beanie", "bow", "crown", "hat", "headphones", "halo", "cap", "wizard", "flower", "sprout", "horns", "chef", "antenna", "party"]),
});
const part = (category: FigureCategory, description: string) => ({ type: "STRING", enum: [...SUGGESTABLE[category]], description });

/** WHAT EACH CHOICE LOOKS LIKE, in words, for Len — in his declaration and in his result (11/11, real turns: he called the
 *  «hat» a «gorro de panadero»; an enum value with no words is whatever the model imagines). As OpenAI's function-calling
 *  guide and Claude Code's own tool descriptions do, each choice says what it is. Kept with SUGGESTABLE, for the same
 *  reason: the cached prefix of his tools moves only when someone teaches him on purpose. */
const WORDS: Readonly<Record<FigureCategory, Readonly<Record<string, string>>>> = {
  shape: {
    drop: "a drop",
    round: "a ball",
    capsule: "a capsule",
    cube: "a soft cube",
    ears: "a ball with two round ears",
    heart: "a heart",
    flower: "a flower",
    triangle: "a soft triangle",
    star: "a five-pointed star",
    cloud: "a fluffy cloud",
    diamond: "a soft diamond",
    teardrop: "a pointed water droplet",
    clover: "a four-leaf clover",
    cat: "a kitty head with pointed ears",
    bean: "a peanut shape",
  },
  eyes: {
    oval: "oval eyes",
    round: "round eyes",
    dot: "two small dot eyes",
    smile: "smiling eyes",
    sleepy: "sleepy, half-closed eyes",
    wink: "winking eyes",
    sparkle: "sparkling eyes",
    cheerful: "cheerful > < eyes",
    calm: "calm horizontal eyes",
    lash: "eyes with eyelashes",
  },
  eyewear: {
    none: "no glasses",
    round: "round glasses",
    shades: "dark sunglasses",
    square: "square glasses",
    heart: "heart-shaped glasses",
    star: "star-shaped glasses",
    visor: "a futuristic cyber visor",
    catEye: "cat-eye sunglasses",
  },
  accessory: {
    none: "nothing on its head",
    beret: "a beret",
    beanie: "a knit beanie with a pompom",
    bow: "a bow",
    crown: "a gold crown",
    hat: "a short top hat with a brim",
    headphones: "headphones",
    halo: "a floating gold halo",
    cap: "a baseball cap",
    wizard: "a pointed wizard hat",
    flower: "a small flower on its head",
    sprout: "a green leaf sprout",
    horns: "two little horns",
    chef: "a white chef's hat",
    antenna: "a robot antenna",
    party: "a party cone hat with a pompom",
  },
};
/** In his declaration, only the choices whose id doesn't say what they look like. */
const HINTS: Readonly<Partial<Record<FigureCategory, Readonly<Record<string, string>>>>> = {
  shape: { round: "ball", ears: "ball with round ears", teardrop: "pointed droplet", cat: "pointed kitty ears", bean: "peanut" },
  eyes: { dot: "small dots", smile: "smiling arcs", sleepy: "half-closed", wink: "winking", sparkle: "bright glints", cheerful: "> < arcs", calm: "horizontal lines", lash: "eyelashes" },
  eyewear: { round: "round glasses", shades: "dark sunglasses", square: "square glasses", heart: "heart glasses", star: "star glasses", visor: "cyber visor", catEye: "cat-eye glasses" },
  accessory: { beanie: "knit cap + pompom", hat: "a short top hat with a brim", cap: "baseball cap", wizard: "wizard hat", flower: "blossom", sprout: "leaf sprout", chef: "white toque", antenna: "robot antenna", party: "party cone" },
};
const listed = (category: FigureCategory) => SUGGESTABLE[category].map((id) => (HINTS[category]?.[id] ? `${id} (${HINTS[category]![id]})` : id)).join(", ");

export const CREATE_ASSISTANT = "create_assistant";

export const CREATE_ASSISTANT_DECLARATION = {
  name: CREATE_ASSISTANT,
  description:
    "Shows the owner a card for their own assistant: a chat assistant with a name and a figure that answers the visitors of this page or app, in a chat bubble OpenLen adds when it is published, and talks with the owner about their business. " +
    "Call it when they ask for an assistant, a chatbot or an AI that answers people, one of theirs included: on the card they use one they already have or create one, and pick its name and look. This creates nothing by itself. " +
    "For a non-business personal agent (teacher, coach, helper), load the agent-creation skill first, write ~/.len/agents/<name>.md, and pass agent. " +
    "Optional figure parts prefill the card (omitted parts stay plain); the result states the exact look shown.",
  parameters: {
    type: "OBJECT",
    properties: {
      shape: part("shape", `Optional body: ${listed("shape")}.`),
      eyes: part("eyes", `Optional: ${listed("eyes")}.`),
      eyewear: part("eyewear", `Optional: ${listed("eyewear")}. Left out, none.`),
      accessory: part("accessory", `Optional headwear: ${listed("accessory")}. Left out, none.`),
      color: { type: "STRING", description: "Optional #RRGGBB (defaults to page accent)." },
      agent: {
        type: "STRING",
        description: "Optional ~/.len/agents/<name>.md slug (write valid file first via agent-creation skill).",
      },
    },
  },
} as const;

/** The card's figure in words, for Len to describe it as it is. */
function lookInWords(look: FigureLook): string {
  const say = (category: FigureCategory, id: string) => WORDS[category][id] ?? id;
  return `${say("shape", look.shape)}, ${say("eyes", look.eyes)}, ${say("eyewear", look.eyewear)}, ${say("accessory", look.accessory)}, in ${look.color}`;
}

/** Where it answers visitors, said with every card that puts it on a page: without it Len built a chat of his own beside
 *  it (29/12, Jesús's app), and the canvas never shows the bubble. */
const ON_THE_PAGE =
  "Once chosen on the card it answers visitors by itself, in the chat bubble OpenLen adds to the published site: it shows after the next publish, never on the canvas. There is no chat to build.";

export interface CreateAssistantDeps {
  assistantOfProject(projectId: string): Promise<Pick<AssistantRow, "name" | "slug"> | null>;
  /** Whether it is on that project's page («En mi página»). */
  isOnPage(projectId: string): Promise<boolean>;
  /** The person's own, newest first. */
  assistantsOf(personId: string): Promise<Pick<AssistantRow, "name" | "slug">[]>;
  /** The accent of the project's page (#rrggbb), when it has one. */
  accentOf(projectId: string): Promise<string | null>;
  /** What is wrong with naming this agent file of the person's (lib/assistants/agent-file.ts), or null. */
  agentTypeProblem(personId: string, agentType: string): Promise<string | null>;
}

async function storeDeps(): Promise<CreateAssistantDeps> {
  const store = await import("./store");
  return {
    assistantOfProject: store.assistantOfProject,
    isOnPage: async (projectId) => (await (await import("./visitor/store")).assistantOnPage(projectId)) !== null,
    assistantsOf: store.assistantsOf,
    accentOf: async (projectId) => {
      const [{ pageHtmlOf }, { detectSiteAccent }] = await Promise.all([import("./projects"), import("@/lib/publish/site-accent")]);
      return detectSiteAccent((await pageHtmlOf(projectId)) ?? "");
    },
    agentTypeProblem: async (personId, agentType) => (await import("./agent-file")).agentTypeProblem(personId, agentType),
  };
}

/** The look the creator opens with: each part Len named that the catalog has, in his color or else the page's accent.
 *  A part it does not have is left out, never an error. What he leaves out is the plain default — no glasses, nothing
 *  on its head — never a draw (11/11, real turns: four calls of four left eyewear out, and a random draw put glasses on
 *  her that he never heard of). An optional parameter left out is its default, as in a JSON schema. */
async function suggestedLook(args: Record<string, unknown>, projectId: string, d: CreateAssistantDeps): Promise<FigureLook> {
  let look: FigureLook = DEFAULT_LOOK;
  const take = (patch: Record<string, unknown>) => {
    const next = checkLook({ ...look, ...patch });
    if (next.ok) look = next.value;
  };
  for (const category of PARTS) if (typeof args[category] === "string") take({ [category]: args[category] });
  // His color when it is one; otherwise the page's accent; otherwise the look's own.
  if (typeof args.color === "string" && checkLook({ ...look, color: args.color }).ok) take({ color: args.color });
  else take({ color: await d.accentOf(projectId).catch(() => null) });
  return look;
}

export async function runCreateAssistant(session: AgentSession, args: Record<string, unknown> = {}, deps?: CreateAssistantDeps): Promise<ToolOutcome> {
  if (session.assistant) return { response: { ok: false, error: "not_available", message: "Only Len offers a new assistant." } };
  if (!assistantsEnabled()) return { response: { ok: false, error: "assistants_off", message: "Assistants are turned off right now." } };
  const d = deps ?? (await storeDeps());
  // The agent file Len wrote (spec local 2026-11-19-agentes-para-todos, §6.3): the person's, checked before any card. It
  // lives in their space, so with agents off there is nowhere to keep it.
  const agent = typeof args.agent === "string" && args.agent.trim() ? args.agent.trim() : null;
  if (agent) {
    if (!agentsEnabled()) return { response: { ok: false, error: "agents_off", message: "Agents of their own are turned off right now: offer the card without agent." } };
    const problem = await d.agentTypeProblem(personOf(session), agent);
    if (problem) {
      return { response: { ok: false, error: `agent_${problem}`, message: `~/.len/agents/${agent}.md is ${problem === "missing" ? "not there: write it first" : problem === "reserved" ? "a reserved name: pick another" : "not a valid agent file: read it, fix it, and call again"}.` } };
    }
  }
  const existing = await d.assistantOfProject(session.projectId);
  if (existing && !agent) {
    const where = (await d.isOnPage(session.projectId))
      ? "It answers visitors in the chat bubble of the published site, never on the canvas: if they don't see it, publish."
      : `It is not on the site: the owner turns on «En mi página» in its place (/assistant/${existing.slug}) and publishes, and it answers visitors in a chat bubble.`;
    return {
      response: { ok: false, error: "project_has_assistant", assistant: { name: existing.name, slug: existing.slug }, message: `This project already has its assistant, ${existing.name}. ${where} There is no chat to build.` },
    };
  }
  // The card creates it attending no page: asked in the person's space, which is no page, or — for an agent file — on a
  // page that keeps its own assistant; the person puts it there later, from its place.
  const noPage = session.space === true || Boolean(existing);
  // The session's user is the project's owner (a member never gets this tool): their own assistants, elsewhere. An agent
  // file is a new agent, and the space is no page to use one on: then the card only creates.
  const theirs = agent || session.space ? [] : (await d.assistantsOf(session.userId)).map((a) => ({ name: a.name, slug: a.slug }));
  const look = await suggestedLook(args, session.projectId, d);
  // What the card shows, said back as it is — like Claude Code's Edit answering with what the file now says — so what he
  // tells the owner is what they see (11/11: he described a «gorro de panadero» over a top hat, and glasses he never chose).
  const opens = `If a new one is created, the card opens with its figure as ${lookInWords(look)}. If you mention the figure, say exactly that; the owner can change any part on the card.`;
  const tool_result = existing
    ? `This page already has its assistant, ${existing.name}, so the card creates this agent in the owner's space without attending this page. To put it here instead, they open its place and use «Atender una página», which asks before replacing ${existing.name}. ${opens}`
    : theirs.length
      ? `The owner already has ${theirs.map((a) => a.name).join(", ")}. Ask them whether to use ${theirs.length > 1 ? "one of them" : theirs[0]!.name} here too or create another: the card under your answer offers both. ${ON_THE_PAGE} ${opens}`
      : `The owner now sees the card to create their assistant: they pick its name and its look there. ${noPage ? "" : `${ON_THE_PAGE} `}${opens}`;
  return {
    response: { ok: true, card: "assistant_create", ...(theirs.length ? { existing: theirs } : {}), tool_result },
    action: { tool: CREATE_ASSISTANT, ok: true, summary: summaryWithLook(look, { agent, noPage }) },
  };
}
