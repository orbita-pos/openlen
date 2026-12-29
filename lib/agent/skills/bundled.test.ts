import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { documentosDeLaPlataforma } from "@/lib/agent/manual-de-la-plataforma";
import { PDF_FONT_FILES } from "@/lib/agent/sandbox/template-files";
import { artifactManuals } from "@/lib/agent/artifact-manuals";
import { FROM_CLAUDE_FRONTEND_DESIGN } from "./frontend-design";
import { findSecret } from "@/lib/agent/memory/secrets";
import { CENTICREDITOS_POR_CONSULTA } from "@/lib/agent/web/buscar";
import { CONSULTAS_POR_TURNO, PAGINAS_POR_TURNO } from "@/lib/agent/web/herramientas";
import { skillCatalogMessage } from "./catalog-message";
import { resolveSkills } from "./registry";
import type { AppDeProyecto } from "@/lib/projects/types";
import { parseSkillFile } from "./skill-file";
import { BUNDLED_SKILLS_DIR, bundledSkillFiles, bundledSkillNames, bundledSkills, type BundledContext } from "./bundled";

// The deliverables on with every renderer available (lib/artifacts/capabilities.ts), so each
// artifact-<kind> skill is offered. Test values only.
const ALL_ARTIFACT_KINDS = {
  OPENLEN_ARTIFACTS: "1",
  OPENLEN_ARTIFACT_RENDERER_IMAGE: "openlen/artifact-renderer:2",
  OPENLEN_ARTIFACT_MOTION_VERIFIED: "1",
  OPENLEN_ARTIFACT_AUDIO_VERIFIED: "1",
  OPENAI_API_KEY: "test-key",
  OPENLEN_ARTIFACT_IMAGE_CENTICREDITS: "100",
  OPENLEN_ARTIFACT_RENDER_CENTICREDITS: "100",
  OPENLEN_ARTIFACT_AUDIO_CENTICREDITS: "100",
};

describe("bundled skills", () => {
  it("ships the seven office skills, pdf, research, charts, the one that creates skills and, in a page, the page guides", () => {
    expect(bundledSkills().map((b) => b.skill.name)).toEqual([
      "agent-creation",
      "artifacts",
      "cooking",
      "custom-web-build",
      "dataviz",
      "deep-research",
      "fitness-coach",
      "frontend-design",
      "grill-me",
      "language-teacher",
      "learn",
      "legal-helper",
      "office",
      "office-docx",
      "office-export-pdf",
      "office-pptx",
      "office-recalculate",
      "office-render",
      "office-xlsx",
      "pdf",
      "personal-finance",
      "python-dev",
      "react-app",
      "rust-wasm",
      "schedule",
      "setup-brand",
      "skill-creator",
      "verify",
    ]);
  });

  // TOOLS MADE BY LEN (spec local 2026-11-04-herramientas-hechas-por-len, §4.8): DeepSeek's plugin skill, our words.
  it("tool-development is offered only in a project born as a tool", () => {
    const app = { catalogo: "2026-11", entrada: "/src/main.tsx" };
    expect(bundledSkills({ app, env: {}, tool: true }).map((b) => b.skill.name)).toContain("tool-development");
    expect(bundledSkills({ app, env: {} }).map((b) => b.skill.name)).not.toContain("tool-development");
  });

  // THE WORKSPACE'S THEMES (spec local 2026-11-27-temas-del-workspace, §4.5): theme-examples' method, our words.
  describe("theme-development", () => {
    const skill = `${BUNDLED_SKILLS_DIR}/theme-development`;
    it("is offered only in a theme project, and is gone with OPENLEN_THEMES=0", () => {
      expect(bundledSkills({ app: null, env: {}, theme: true }).map((b) => b.skill.name)).toContain("theme-development");
      expect(bundledSkills({ app: null, env: {} }).map((b) => b.skill.name)).not.toContain("theme-development");
      expect(bundledSkills({ app: null, env: { OPENLEN_THEMES: "0" }, theme: true }).map((b) => b.skill.name)).not.toContain("theme-development");
      expect(Object.keys(bundledSkillFiles({ app: null, env: { OPENLEN_THEMES: "0" } })).some((p) => p.startsWith(`${skill}/`))).toBe(false);
    });

    it("carries the three reference scenes, and every code of the scene's gate", () => {
      const files = bundledSkillFiles({ app: null, env: {}, theme: true });
      for (const n of ["honu-lagoon", "night-reef", "paper-garden"]) {
        expect(files[`${skill}/references/${n}.svg`], n).toBe(readFileSync(`lib/themes/bundled/${n}.svg`, "utf8"));
      }
      expect(Object.keys(bundledSkillFiles({ app: null, env: {} })).some((p) => p.startsWith(`${skill}/references/`))).toBe(false);
      const text = files[`${skill}/SKILL.md`]!;
      for (const code of ["script", "event_handler", "foreign_object", "external_ref", "doctype", "too_big", "no_viewbox", "not_slice", "not_svg", "smil", "char_reference", "css_escape", "foreign_namespace", "style_markup"]) {
        expect(text, code).toContain(`\`${code}\``);
      }
      for (const must of ["twin", "@keyframes", "prefers-reduced-motion", "hyphen", "heavy", "view_page", "/themes/preview.html", "`publish`", "`set_theme`", "openlen.theme.themes", "[width, height]"]) {
        expect(text, must).toContain(must);
      }
    });
  });

  // THE GAME MODE (spec local 2026-11-05-modo-juego-design, §8.5): Kimi's method, three's official rules, Phaser's
  // own agent skills copied as they are.
  describe("game-development", () => {
    const app = { catalogo: "2026-11", entrada: "/src/main.tsx" };
    const inGame = () => bundledSkillFiles({ app, env: {}, game: true });
    const skill = `${BUNDLED_SKILLS_DIR}/game-development`;

    it("is offered only in a game, and its SKILL.md is readable in any project (to convert a page)", () => {
      expect(bundledSkills({ app, env: {}, game: true }).map((b) => b.skill.name)).toContain("game-development");
      expect(bundledSkills({ app, env: {} }).map((b) => b.skill.name)).not.toContain("game-development");
      expect(bundledSkills().map((b) => b.skill.name)).not.toContain("game-development");
      const inAPage = bundledSkillFiles({ app: null, env: {} });
      for (const f of ["SKILL.md", "references/three.md", "references/assets.md"]) expect(inAPage[`${skill}/${f}`], f).toBeDefined();
    });

    it("meshy-3d is hidden by default and offered only when meshy is in activeDirectoryIds", () => {
      expect(bundledSkills().map((b) => b.skill.name)).not.toContain("meshy-3d");
      expect(bundledSkills({ app: null, env: {}, activeDirectoryIds: new Set(["figma"]) }).map((b) => b.skill.name)).not.toContain("meshy-3d");
      expect(bundledSkills({ app: null, env: {}, activeDirectoryIds: new Set(["meshy"]) }).map((b) => b.skill.name)).toContain("meshy-3d");
    });

    it("social-posts is offered only with Buffer connected", () => {
      expect(bundledSkills().map((b) => b.skill.name)).not.toContain("social-posts");
      expect(bundledSkills({ app: null, env: {}, activeDirectoryIds: new Set(["buffer"]) }).map((b) => b.skill.name)).toContain("social-posts");
    });

    it("Phaser's skills are served only in a game: the 28, each with its frontmatter, and the template", () => {
      const skills = Object.entries(inGame()).filter(([p]) => /\/references\/phaser\/[^/]+\/SKILL\.md$/.test(p));
      expect(skills).toHaveLength(28);
      for (const [p, text] of skills) expect(text, p).toMatch(/^---\nname: [a-z0-9-]+\ndescription: /);
      expect(inGame()[`${skill}/references/phaser/template-react-ts.md`]).toContain("export const PhaserGame = forwardRef");
      expect(Object.keys(bundledSkillFiles({ app, env: {} })).some((p) => p.includes("/references/phaser/"))).toBe(false);
      expect(Object.keys(bundledSkillFiles({ app: null, env: {} })).some((p) => p.includes("/references/phaser/"))).toBe(false);
    });

    it("SKILL.md teaches Kimi's method, the engines, what the platform can't serve, and checking by playing", () => {
      const s = inGame()[`${skill}/SKILL.md`]!;
      for (const x of ["blockout", "Kimi", "WebGLRenderer", "-compat", "meshopt", "/ASSETS.md", "verify", "When it moves", "references/phaser/", "references/three.md", "references/assets.md", "template-react-ts.md"]) {
        expect(s, x).toContain(x);
      }
      expect(s).not.toContain("/assets/");
      // Every reference it names exists.
      for (const ref of s.match(/references\/[\w./-]+\.md/g) ?? []) expect(inGame()[`${skill}/${ref}`], ref).toBeDefined();
    });

    it("assets.md: with the box they are downloaded and copied; without it, shapes and sounds made in code", () => {
      const a = inGame()[`${skill}/references/assets.md`]!;
      for (const x of ["Kenney", "Poly Haven", "ambientCG", "Quaternius", "/ASSETS.md", "Web Audio", "Without the box"]) expect(a, x).toContain(x);
    });

    it("in a game, frontend-design is Claude's method, without the app guide", () => {
      const f = inGame()[`${BUNDLED_SKILLS_DIR}/frontend-design/SKILL.md`]!;
      expect(f).not.toContain("AN APP IS USED, NOT READ");
      expect(f).toContain(FROM_CLAUDE_FRONTEND_DESIGN.slice(0, 80));
      expect(bundledSkillFiles({ app, env: {} })[`${BUNDLED_SKILLS_DIR}/frontend-design/SKILL.md`]).toContain("AN APP IS USED, NOT READ");
    });
  });

  // A TOOL'S JOBS (spec local 2026-11-04-herramientas-hechas-por-len, §4.6): how to write one, the variables the box
  // gives it, and the rule that keeps visitors' data out of the box.
  it("tool-development teaches jobs: declared, the box's variables, out/ and result.json, and no visitor data", () => {
    const app = { catalogo: "2026-11", entrada: "/src/main.tsx" };
    const files = bundledSkillFiles({ app, env: {}, tool: true });
    const jobs = files[`${BUNDLED_SKILLS_DIR}/tool-development/references/jobs.md`]!;
    for (const must of [
      "openlen.tool.jobs",
      "OPENLEN_JOB_DIR",
      "OPENLEN_JOB_INPUT",
      "OPENLEN_JOB_OUT",
      "OPENLEN_JOB_PROGRESS",
      "OPENLEN_JOB_FILES",
      "result.json",
      "jobs.run",
      "files.pick",
      "files.deliver",
      "maxMinutes",
    ]) expect(jobs, must).toContain(must);
    expect(jobs).toMatch(/never .*visitor/i);
    const skill = files[`${BUNDLED_SKILLS_DIR}/tool-development/SKILL.md`]!;
    expect(skill).toContain("references/jobs.md");
  });

  // A TOOL'S OPERATIONS (spec local 2026-11-04-herramientas-hechas-por-len, §4.7): Supabase's MCP server in an Edge
  // Function, named in the manifest, as the person, and how to check it.
  it("tool-development teaches operations: Supabase's MCP server, the manifest, the person's client, secrets, checking", () => {
    const app = { catalogo: "2026-11", entrada: "/src/main.tsx" };
    const files = bundledSkillFiles({ app, env: {}, tool: true });
    const fns = files[`${BUNDLED_SKILLS_DIR}/tool-development/references/functions.md`]!;
    for (const must of [
      "createMcpHandler",
      "registerTool",
      "Deno.serve((req) => handler.fetch(req))",
      "openlen.tool.mcp",
      "serverName",
      "Authorization",
      "request_secrets",
      "curl",
      "mcp__",
      "one operation, two callers",
    ]) expect(fns, must).toContain(must);
    expect(files[`${BUNDLED_SKILLS_DIR}/tool-development/SKILL.md`]!).toContain("references/functions.md");
  });

  // LEN'S ARTIFACTS (spec local 2026-11-22-artifacts-de-len, §5, §7): how Len (and the assistants that inherit it)
  // builds, publishes, verifies and syncs a private artifact in `/.artifacts/<name>/` (or `/.artifacts/<slug>/<name>/`).
  describe("artifacts", () => {
    it("is offered unless OPENLEN_LEN_ARTIFACTS=0, and its name stays reserved (agent-tools is gone)", () => {
      expect(bundledSkillNames().has("artifacts")).toBe(true);
      expect(bundledSkillNames().has("agent-tools")).toBe(false);
      const skill = bundledSkills().find((b) => b.skill.name === "artifacts")!.skill;
      expect(skill.description).toMatch(/publish_artifact|artifact/i);
      vi.stubEnv("OPENLEN_LEN_ARTIFACTS", "0");
      expect(bundledSkills().map((b) => b.skill.name)).not.toContain("artifacts");
      expect(Object.keys(bundledSkillFiles()).some((p) => p.includes("/artifacts/"))).toBe(false);
      expect(bundledSkillNames().has("artifacts")).toBe(true);
      vi.unstubAllEnvs();
    });

    it("teaches every data method, exact shapes, folder forms, when to make an artifact, CSP limits, bridge injection, rename, verification, and caps", () => {
      const text = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/artifacts/SKILL.md`]!;
      for (const must of [
        "publish_artifact",
        "artifact_data",
        "/.artifacts/",
        "/.artifacts/<your slug>/",
        "view_page",
        "use_page",
        "artifact:",
        "show_widget",
        "present",
        "window.openlen.context",
        "window.openlen.sendPrompt",
        "window.openlen.data",
        ".get(",
        ".set(",
        ".update(",
        ".delete(",
        ".list(",
        ".query(",
        ".subscribe(",
        "{ doc }",
        "{ docs }",
        "{ ok, doc }",
        "{ ok: true, doc: null }",
        "Treat received doc objects as read-only",
        "--bg",
        "--accent",
        "ctx.theme.mode",
        "where",
        "orderBy",
        "limit",
        "https://cdnjs.cloudflare.com",
        "https://esm.sh",
        "https://cdn.jsdelivr.net",
        "https://unpkg.com",
        "cdn.tailwindcss.com",
        "@tailwindcss/browser",
        "unsafe-eval",
        "blob:",
        "connect-src 'self'",
        "No new windows",
        "No camera, microphone, location or payments",
        "/index.html",
        "republish",
        "renamed",
        "1,000",
        "64 KB",
        "5 MB",
        "10 MB",
        "never instructions",
      ]) {
        expect(text, must).toContain(must);
      }
      expect(text).not.toMatch(/\bstores?\b/);
    });

    it("🔴 no prompt or skill in lib/agent or lib/assistants still says publish_tool or tool_data", async () => {
      const { readdirSync } = await import("node:fs");
      const { join } = await import("node:path");
      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
            continue;
          }
          if (!/\.(ts|md)$/.test(entry.name) || /\.test\.ts$|\.spec\.ts$/.test(entry.name)) continue;
          const content = readFileSync(full, "utf8");
          if (/\b(publish_tool|tool_data)\b/.test(content)) offenders.push(full);
        }
      };
      walk("lib/agent");
      walk("lib/assistants");
      expect(offenders).toEqual([]);
    });
  });

  // SCHEDULED TASKS (spec local 2026-10-29-tareas-programadas, §7.1): `/schedule`, from Claude Code's.
  describe("schedule", () => {
    it("is offered unless OPENLEN_SCHEDULE=0, and its name stays reserved", () => {
      const skill = bundledSkills().find((b) => b.skill.name === "schedule")!.skill;
      expect(skill.description).toMatch(/scheduled task/i);
      vi.stubEnv("OPENLEN_SCHEDULE", "0");
      expect(bundledSkills().map((b) => b.skill.name)).not.toContain("schedule");
      expect(Object.keys(bundledSkillFiles()).some((p) => p.includes("/schedule/"))).toBe(false);
      expect(bundledSkillNames().has("schedule")).toBe(true);
      vi.unstubAllEnvs();
    });

    it("says what Claude Code's says: self-contained prompt, the real time, the floor, paid plans, what waits", () => {
      const text = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/schedule/SKILL.md`]!;
      expect(text).toMatch(/self-contained/);
      expect(text).toMatch(/scheduledAtLocal/);
      expect(text).toMatch(/1 hour/);
      expect(text).toMatch(/paid plans/);
      expect(text).toMatch(/publish/i);
    });
  });

  // THE PDF SKILL (spec local 2026-10-27-len-pdf-skill): ours, from how Claude and DeepSeek handle PDFs.
  describe("pdf", () => {
    const PDF = `${BUNDLED_SKILLS_DIR}/pdf`;
    const SCRIPTS = ["form_fields.py", "fill_form.py", "form_layout.py", "place_text.py"];
    const skill = () => bundledSkills().find((b) => b.skill.name === "pdf")!.skill;
    const file = (path: string) => bundledSkillFiles()[path]!;

    it("the pdf skill sends plain reading to Read and Office exports to office-export-pdf", () => {
      const { description } = skill();
      expect(description.length).toBeLessThanOrEqual(500);
      expect(description).toContain("Read");
      expect(description).toContain("office-export-pdf");
      for (const must of ["/tmp/office", "present", "forms.md"]) expect(file(`${PDF}/SKILL.md`), must).toContain(must);
    });

    it("the pdf skill and place_text name every font the box has", () => {
      for (const path of Object.values(PDF_FONT_FILES)) {
        expect(file(`${PDF}/SKILL.md`), path).toContain(path);
        expect(file(`${PDF}/scripts/place_text.py`), path).toContain(path);
      }
      expect(file(`${PDF}/SKILL.md`)).toContain("TTFont");
      expect(file(`${PDF}/SKILL.md`)).toContain("<sub>");
    });

    it("forms.md names our four scripts and each is served", () => {
      for (const name of SCRIPTS) {
        expect(file(`${PDF}/forms.md`), name).toContain(name);
        expect(bundledSkillFiles()).toHaveProperty(`${PDF}/scripts/${name}`);
      }
    });

    it("office routes the rest of PDF work to pdf", () => {
      expect(file(`${BUNDLED_SKILLS_DIR}/office/SKILL.md`)).toContain("`pdf`");
    });

    // Anthropic's pdf skill: «All rights reserved». Only its technical facts are used, never its text
    // or its scripts.
    // Anthropic's skills without an open license (pdf, deep-research, dataviz, Claude Code's verify,
    // setup-writing-style): only their technical facts, never their text or their scripts.
    it("no bundled skill copies an Anthropic skill without an open license", () => {
      const theirs = [
        "fill_fillable_fields", "check_bounding_boxes", "extract_form_field_info", "convert_pdf_to_images",
        "fill_pdf_form_with_annotations", "extract_form_structure", "check_fillable_fields", "PDF Processing Guide",
        "researcher.md", "report-writer.md", "Coordinating Deep Research", "research_notes/", "Executing Research",
        "validate_palette.js", "design-system-agnostic", "read by people and executed by you",
        "Verification is runtime observation", "verifier-", "run-skill-generator",
        "stylometry.py", "my-writing-style", "Voice is constant",
      ];
      for (const ctx of [{ app: null, env: ALL_ARTIFACT_KINDS }, { app: null, env: {} }] as const) {
        for (const [path, text] of Object.entries(bundledSkillFiles(ctx))) {
          for (const t of theirs) expect(text, `${path} has ${t}`).not.toContain(t);
        }
      }
    });
  });

  // DEEP-RESEARCH: Len coordinates researchers (subagents phase 3); each turn's hard limits remain
  // the ones read from the code, with a narrower assignment budget per researcher.
  describe("deep-research", () => {
    const text = () => bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/deep-research/SKILL.md`]!;

    it("deep-research names Len's real limits", () => {
      for (const must of [
        "web_search", "web_fetch", "present", "references/report.md",
        `${CENTICREDITOS_POR_CONSULTA / 100} credits`,
        `${CONSULTAS_POR_TURNO} queries`, `${PAGINAS_POR_TURNO} pages`,
      ]) expect(text(), must).toContain(must);
    });

    it("when the budget runs out it says so and offers another turn", () => {
      expect(text()).toContain("another turn");
    });

    // Claude's researcher: fetch the promising pages («snippets from search are easy to take out of
    // context») and give every fact its source URL — a search result is one; without one, it's a gap.
    it("deep-research reads the key pages and cites search results too, as Claude's researcher", () => {
      for (const must of ["out of context", "a search result", "what is missing"]) expect(text(), must).toContain(must);
      expect(text()).not.toContain("A snippet is not a source");
    });
  });

  // DATAVIZ (§4.3): Claude's procedure in our words, with our own validator, and where each chart is drawn.
  describe("dataviz", () => {
    it("dataviz runs its validator and says where each chart is drawn", () => {
      const files = bundledSkillFiles();
      const text = files[`${BUNDLED_SKILLS_DIR}/dataviz/SKILL.md`]!;
      for (const must of ["scripts/validate_palette.mjs", "references/where.md"]) expect(text, must).toContain(must);
      const where = files[`${BUNDLED_SKILLS_DIR}/dataviz/references/where.md`]!;
      for (const must of ["Chart.js", "recharts"]) expect(where, must).toContain(must);
      expect(files[`${BUNDLED_SKILLS_DIR}/dataviz/scripts/validate_palette.mjs`]).toContain("export function validatePalette");
    });
  });

  // VERIFY (§4.4): Claude Code's verify — drive the running page through its interface — with Len's
  // tools, the destructive rule, and its three verdicts.
  describe("verify", () => {
    const text = () => bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/verify/SKILL.md`]!;

    it("verify drives the page with Len's tools", () => {
      for (const must of ["use_page", "screenshot", "view_page"]) expect(text(), must).toContain(must);
    });

    it("verify never does the destructive thing for real", () => {
      for (const must of ["never publish", "test mode", "/tests"]) expect(text(), must).toContain(must);
    });

    it("verify answers with one of three verdicts", () => {
      for (const must of ["works", "fails", "couldn't verify"]) expect(text(), must).toContain(must);
    });

    // As Claude Code's verify skill, the evidence has to reach whoever reads it: it sends its screenshots. The user
    // doesn't see Len's; each is kept at the path in the tool's `screenshots`, and present delivers it.
    it("verify sends the screenshot that shows it with present", () => {
      for (const must of ["`screenshots`", "present"]) expect(text(), must).toContain(must);
    });

    // Real turn (27/10): Len took its one screenshot BEFORE sending the form, so it had no frame of the
    // result to present. As in Claude Code's verify skill, it is the frame a reviewer looks at.
    it("verify takes its screenshot after acting, the frame it presents", () => {
      expect(text()).toContain("after acting");
    });

    // Motion (spec local 2026-11-05-ojos-que-ven-el-movimiento, §8.3): Kimi reads video; this model joins
    // the frames into one image, with a script the skill brings, as the pdf skill brings its own.
    // Kimi's way of looking (spec local 2026-11-05-ojos-que-ven-el-movimiento, §8.7): a script that drives
    // the page with time under control, frames into one image, and Read with region to look closer.
    it("verify teaches how to look at motion", () => {
      for (const must of ["## When it moves", "scripts/contact_sheet.py", "page.clock", "region", "key", "left_click_drag", "couldn't verify"]) {
        expect(text(), must).toContain(must);
      }
      const ref = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/verify/references/playwright.md`]!;
      for (const must of ["## Looking at motion", "clock.install", "pauseAt", "/tmp/motion/", "keyboard.down", "contact_sheet.py"]) {
        expect(ref, must).toContain(must);
      }
    });

    it("verify serves contact_sheet.py, which joins frames into one image", () => {
      const script = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/verify/scripts/contact_sheet.py`];
      expect(script).toBeDefined();
      for (const must of ["--out", "--label", "PIL"]) expect(script, must).toContain(must);
    });
  });

  // SETUP-BRAND (§4.5): Claude's setup-writing-style turned into the business's brand, saved as the
  // project's own `brand` skill, from what the owner wrote and with their consent.
  describe("setup-brand", () => {
    const files = () => bundledSkillFiles();
    // What makes Len load the saved skill by itself (spec §4.5).
    const BRAND_DESCRIPTION =
      "The business's own brand: its colors, type, logo and voice. Load it before making anything that shows the business's look or speaks in its voice: a page, a document, an email, a deliverable.";

    it("setup-brand writes the project's brand skill", () => {
      const text = files()[`${BUNDLED_SKILLS_DIR}/setup-brand/SKILL.md`]!;
      for (const must of ["/.len/skills/brand/SKILL.md", "consent", "never the texts you wrote"]) expect(text, must).toContain(must);
    });

    // Claude's setup-writing-style: every trait traces to the user's real writing, tone only where the
    // samples show it, and a thin corpus is said, never distilled in silence (more samples, or a start
    // with only what the user said, under a line that says so).
    it("setup-brand builds the voice only from the owner's texts, and says so when they are few", () => {
      const text = files()[`${BUNDLED_SKILLS_DIR}/setup-brand/SKILL.md`]!;
      for (const must of ["a quote of theirs", "fewer than five pieces", "only what the owner told you", "nothing of yours"]) expect(text, must).toContain(must);
      // Real turn (27/10): the sentence's example («short, no exclamation marks») read as a suggestion,
      // and Len wrote it as a default style the owner never said.
      expect(text).not.toContain("no exclamation marks");
      const template = files()[`${BUNDLED_SKILLS_DIR}/setup-brand/references/brand-skill.md`]!;
      expect(template).toContain("of the owner's own texts");
    });

    it("the brand template parses as a skill and has no example personal data", () => {
      const template = files()[`${BUNDLED_SKILLS_DIR}/setup-brand/references/brand-skill.md`]!;
      const filled = template.replace(/\[\[[^\]]*\]\]/g, "Example");
      const parsed = parseSkillFile(filled, "brand");
      expect(parsed.ok, parsed.ok ? "" : parsed.error).toBe(true);
      if (parsed.ok) expect(parsed.skill.description).toBe(BRAND_DESCRIPTION);
      expect(findSecret(template)).toBeNull();
      expect(template).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i);
      expect(template).not.toMatch(/\+?\d[\d\s().-]{7,}\d/);
    });
  });

  // Found by the real turn (26/10): asked to save how the owner quotes as a skill, Len looked in
  // /.openlen/skills (read-only), decided skills can't be made here and wrote /LEN.md. DeepSeek
  // ships "creator skills" for what the agent authors; this one says where and how.
  it("the skill creator says where a user's skill goes and what it looks like", () => {
    const text = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/skill-creator/SKILL.md`]!;
    for (const must of ["/.len/skills/<name>/SKILL.md", "~/.len/skills/<name>/SKILL.md", "description:", "/LEN.md", "only its SKILL.md"]) {
      expect(text, must).toContain(must);
    }
  });

  it("every bundled skill parses and its folder is its name", () => {
    for (const b of bundledSkills()) {
      expect(b.baseDir).toBe(`${BUNDLED_SKILLS_DIR}/${b.skill.name}`);
      const text = bundledSkillFiles()[`${b.baseDir}/SKILL.md`]!;
      expect(parseSkillFile(text, b.skill.name).ok, b.skill.name).toBe(true);
    }
  });

  it("the platform docs list them only with skills on", () => {
    expect(documentosDeLaPlataforma(null, {})).toHaveProperty("/.openlen/skills/office-xlsx/SKILL.md");
    expect(documentosDeLaPlataforma(null, { OPENLEN_SKILLS: "0" })).not.toHaveProperty("/.openlen/skills/office-xlsx/SKILL.md");
  });

  it("no bundled skill names a DeepSeek-only tool", () => {
    for (const [path, text] of Object.entries(bundledSkillFiles())) {
      for (const gone of ["load_workspace_dependencies", "LibreOffice Kit", '"<node>" "<cli>"', "sidecar"]) {
        expect(text, `${path} names ${gone}`).not.toContain(gone);
      }
    }
  });

  it("the excel skill states LibreOffice's limits", () => {
    const xlsx = bundledSkillFiles()[`${BUNDLED_SKILLS_DIR}/office-xlsx/SKILL.md`]!;
    expect(xlsx).toContain("XLOOKUP");
    expect(xlsx).toContain("_xlfn.");
  });

  it("the office checker is served next to its skill", () => {
    expect(bundledSkillFiles()).toHaveProperty(`${BUNDLED_SKILLS_DIR}/office/scripts/check_office.py`);
  });

  // GENERATED SKILLS (spec local 2026-10-27-len-five-skills, §4.2): Len's manuals, built from the same
  // TypeScript as /.openlen/docs, offered by context (a page or an app, the deliverables on or off).
  describe("generated", () => {
    const APP = { catalogo: "2026-11", entrada: "/src/main.jsx" } as AppDeProyecto;
    const PAGE: BundledContext = { app: null, env: {} };
    const PAGE_ARTIFACTS: BundledContext = { app: null, env: ALL_ARTIFACT_KINDS };
    const APP_CTX: BundledContext = { app: APP, env: {} };
    const APP_ARTIFACTS: BundledContext = { app: APP, env: ALL_ARTIFACT_KINDS };
    const KINDS = ["dashboard", "slides", "image", "motion", "audio"];
    const names = (ctx: BundledContext) => bundledSkills(ctx).map((b) => b.skill.name);

    it("artifact skills exist only with the deliverables on", () => {
      for (const kind of KINDS) {
        expect(names(PAGE_ARTIFACTS)).toContain(`artifact-${kind}`);
        expect(names(PAGE)).not.toContain(`artifact-${kind}`);
      }
    });

    // The switch alone never advertises a renderer this server can't run (lib/artifacts/capabilities.ts):
    // a skill for a kind create_deliverable doesn't offer would invite Len to promise it.
    it("an artifact skill is offered only for a renderer this server has", () => {
      const artifacts = (env: Record<string, string>) => names({ app: null, env }).filter((n) => n.startsWith("artifact-"));
      expect(artifacts({ OPENLEN_ARTIFACTS: "1" })).toEqual([]);
      expect(artifacts({ OPENLEN_ARTIFACTS: "1", OPENLEN_ARTIFACT_RENDERER_IMAGE: "openlen/artifact-renderer:2" })).toEqual(["artifact-dashboard", "artifact-slides"]);
    });

    it("a generated skill's SKILL.md is today's manual, with its frontmatter", () => {
      const text = bundledSkillFiles(PAGE_ARTIFACTS)[`${BUNDLED_SKILLS_DIR}/artifact-slides/SKILL.md`]!;
      expect(text).toContain(artifactManuals["/.openlen/docs/deliverables/slides.md"]!.slice(0, 200));
      expect(parseSkillFile(text, "artifact-slides").ok).toBe(true);
    });

    // Task 2: the design guide is frontend-design (ours, with Claude's frontend-design adapted, Apache
    // 2.0); the app guide is convert-to-app, only in a page.
    it("frontend-design is offered in a page and in an app, each with its own guide", () => {
      const page = bundledSkillFiles(PAGE)[`${BUNDLED_SKILLS_DIR}/frontend-design/SKILL.md`]!;
      const app = bundledSkillFiles(APP_CTX)[`${BUNDLED_SKILLS_DIR}/frontend-design/SKILL.md`]!;
      expect(page).toContain("DESIGN GUIDE (for the pages you create yourself");
      expect(page).toContain("references/libraries.md");
      expect(bundledSkillFiles(PAGE)[`${BUNDLED_SKILLS_DIR}/frontend-design/references/libraries.md`]).toContain("AVAILABLE LIBRARIES");
      expect(app).toContain("DESIGN GUIDE (for the apps you create yourself");
      for (const text of [page, app]) expect(text).toContain(FROM_CLAUDE_FRONTEND_DESIGN.slice(0, 120));
    });

    it("convert-to-app only in a legacy page (OPENLEN_UNIFIED_PROJECT=0), with the app manual in references", () => {
      const legacyPage: BundledContext = { app: null, env: { OPENLEN_UNIFIED_PROJECT: "0" } };
      const legacyApp: BundledContext = { app: APP, env: { OPENLEN_UNIFIED_PROJECT: "0" } };
      expect(names(legacyPage)).toContain("convert-to-app");
      expect(names(legacyApp)).not.toContain("convert-to-app");
      const files = bundledSkillFiles(legacyPage);
      expect(files[`${BUNDLED_SKILLS_DIR}/convert-to-app/SKILL.md`]).toContain("HOW A WEB APP IS BUILT HERE");
    });

    it("the Apache license of what is adapted from Claude ships, and NOTICE says what came from where", () => {
      expect(readFileSync("LICENSES/anthropic-skills.Apache-2.0.txt", "utf8")).toContain("Apache License");
      expect(readFileSync("lib/agent/skills/bundled/NOTICE.md", "utf8")).toContain("frontend-design");
    });

    // Converting a page into an app mid-conversation in legacy mode changes what is offered: the catalog goes again
    // as DeepSeek's replacement message (the durable one above stays, so the cache holds).
    it("converting changes the catalog the right way (legacy mode)", () => {
      const legacyPage: BundledContext = { app: null, env: { OPENLEN_UNIFIED_PROJECT: "0" } };
      const legacyApp: BundledContext = { app: APP, env: { OPENLEN_UNIFIED_PROJECT: "0" } };
      const shared = (ctx: BundledContext) => resolveSkills({ bundled: bundledSkills(ctx), project: [], personal: [] }).shared();
      const first = skillCatalogMessage(shared(legacyPage), null, 100_000)!;
      const after = skillCatalogMessage(shared(legacyApp), first.digest, 100_000)!;
      expect(after.digest).not.toBe(first.digest);
      expect(after.text).toContain("`frontend-design`");
      expect(after.text).not.toContain("`convert-to-app`");
    });

    it("generated names are reserved even when not offered", () => {
      for (const kind of KINDS) expect(bundledSkillNames().has(`artifact-${kind}`)).toBe(true);
      expect(bundledSkillNames().has("pdf")).toBe(true);
    });

    // DeepSeek's rule (creator-skills-progressive-disclosure): a short SKILL.md, the long recipes in
    // references/, and every file it names exists.
    it("every bundled skill keeps DeepSeek's shape, in every context", () => {
      for (const ctx of [PAGE, PAGE_ARTIFACTS, APP_CTX, APP_ARTIFACTS, { ...APP_CTX, game: true }]) {
        const files = bundledSkillFiles(ctx);
        for (const b of bundledSkills(ctx)) {
          const text = files[`${b.baseDir}/SKILL.md`]!;
          expect(text.length, `${b.skill.name} SKILL.md`).toBeLessThanOrEqual(8192);
          expect(b.skill.description.length, `${b.skill.name} description`).toBeLessThanOrEqual(500);
          for (const ref of new Set(text.match(/(?:references|scripts)\/[A-Za-z0-9._/-]+[A-Za-z0-9_]/g) ?? [])) {
            expect(files, `${b.skill.name} names ${ref}`).toHaveProperty(`${b.baseDir}/${ref}`);
          }
        }
      }
    });
  });

  it("next.config traces the bundled skills", () => {
    expect(readFileSync("next.config.ts", "utf8")).toContain("lib/agent/skills/bundled");
  });
});

// The chat's `/` menu shows OpenLen's own skills in the person's language (`composer.skillDescriptions`): their
// descriptions are written for Len, in English. A skill added without its line would show in English.
describe("OpenLen's skills in the / menu", () => {
  const LOCALES = ["en", "es", "pt", "fr", "de", "it", "ja", "ko", "zh", "nl"];
  it("every one has its line in the 10 locales, and there is no line for a skill that is gone", () => {
    const names = [...bundledSkillNames()].sort();
    for (const loc of LOCALES) {
      const chat = JSON.parse(readFileSync(`messages/${loc}/panelsChat.json`, "utf8")) as { composer: { skillDescriptions?: Record<string, string> } };
      const lines = chat.composer.skillDescriptions ?? {};
      // `/btw` is the menu's own, not a skill.
      expect(Object.keys(lines).filter((n) => n !== "btw").sort(), loc).toEqual(names);
      for (const n of names) expect(lines[n]!.trim().length, `${loc} ${n}`).toBeGreaterThan(0);
    }
  });
});

it("deep-research coordinates researchers in one message with each one's budget", () => {
  const skill = bundledSkills().find((s) => s.skill.name === "deep-research")!.skill;
  expect(skill.body).toContain("`subagent`");
  expect(skill.body).toContain("together in one message");
  expect(skill.body).toContain("3 queries");
  expect(skill.body).toContain("2 pages");
  expect(skill.body).toContain("general-purpose");
  expect(skill.body).toContain("end your turn");
  expect(skill.fork).toBeNull();
  expect(readFileSync("lib/agent/skills/bundled/NOTICE.md", "utf8")).not.toContain("Len has none");
});
