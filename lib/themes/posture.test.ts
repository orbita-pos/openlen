// LEN IN A THEME PROJECT (spec local 2026-11-27-temas-del-workspace, §4.5): the posture names the skill and what publish
// does there; every other prompt stays byte for byte (the cache).
import { describe, expect, it } from "vitest";

import { buildAgentSystemPrompt, buildFunctionDeclarations } from "@/lib/agent/catalog";

import { OUT_IN_THEME, THEME_POSTURE, declarationsOfTheme, promptOfTheme } from "./posture";

describe("the theme posture", () => {
  it("goes after the prompt and names the skill, publish and set_theme", () => {
    const p = promptOfTheme("LEN PROMPT");
    expect(p).toBe(`LEN PROMPT\n\n${THEME_POSTURE}`);
    for (const word of ["theme-development", "`publish`", "`set_theme`", "/themes/preview.html"]) expect(THEME_POSTURE).toContain(word);
  });

  it("only in a theme project: a page's prompt is the one it always was", () => {
    const page = buildAgentSystemPrompt({}, "len", null, false, false, false);
    expect(buildAgentSystemPrompt({}, "len", null, false, false, false, false)).toBe(page);
    expect(buildAgentSystemPrompt({}, "len", null, false, false, false, true)).toBe(promptOfTheme(page));
  });

  it("never in an app: a theme has no /src", () => {
    const app = { catalogo: "2026-11", entrada: "/src/main.jsx" } as const;
    expect(buildAgentSystemPrompt({}, "len", app, false, false, false, true)).toBe(buildAgentSystemPrompt({}, "len", app, false, false, false));
  });

  it("adapts publish to theme install, drops visitor-site tools, and keeps eyes + set_theme", () => {
    const decls = declarationsOfTheme(buildFunctionDeclarations({ OPENLEN_ARTIFACTS: "1" }, { artifactKinds: ["slides"] }));
    const names = decls.map((d) => String(d.name));
    for (const removed of OUT_IN_THEME) expect(names, removed).not.toContain(removed);
    for (const kept of ["Read", "Edit", "Write", "bash", "view_page", "use_page", "publish", "set_theme", "skill"]) {
      expect(names, kept).toContain(kept);
    }
    const publish = decls.find((d) => d.name === "publish")!;
    expect(String(publish.description)).toContain("installed:<installation>:<id>");
    expect((publish.parameters as { properties: Record<string, unknown> }).properties).toEqual({});
    const viewProps = (decls.find((d) => d.name === "view_page")!.parameters as { properties: Record<string, unknown> }).properties;
    expect(viewProps.artifact).toBeUndefined();
  });
});
