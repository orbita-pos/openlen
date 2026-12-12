/**
 * GENERATED SKILLS (spec local 2026-10-27-len-five-skills, §4.2): Len's manuals as skills, built from
 * the same TypeScript that served them in /.openlen/docs, and offered by context — a page or an app,
 * the deliverables on or off. Claude keeps its design and artifact guides as skills; DeepSeek moves
 * what the agent authors into skills that disclose progressively, because a guide in the prompt «is
 * paid every turn; the skill catalog already routes on demand».
 *
 * `bundled.ts` adds the frontmatter and serves the files at /.openlen/skills/<name>/, like the skills
 * read from disk.
 *
 * Not cached, on purpose: the skills on disk are (`load()` in `bundled.ts`, as Claude Code loads its
 * own once); these are built from code in about 0.5 ms (measured 27/10), and their text depends on
 * the environment (`OPENLEN_MIN_CONTRACT` through the manual, the deliverables' renderers), which a
 * cache would freeze.
 */
import { artifactManuals } from "@/lib/agent/artifact-manuals";
import { RUTA_GUIA, RUTA_LIBRERIAS } from "@/lib/agent/ficheros/manual";
import { conEdgeFunctions, guiaParaConvertir, manualSinPartir, partirElManual } from "@/lib/agent/manual-de-la-plataforma";
import { GUIA_DE_LA_APP } from "@/lib/agent/modo-app";
import {
  customWebBuildSkillFiles,
  pythonDevSkillFiles,
  reactAppSkillFiles,
  rustWasmSkillFiles,
} from "@/lib/agent/unified-project";
import { functionsEnabledIn } from "@/lib/functions/enabled";
import { multiLangEnabled } from "@/lib/projects/multi-lang-enabled";
import { unifiedProjectEnabled } from "@/lib/projects/unified-enabled";
import { availableArtifactKinds } from "@/lib/artifacts/capabilities";
import type { ArtifactKind } from "@/lib/artifacts/types";
import type { AppDeProyecto } from "@/lib/projects/types";

import { FROM_CLAUDE_FRONTEND_DESIGN } from "./frontend-design";

export interface BundledContext {
  readonly app: AppDeProyecto | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** A project born as a tool (spec local 2026-11-04-herramientas-hechas-por-len): `tool-development` is offered. */
  readonly tool?: boolean;
  /** «Sugerencias de herramientas» on for whoever speaks, outside a tool project (lib/tools/suggestions.ts):
   *  `tool-suggestions` is offered. */
  readonly toolSuggestions?: boolean;
  /** A game project (spec local 2026-11-05-modo-juego-design, §8.5): `game-development` is offered and its Phaser
   *  references are served; `frontend-design` is Claude's method without the app guide. */
  readonly game?: boolean;
  /** A theme project (spec local 2026-11-27-temas-del-workspace, §4.5): `theme-development` is offered. */
  readonly theme?: boolean;
  /** Curated MCP directory ids currently active for the speaker (spec 2026-12-02, §5.5): unlocks their paired skills. */
  readonly activeDirectoryIds?: ReadonlySet<string>;
}

export interface GeneratedSkill {
  readonly name: string;
  readonly description: string;
  /** Whether this context offers it. */
  readonly when: (ctx: BundledContext) => boolean;
  /** Its files by path relative to its folder; `SKILL.md` without its frontmatter. */
  readonly files: (ctx: BundledContext) => Readonly<Record<string, string>>;
}

/** What each deliverable's manual covers, for its catalog line. */
const ARTIFACT_KINDS: Readonly<Record<ArtifactKind, string>> = {
  dashboard: "a dashboard deliverable (its data, layout, charts and checks)",
  slides: "a slide deck deliverable (its deck file, the 1920x1080 canvas, layout and checks)",
  image: "a promotional image deliverable (its prompt, sizes and reuse)",
  motion: "a motion video deliverable (its timeline, frames, narration and checks)",
  audio: "an audio or narration deliverable (its voice, takes and reuse)",
};

// Only for a kind this server can render, like create_deliverable's kinds: the switch alone never
// advertises a renderer the deployment can't run (lib/artifacts/capabilities.ts).
const artifactSkills: GeneratedSkill[] = (Object.entries(ARTIFACT_KINDS) as [ArtifactKind, string][]).map(([kind, what]) => ({
  name: `artifact-${kind}`,
  description: `How to author ${what} with create_deliverable. Load it before writing a ${kind} deliverable.`,
  when: (ctx) => availableArtifactKinds(ctx.env).includes(kind),
  files: () => ({ "SKILL.md": artifactManuals[`/.openlen/docs/deliverables/${kind}.md`]! }),
}));

const LIBRARIES_POINTER =
  "The libraries that survive publishing (charts, carousels, galleries), with their exact tags, are in references/libraries.md: read it before adding one.";

/** The design guide: a page's or an app's, then what Claude's frontend-design adds. */
const frontendDesign: GeneratedSkill = {
  name: "frontend-design",
  description:
    "OpenLen's design guide for color, type, dark mode and finish, with Claude's frontend-design method. Load it before writing a page or an app from scratch, or a redesign. What you add to something that already exists is written the way it already is.",
  when: () => true,
  files: (ctx): Record<string, string> => {
    // A game's menus and HUD: Claude's method, without the app guide (a point of sale is not a game).
    if (ctx.app && ctx.game) return { "SKILL.md": FROM_CLAUDE_FRONTEND_DESIGN };
    if (unifiedProjectEnabled(ctx.env) && !ctx.tool && !ctx.theme) {
      const docs = partirElManual().docs;
      // Avoid repeating the maps/videos iframe URL already stated once in the unified base contract.
      const appGuide = GUIA_DE_LA_APP.replace(/\n• MAPS and VIDEOS are <iframe>s[^\n]*/, "");
      return {
        "SKILL.md": `${docs[RUTA_GUIA]}\n\n${appGuide}\n\n${FROM_CLAUDE_FRONTEND_DESIGN}\n\n${LIBRARIES_POINTER}`,
        "references/libraries.md": docs[RUTA_LIBRERIAS]!,
      };
    }
    if (ctx.app) return { "SKILL.md": `${GUIA_DE_LA_APP}\n\n${FROM_CLAUDE_FRONTEND_DESIGN}` };
    const docs = partirElManual().docs;
    return {
      "SKILL.md": `${docs[RUTA_GUIA]}\n\n${FROM_CLAUDE_FRONTEND_DESIGN}\n\n${LIBRARIES_POINTER}`,
      "references/libraries.md": docs[RUTA_LIBRERIAS]!,
    };
  },
};

/** How a page becomes an app: retired when OPENLEN_UNIFIED_PROJECT=1 (replaced by `react-app`). */
const convertToApp: GeneratedSkill = {
  name: "convert-to-app",
  description:
    "How a web app is built here (React in /src, its packages, its screens, its data). Load it before converting a page into an app with convert_to_app, and only after the user said yes.",
  when: (ctx) => !unifiedProjectEnabled(ctx.env) && ctx.app === null,
  files: (ctx) => {
    const whole = guiaParaConvertir(ctx.env);
    const cut = whole.indexOf("\n\n");
    return {
      "SKILL.md": `${whole.slice(0, cut)}\n\nThe rules every app follows once converted are in references/app-manual.md: read it before writing /src.`,
      "references/app-manual.md": whole.slice(cut + 2),
    };
  },
};

/** UNIFIED PROJECT (Bloque 1, spec 2026-12-11): on-demand React + TypeScript app skill (progressive disclosure). */
const reactApp: GeneratedSkill = {
  name: "react-app",
  description:
    "How to build a React + TypeScript web app in /src on OpenLen (minimal shell, HashRouter, preinstalled packages, open npm, Tailwind 3, Vite imports, Vitest and canvas Design panel). Load it before building a React app from scratch or evolving an HTML site to /src.",
  when: (ctx) => unifiedProjectEnabled(ctx.env) && !ctx.game && !ctx.tool && !ctx.theme,
  files: (ctx) => {
    const manual = functionsEnabledIn(ctx.env) ? conEdgeFunctions(manualSinPartir(), ctx.env) : manualSinPartir();
    return reactAppSkillFiles(manual, ctx.env);
  },
};

/** MULTI-LANGUAGE (Bloque 2, spec 2026-12-11): on-demand custom web build skill (Vue, Svelte, Astro, Solid, Vite). */
const customWebBuild: GeneratedSkill = {
  name: "custom-web-build",
  description:
    "How to configure and build Vue, Svelte, SvelteKit (static), Astro, Solid, Preact, or custom Vite web apps into /dist in the E2B sandbox for OpenLen canvas preview and static publishing on *.openlen.app. Load before setting up any non-React web framework.",
  when: (ctx) => multiLangEnabled(ctx.env) && !ctx.game && !ctx.tool && !ctx.theme,
  files: () => customWebBuildSkillFiles(),
};

/** MULTI-LANGUAGE (Bloque 2, spec 2026-12-11): on-demand Rust & WebAssembly skill. */
const rustWasm: GeneratedSkill = {
  name: "rust-wasm",
  description:
    "How to build and test Rust crates and WebAssembly (wasm-pack --target web) modules in OpenLen's E2B sandbox, either standalone into /dist or hybrid inside HTML/React apps. Load before writing Rust or WASM code.",
  when: (ctx) => multiLangEnabled(ctx.env) && !ctx.game && !ctx.tool && !ctx.theme,
  files: (ctx) => rustWasmSkillFiles(ctx.env),
};

/** MULTI-LANGUAGE (Bloque 2, spec 2026-12-11): on-demand Python & Pyodide skill. */
const pythonDev: GeneratedSkill = {
  name: "python-dev",
  description:
    "How to write and test Python scripts, CLIs, and exportable APIs in the E2B sandbox, or build browser-hosted Python web apps with Pyodide that publish statically on *.openlen.app. Load before writing Python projects.",
  when: (ctx) => multiLangEnabled(ctx.env) && !ctx.game && !ctx.tool && !ctx.theme,
  files: () => pythonDevSkillFiles(),
};

export const GENERATED_SKILLS: readonly GeneratedSkill[] = [
  frontendDesign,
  convertToApp,
  reactApp,
  customWebBuild,
  rustWasm,
  pythonDev,
  ...artifactSkills,
];
