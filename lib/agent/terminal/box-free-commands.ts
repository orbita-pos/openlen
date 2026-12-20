// WHAT LEN MINI RUNS WITHOUT THE BOX (spec local 2026-12-19-len-mini-fase-2-hallazgos, «la caja sólo cuando hace
// falta», approved by Jesús on 20/12). In the bench, Len mini opened the E2B box in 21 of 48 turns, mostly for
// `grep -n`, `wc -l` or `ls`, and paid for it per second until the turn ended: about a fifth of what mini cost.
// Telling the model to use Grep and Read instead (P1) did not change the habit. The interpreted terminal answers
// those commands with the same output and costs nothing, so a mini turn runs them there and opens the box with the
// first command that needs a real process.
//
// Since 21/12 (spec local 2026-12-21-len-mini-mas-barato-hallazgos, lever A1) it also WRITES files: mkdir, cp, mv,
// rm, touch, tee, sed -i, and output or a quoted heredoc sent to a file. In the bench of 20/12 mini opened the box in
// 10 of its 17 boxed runs with exactly that (`mkdir -p`, `sed -i`, `cat > … <<'EOF'`) and paid for it until the turn
// ended. The interpreted terminal saves each change through Write's guards when the command ends
// (`guardarLoDeLaTerminal`), so a box opened later starts from what is already saved, as it does today. What stays
// out is what would come out different: no variable, no assignment, no job, nothing computed by a process, and no
// file content that names a variable (`$HOME` is / here and not in the box). Anything this does not recognise opens
// the box, as before. Pure; it parses with the interpreted terminal's own parser.
import { parse } from "just-bash";

/** Commands the interpreted terminal runs exactly like the box. `supabase` is answered by OpenLen in both. */
const BOX_FREE = new Set([
  "grep", "egrep", "fgrep", "wc", "ls", "cat", "head", "tail", "find", "sort", "uniq", "cut", "tr", "diff", "echo", "printf", "pwd", "cd", "sed",
  "mkdir", "touch", "cp", "mv", "rm", "rmdir", "tee", "supabase",
]);
/** `find`'s actions that run something or write. */
const FIND_ACTIONS = new Set(["-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprint0", "-fprintf", "-fls"]);
/** Word parts that only read: text, quotes, globs and the value of a variable. */
const READING_PARTS = new Set(["Literal", "SingleQuoted", "DoubleQuoted", "Escaped", "Glob", "ParameterExpansion", "TildeExpansion", "BraceExpansion"]);

type Node = { readonly type: string; readonly [key: string]: unknown };

const isNode = (v: unknown): v is Node => typeof v === "object" && v !== null && typeof (v as Node).type === "string";

/** The word as plain text, or null when any part of it is computed. */
function literal(word: unknown): string | null {
  if (!isNode(word) || !Array.isArray(word.parts)) return null;
  let text = "";
  for (const p of word.parts as unknown[]) {
    if (!isNode(p)) return null;
    if (p.type === "Literal" && typeof p.value === "string") text += p.value;
    else if (p.type === "SingleQuoted" && typeof p.value === "string") text += p.value;
    else if (p.type === "DoubleQuoted") {
      const inner = literal(p);
      if (inner === null) return null;
      text += inner;
    } else return null;
  }
  return text;
}

function wordReads(word: unknown): boolean {
  if (!isNode(word) || !Array.isArray(word.parts)) return false;
  return (word.parts as unknown[]).every((p) => {
    if (!isNode(p)) return false;
    if (p.type === "CommandSubstitution") return scriptReads(p.body);
    if (p.type === "DoubleQuoted") return wordReads(p);
    return READING_PARTS.has(p.type);
  });
}

/** Output may go to a file named in plain text or to another descriptor (`2>&1`); input may come from a file or
 *  from a heredoc whose text names nothing computed (a quoted `<<'EOF'`, or one with no `$` in it). */
function redirectionReads(r: unknown): boolean {
  if (!isNode(r) || typeof r.operator !== "string") return false;
  const target = literal(r.target);
  if (r.operator === "<") return wordReads(r.target);
  if (r.operator === ">&" || r.operator === "<&") return target !== null && /^\d+$|^-$/.test(target);
  if (r.operator === ">" || r.operator === ">>" || r.operator === "&>" || r.operator === "&>>") return target !== null && target !== "";
  if (r.operator === "<<" || r.operator === "<<-") return isNode(r.target) && r.target.type === "HereDoc" && literal(r.target.content) !== null;
  return false;
}

function argsAllowed(name: string, args: readonly string[]): boolean {
  if (name === "find") return !args.some((a) => FIND_ACTIONS.has(a));
  if (name === "sed") {
    const flags = args.filter((a) => a.startsWith("-"));
    const inPlace = flags.some((f) => f.startsWith("--in-place") || (!f.startsWith("--") && f.slice(1).includes("i")));
    const quiet = flags.some((f) => f === "--quiet" || f === "--silent" || (!f.startsWith("--") && f.slice(1).includes("n")));
    return quiet || inPlace;
  }
  return true;
}

function commandReads(c: unknown): boolean {
  if (!isNode(c) || c.type !== "SimpleCommand") return false;
  if (Array.isArray(c.assignments) && c.assignments.length > 0) return false;
  const name = literal(c.name);
  if (name === null || !BOX_FREE.has(name)) return false;
  const words = Array.isArray(c.args) ? (c.args as unknown[]) : [];
  if (!words.every(wordReads)) return false;
  const args = words.map(literal).filter((a): a is string => a !== null);
  if (!argsAllowed(name, args)) return false;
  const redirections = Array.isArray(c.redirections) ? (c.redirections as unknown[]) : [];
  return redirections.every(redirectionReads);
}

function scriptReads(script: unknown): boolean {
  if (!isNode(script) || script.type !== "Script" || !Array.isArray(script.statements)) return false;
  return (script.statements as unknown[]).every((s) => {
    if (!isNode(s) || s.background === true || !Array.isArray(s.pipelines)) return false;
    return (s.pipelines as unknown[]).every((p) => isNode(p) && Array.isArray(p.commands) && (p.commands as unknown[]).every(commandReads));
  });
}

/** True when every part of `command` only reads with commands the interpreted terminal answers like the box. */
export function needsNoBox(command: string): boolean {
  if (command.trim() === "") return false;
  let ast: unknown;
  try {
    ast = parse(command);
  } catch {
    return false;
  }
  if (!isNode(ast) || !Array.isArray(ast.statements) || ast.statements.length === 0) return false;
  return scriptReads(ast);
}
