import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentSession } from "@/lib/agent/tools";
import { childToolDeclarations } from "@/lib/agent/subagents/presets";

import { assistantTools } from "./agent";
import { DEFAULT_LOOK, checkLook } from "@/lib/figure/look";

import { CREATE_ASSISTANT, CREATE_ASSISTANT_DECLARATION, SUGGESTABLE, runCreateAssistant, suggestedAgentOf, suggestedLookOf } from "./create-tool";

const LEN = { projectId: "p1", userId: "u1" } as unknown as AgentSession;
const LUCIA = { id: "a1", name: "Lucía", slug: "lucia" };
const none = { assistantOfProject: async () => null, isOnPage: async () => true, assistantsOf: async () => [], accentOf: async () => null, agentTypeProblem: async () => null };

describe("create_assistant", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("offers the card when the project has no assistant", async () => {
    const out = await runCreateAssistant(LEN, {}, none);
    expect(out.response).toMatchObject({ ok: true, card: "assistant_create" });
    expect((out.response as { existing?: unknown }).existing).toBeUndefined();
    expect(out.action).toMatchObject({ tool: CREATE_ASSISTANT, ok: true });
  });

  // Phase 4 (spec §4.4, step 2): «Ya tienes a Lucía. ¿La uso también aquí o creas uno nuevo?»
  it("with an assistant elsewhere, Len hears its name and asks before making another", async () => {
    const seen: string[] = [];
    const out = await runCreateAssistant(LEN, {}, { ...none, assistantsOf: async (personId) => (seen.push(personId), [LUCIA as never]) });
    expect(seen).toEqual(["u1"]);
    expect(out.response).toMatchObject({ ok: true, card: "assistant_create", existing: [{ name: "Lucía", slug: "lucia" }] });
    const said = String((out.response as { tool_result?: string }).tool_result);
    expect(said).toContain("Lucía");
    expect(said).toMatch(/use .* here too or create another/i);
    expect(out.action).toMatchObject({ tool: CREATE_ASSISTANT, ok: true });
  });

  // AGENTS FOR EVERYONE (spec local 2026-11-19-agentes-para-todos, §6.3): Len names the agent file he wrote.
  describe("with the agent file Len wrote", () => {
    const withFile = (problem: string | null) => ({ ...none, agentTypeProblem: async () => problem });

    it("declares an optional agent", () => {
      const props = CREATE_ASSISTANT_DECLARATION.parameters.properties as Record<string, { type: string }>;
      expect(props.agent?.type).toBe("STRING");
      expect((CREATE_ASSISTANT_DECLARATION.parameters as { required?: string[] }).required ?? []).not.toContain("agent");
    });

    it("🔴 a file that is missing or broken is refused and no card shows", async () => {
      const out = await runCreateAssistant(LEN, { agent: "mr-smith" }, withFile("missing"));
      expect(out.response).toMatchObject({ ok: false, error: "agent_missing" });
      expect(out.action).toBeUndefined();
    });

    it("the card carries the file, and from the person's space it creates it with no page", async () => {
      const out = await runCreateAssistant({ ...LEN, space: true } as AgentSession, { agent: "mr-smith" }, withFile(null));
      expect(out.response).toMatchObject({ ok: true, card: "assistant_create" });
      expect(suggestedAgentOf(out.action!.summary)).toEqual({ agent: "mr-smith", noPage: true });
      expect(suggestedLookOf(out.action!.summary)).toBeDefined();
    });

    // Final review, finding 4: on a page that keeps its own assistant, the agent is still made — in the space, attending
    // no page — and Len says how to put it there.
    it("🔴 on a page that has its assistant, the agent's card still shows: it is made with no page, and Len says how to put it there", async () => {
      const out = await runCreateAssistant(LEN, { agent: "mr-smith" }, { ...withFile(null), assistantOfProject: async () => LUCIA as never });
      expect(out.response).toMatchObject({ ok: true, card: "assistant_create" });
      expect(suggestedAgentOf(out.action!.summary)).toEqual({ agent: "mr-smith", noPage: true });
      const said = String((out.response as { tool_result: string }).tool_result);
      expect(said).toContain("Lucía");
      expect(said).toContain("Atender una página");
    });

    it("🔴 with agents off, a file is refused: there is no space to keep it", async () => {
      vi.stubEnv("OPENLEN_AGENTS", "0");
      const out = await runCreateAssistant(LEN, { agent: "mr-smith" }, withFile(null));
      expect(out.response).toMatchObject({ ok: false, error: "agents_off" });
      expect(out.action).toBeUndefined();
    });

    it("🔴 a new agent's card only creates it: Len is not told to offer the person's others", async () => {
      const out = await runCreateAssistant({ ...LEN, space: true } as AgentSession, { agent: "mr-smith" }, { ...withFile(null), assistantsOf: async () => [LUCIA as never] });
      expect(out.response).not.toHaveProperty("existing");
      expect(String((out.response as { tool_result: string }).tool_result)).not.toContain("Lucía");
    });

    it("the declaration sends an agent of their own through the agent-creation skill", () => {
      expect(CREATE_ASSISTANT_DECLARATION.description).toContain("agent-creation");
    });

    it("without a file, or from a page, the card is as before", async () => {
      const out = await runCreateAssistant(LEN, {}, withFile(null));
      expect(suggestedAgentOf(out.action!.summary)).toEqual({ agent: null, noPage: false });
    });

    // Final review, finding 1: in the space, «use Lucía here» would name the space as a page.
    it("🔴 in the space, a card without a file creates with no page and offers none of theirs", async () => {
      const out = await runCreateAssistant({ ...LEN, space: true } as AgentSession, {}, { ...withFile(null), assistantsOf: async () => [LUCIA as never] });
      expect(out.response).not.toHaveProperty("existing");
      expect(String((out.response as { tool_result: string }).tool_result)).not.toContain("Lucía");
      expect(suggestedAgentOf(out.action!.summary)).toEqual({ agent: null, noPage: true });
    });
  });

  // 29/12, Jesús's app: asked for one of his assistants answering in a widget, Len wrote an AI chat of his own. The
  // description of 3/12 no longer said when to call it, and none had ever said that it answers visitors.
  it("🔴 the declaration says it answers visitors in a bubble, and when to call it", () => {
    const d = CREATE_ASSISTANT_DECLARATION.description;
    expect(d).toMatch(/answers the visitors of this page or app, in a chat bubble/);
    expect(d).toMatch(/Call it when they ask for an assistant, a chatbot or an AI that answers people/);
    expect(d).toMatch(/use one they already have or create one/);
  });

  it("🔴 with the card, Len hears it answers on the published site and there is no chat to build; with no page, not", async () => {
    const said = async (session: AgentSession) => String(((await runCreateAssistant(session, {}, none)).response as { tool_result?: string }).tool_result);
    expect(await said(LEN)).toMatch(/published site.*There is no chat to build/);
    expect(await said({ ...LEN, space: true } as AgentSession)).not.toMatch(/published site/);
  });

  it("🔴 a project that has it says whether it is on the page, so Len doesn't build another", async () => {
    const said = async (on: boolean) => String(((await runCreateAssistant(LEN, {}, { ...none, assistantOfProject: async () => LUCIA as never, isOnPage: async () => on })).response as { message?: string }).message);
    expect(await said(true)).toMatch(/if they don't see it, publish/);
    expect(await said(false)).toMatch(/En mi página.*\/assistant\/lucia/);
  });

  it("says which one it already has", async () => {
    const out = await runCreateAssistant(LEN, {}, { ...none, assistantOfProject: async () => LUCIA as never, assistantsOf: async () => [LUCIA as never] });
    expect(out.response).toMatchObject({ ok: false, error: "project_has_assistant", assistant: { name: "Lucía", slug: "lucia" } });
    expect(out.action).toBeUndefined();
  });

  // Phase 6 (spec local 2026-11-10-figuras-del-asistente, §5.6): Len may suggest her figure; the owner decides on the card.
  const lookOf = (out: Awaited<ReturnType<typeof runCreateAssistant>>) => suggestedLookOf(out.action?.summary);

  it("🔴 what Len suggests of her figure opens the creator, part by part", async () => {
    const look = lookOf(await runCreateAssistant(LEN, { shape: "heart", color: "#19C3B1", accessory: "crown" }, none))!;
    expect(look).toMatchObject({ shape: "heart", color: "#19c3b1", accessory: "crown" });
    expect(checkLook(look)).toEqual({ ok: true, value: look });
    // What he left unsaid is the plain default, never a draw.
    expect(look.eyes).toBe(DEFAULT_LOOK.eyes);
    expect(look.eyewear).toBe("none");
  });

  // 11/11/2026, real turns: in four calls of four Len never named eyewear, and the card opened with glasses — a random
  // draw filled what he left out, and he never heard it. An optional parameter left out is its default (the JSON
  // schema's way, OpenAI's function calling): what he doesn't put on her, she doesn't wear.
  it("🔴 what Len leaves out stays plain: no glasses and nothing on her head that he didn't name", async () => {
    for (let seed = 0; seed < 40; seed++) {
      const look = lookOf(await runCreateAssistant(LEN, { shape: "flower", eyes: "smile", color: "#E8A0BF" }, { ...none, seed: () => seed } as never))!;
      expect(look).toEqual({ v: 1, shape: "flower", eyes: "smile", color: "#e8a0bf", eyewear: "none", accessory: "none" });
    }
  });

  // And he describes what the card opens with, not what he meant: like Claude Code's Edit answering with what the file
  // now says, the tool's result says what the card shows, part by part, in words.
  it("🔴 his result says exactly what the card opens with, in words", async () => {
    const said = (args: Record<string, unknown>) => runCreateAssistant(LEN, args, none).then((o) => String((o.response as { tool_result?: string }).tool_result));
    const flower = await said({ shape: "flower", eyes: "smile", color: "#E8A0BF" });
    expect(flower).toMatch(/opens with .*flower.*smiling.*no glasses.*nothing on (her|its) head.*#e8a0bf/i);
    expect(flower).toMatch(/describe (it as|exactly) that|say exactly that/i);
    expect(await said({ shape: "round", accessory: "hat", eyewear: "shades" })).toMatch(/sunglasses.*top hat/i);
    // With one elsewhere too.
    const elsewhere = await runCreateAssistant(LEN, { shape: "drop" }, { ...none, assistantsOf: async () => [LUCIA as never] });
    expect(String((elsewhere.response as { tool_result?: string }).tool_result)).toMatch(/Lucía[\s\S]*opens with .*drop/i);
  });

  it("🔴 a part that is not of the catalog is dropped, never an error, and the rest stands", async () => {
    const out = await runCreateAssistant(LEN, { shape: "blob", eyes: "round", color: "red", accessory: 7 }, none);
    expect(out.response).toMatchObject({ ok: true, card: "assistant_create" });
    const look = lookOf(out)!;
    expect(look.eyes).toBe("round");
    expect(look.shape).toBe(DEFAULT_LOOK.shape);
    expect(look.color).toBe(DEFAULT_LOOK.color);
  });

  it("with no color from Len she opens in the page's own accent; with none, in the default color", async () => {
    expect(lookOf(await runCreateAssistant(LEN, {}, { ...none, accentOf: async () => "#2F8BFF" }))!.color).toBe("#2f8bff");
    expect(lookOf(await runCreateAssistant(LEN, { color: "#112233" }, { ...none, accentOf: async () => "#2F8BFF" }))!.color).toBe("#112233");
    expect(lookOf(await runCreateAssistant(LEN, {}, { ...none, accentOf: async () => Promise.reject(new Error("no page")) }))!.color).toBe(DEFAULT_LOOK.color);
  });

  // He called the «hat» a «gorro de panadero»: an enum value with no words is read as whatever the model imagines.
  // OpenAI's function-calling guide and Claude Code's own tool descriptions say what each choice means.
  it("🔴 every choice he may name is described, so what he picks is what he means", () => {
    const p = CREATE_ASSISTANT_DECLARATION.parameters.properties as Record<string, { description: string }>;
    for (const category of ["shape", "eyes", "eyewear", "accessory"] as const) {
      for (const id of SUGGESTABLE[category]) expect(p[category]!.description, `${category}: ${id}`).toContain(id);
    }
    expect(p.accessory!.description).toMatch(/hat \(a short top hat with a brim/);
    expect(p.eyewear!.description).toMatch(/shades \(dark sunglasses\)/);
    expect(p.eyewear!.description).toMatch(/left out.*none/i);
  });

  it("the suggestion fits where a turn keeps it (200 characters), and what is not one is none", async () => {
    const out = await runCreateAssistant(LEN, { shape: "triangle", eyes: "sleepy", eyewear: "shades", accessory: "headphones", color: "#ff5fa8" }, none);
    expect(out.action!.summary.length).toBeLessThanOrEqual(200);
    expect(suggestedLookOf("create_assistant")).toBeUndefined();
    expect(suggestedLookOf("create_assistant {not json")).toBeUndefined();
    expect(suggestedLookOf('create_assistant {"v":1,"shape":"blob"}')).toBeUndefined();
    expect(suggestedLookOf(undefined)).toBeUndefined();
  });

  // His tools are a cached prefix of every turn: the catalog growing must not move it.
  it("🔴 what Len may name is a list kept here, not the live catalog: adding an entry to the catalog changes no byte of his tools", () => {
    const p = CREATE_ASSISTANT_DECLARATION.parameters.properties as Record<string, { enum?: readonly string[] }>;
    for (const category of ["shape", "eyes", "eyewear", "accessory"] as const) {
      expect(p[category]!.enum).toEqual([...SUGGESTABLE[category]]);
      expect(Object.isFrozen(SUGGESTABLE[category])).toBe(true);
      // And every one of them is still a figure that draws.
      for (const id of SUGGESTABLE[category]) expect(checkLook({ ...DEFAULT_LOOK, [category]: id }).ok, `${category}: ${id}`).toBe(true);
    }
    expect(JSON.stringify(CREATE_ASSISTANT_DECLARATION)).toMatchInlineSnapshot(`"{"name":"create_assistant","description":"Shows the owner a card for their own assistant: a chat assistant with a name and a figure that answers the visitors of this page or app, in a chat bubble OpenLen adds when it is published, and talks with the owner about their business. Call it when they ask for an assistant, a chatbot or an AI that answers people, one of theirs included: on the card they use one they already have or create one, and pick its name and look. This creates nothing by itself. For a non-business personal agent (teacher, coach, helper), load the agent-creation skill first, write ~/.len/agents/<name>.md, and pass agent. Optional figure parts prefill the card (omitted parts stay plain); the result states the exact look shown.","parameters":{"type":"OBJECT","properties":{"shape":{"type":"STRING","enum":["drop","round","capsule","cube","ears","heart","flower","triangle","star","cloud","diamond","teardrop","clover","cat","bean"],"description":"Optional body: drop, round (ball), capsule, cube, ears (ball with round ears), heart, flower, triangle, star, cloud, diamond, teardrop (pointed droplet), clover, cat (pointed kitty ears), bean (peanut)."},"eyes":{"type":"STRING","enum":["oval","round","dot","smile","sleepy","wink","sparkle","cheerful","calm","lash"],"description":"Optional: oval, round, dot (small dots), smile (smiling arcs), sleepy (half-closed), wink (winking), sparkle (bright glints), cheerful (> < arcs), calm (horizontal lines), lash (eyelashes)."},"eyewear":{"type":"STRING","enum":["none","round","shades","square","heart","star","visor","catEye"],"description":"Optional: none, round (round glasses), shades (dark sunglasses), square (square glasses), heart (heart glasses), star (star glasses), visor (cyber visor), catEye (cat-eye glasses). Left out, none."},"accessory":{"type":"STRING","enum":["none","beret","beanie","bow","crown","hat","headphones","halo","cap","wizard","flower","sprout","horns","chef","antenna","party"],"description":"Optional headwear: none, beret, beanie (knit cap + pompom), bow, crown, hat (a short top hat with a brim), headphones, halo, cap (baseball cap), wizard (wizard hat), flower (blossom), sprout (leaf sprout), horns, chef (white toque), antenna (robot antenna), party (party cone). Left out, none."},"color":{"type":"STRING","description":"Optional #RRGGBB (defaults to page accent)."},"agent":{"type":"STRING","description":"Optional ~/.len/agents/<name>.md slug (write valid file first via agent-creation skill)."}}}}"`);
  });

  it("is not the assistant's: an assistant doesn't make assistants", async () => {
    const session = { ...LEN, assistant: { id: "a1", name: "Lucía" } } as AgentSession;
    expect((await runCreateAssistant(session, {}, none)).response).toMatchObject({ ok: false, error: "not_available" });
    expect(assistantTools([CREATE_ASSISTANT_DECLARATION]).map((d) => d.name)).toEqual([]);
  });

  it("no subagent gets it", () => {
    expect(childToolDeclarations([CREATE_ASSISTANT_DECLARATION], "general-purpose", false).map((d) => d.name)).toEqual([]);
  });

  it("is off with the switch", async () => {
    vi.stubEnv("OPENLEN_ASSISTANT", "0");
    expect((await runCreateAssistant(LEN, {}, none)).response).toMatchObject({ ok: false, error: "assistants_off" });
  });
});
