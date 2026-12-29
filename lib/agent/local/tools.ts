// THE TOOLS LEN IS TOLD ABOUT in a folder of the person's computer. Those of files are the web's, which are Claude Code's
// (`ficheros/declaraciones.ts`), with the words that speak of a website changed. The app runs them.
import { DECLARACIONES_DE_FICHEROS } from "@/lib/agent/ficheros/declaraciones";
import { ASK_USER_QUESTION } from "@/lib/agent/ask-user-question";
import { EXIT_PLAN_MODE } from "@/lib/agent/plan-mode";
import { TODO_WRITE_DECLARATION } from "@/lib/agent/todo-write";
import { DECLARACION_WEB_FETCH, DECLARACION_WEB_SEARCH } from "@/lib/agent/web/herramientas";
import type { LocalConnectors, LocalExtra } from "./contract";

type Declaration = Record<string, unknown>;

const WORDS: readonly (readonly [string, string])[] = [
  ["Reads a file of this website and returns it with numbered lines.", "Reads a file and returns it with numbered lines. It also shows an image."],
  ["It also reads a PDF the user attached, as images of its pages: one of more than 10 pages only by range, with pages, at most 20 per call.", "It also reads the text of a PDF: one of more than 10 pages only by range, with pages, at most 20 per call."],
  ["Changes a file of this website by replacing exact text.", "Changes a file by replacing exact text."],
  ["Creates a file of this website or replaces it whole; writing /<slug>/index.html creates that page. Keep it for a page the request needs and for full rewrites, and change part of a page with Edit.", "Creates a file, with the folders it needs, or replaces it whole. Keep it for files the request needs and for full rewrites, and change part of a file with Edit."],
  ["Searches the text of this website's files with a regular expression:", "Searches the text of files with a regular expression:"],
  ["Lists the files of this website whose path matches a glob pattern,", "Lists the files whose path matches a glob pattern,"],
  ["Absolute path of the file, e.g. /index.html or /menu/index.html", "Absolute path of the file"],
  ["Absolute path of the file to save, e.g. /contacto/index.html", "Absolute path of the file to save"],
  ["leave it out to search the whole site.", "leave it out to search the whole folder. What git ignores is left out."],
  ['e.g. "**/*.html" for every page', 'e.g. "**/*.ts"'],
  ["Leave it out to search the whole site,", "Leave it out to search the whole folder,"],
  [' e.g. "*.html" or "menu/*" (rg --glob)', ' e.g. "*.ts" or "src/*" (rg --glob)'],
  [": html, js (also .jsx), ts (also .tsx), css, json, md, sql.", ", e.g. js, ts, py, rust, md."],
];

function inAFolder(text: string): string {
  return WORDS.reduce((said, [from, to]) => said.split(from).join(to), text);
}

/** Every description inside, and nothing else. */
function reworded<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reworded) as T;
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [key, key === "description" && typeof v === "string" ? inAFolder(v) : reworded(v)]),
  ) as T;
}

const files = (): Declaration[] =>
  DECLARACIONES_DE_FICHEROS.map((d) => {
    const said = reworded(d) as Declaration;
    if (said.name === "Read") {
      // The person's images are shown whole: this one isn't kept in the app.
      const { region: _region, ...properties } = (said.parameters as { properties: Declaration }).properties;
      return { ...said, parameters: { ...(said.parameters as Declaration), properties } };
    }
    return said;
  });

const command = (shell: "bash" | "powershell"): Declaration => ({
  name: shell,
  description:
    `Runs a command in ${shell === "bash" ? "Git Bash" : "PowerShell"} on the user's computer and returns what it prints. The working folder is kept between calls; variables aren't. ` +
    "It waits up to 2 minutes, or what timeout says, at most 10. For a server or anything that doesn't end by itself use run_in_background, and look at it with bash_output. Nobody can answer a command that asks: pass it what it needs. " +
    "To read, search or change files use their own tools.",
  parameters: {
    type: "OBJECT",
    properties: {
      command: { type: "STRING", description: "The command to run" },
      description: { type: "STRING", description: "What it does, in a few plain words of the user's language: they read it before saying yes." },
      timeout: { type: "NUMBER", description: "Milliseconds to wait, at most 600000. 120000 if you leave it out." },
      run_in_background: { type: "BOOLEAN", description: "Leaves it running and returns at once with its id." },
    },
    required: ["command", "description"],
  },
});

const REST: readonly Declaration[] = [
  {
    name: "bash_output",
    description: "What a command left running has printed since you last looked, and whether it is still running.",
    parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "The id it was given" } }, required: ["id"] },
  },
  {
    name: "kill_shell",
    description: "Ends a command left running.",
    parameters: { type: "OBJECT", properties: { id: { type: "STRING", description: "The id it was given" } }, required: ["id"] },
  },
  {
    name: ASK_USER_QUESTION,
    description:
      "Shows the user one question with 2 to 4 answers to choose from, and waits. Only when you are blocked on a decision that is genuinely theirs: one you cannot resolve from the request, the files, or sensible defaults. If the answer isn't one of a few, ask in your reply instead and end there.",
    parameters: {
      type: "OBJECT",
      properties: {
        question: { type: "STRING", description: "The question, in their language." },
        options: { type: "ARRAY", description: "The answers, a few words each, the one you recommend first.", items: { type: "STRING" } },
      },
      required: ["question", "options"],
    },
  },
  {
    name: EXIT_PLAN_MODE,
    description:
      "Use only in plan mode. Presents your plan for the user's review and, if they approve it, leaves plan mode. If they keep planning, revise and present it again.",
    parameters: {
      type: "OBJECT",
      properties: { plan: { type: "STRING", description: "The complete plan, as markdown, starting with a # heading that names it." } },
      required: ["plan"],
    },
  },
];

const FETCH: Declaration = {
  ...DECLARACION_WEB_FETCH,
  description:
    "Reads one web page and returns it as markdown, up to 50,000 characters. It does not run the page's JavaScript, so a page built by it comes back almost empty: then open it in the browser, or ask the user to paste the text, instead of retrying. Cite the URL when you use it. At most 5 pages per turn.",
};

export function localTools(shell: "bash" | "powershell", extras: readonly LocalExtra[], connectors: LocalConnectors | null = null): Declaration[] {
  const own = new Set(extras.map((e) => e.name));
  return [
    ...files(),
    command(shell),
    ...REST,
    { ...TODO_WRITE_DECLARATION },
    { ...DECLARACION_WEB_SEARCH },
    FETCH,
    ...extras.map((e) => ({ name: e.name, description: e.description, parameters: e.parameters })),
    ...(connectors?.tools ?? []).filter((t) => !own.has(String(t.name))),
  ];
}
