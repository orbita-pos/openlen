// READ, EDIT, MULTIEDIT, WRITE, GLOB AND GREP on the disk. What they answer and what they refuse is the web's own code
// (`lib/agent/ficheros`): here only where the text comes from and where it goes.
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import type { ToolOutcome } from "@/lib/agent/tools";
import { coercerEntradaEdit, planearEdit, type PlanDeEdit } from "@/lib/agent/ficheros/edit";
import type { EntradaGlob } from "@/lib/agent/ficheros/glob";
import type { EntradaGrep } from "@/lib/agent/ficheros/grep";
import { coercerEntradaMultiEdit, planearMultiEdit } from "@/lib/agent/ficheros/multi-edit";
import { ejecutarRead, normalizarFinales, type Leidos } from "@/lib/agent/ficheros/read";
import { CLAVE_TOOL_RESULT, exito, fallo, formatoDeBytes, type Resultado } from "@/lib/agent/ficheros/resultado";
import { coercerEntradaWrite, planearWrite } from "@/lib/agent/ficheros/write";
import { absolute, realOf, toPosix } from "./paths";
import type { Search } from "./search";
import { isSecret } from "./secrets";
import { decode, encode, type Text } from "./text";

export const FILE_TOOLS = ["Read", "Edit", "MultiEdit", "Write", "Glob", "Grep"] as const;
export type FileTool = (typeof FILE_TOOLS)[number];

export interface Change {
  readonly path: string;
  readonly before: string | null;
  readonly after: string;
}
export type FileOutcome = ToolOutcome & { readonly change?: Change };
export type ReadPdf = (bytes: Buffer, pages: { first: number; last: number } | null) => Promise<{ text: string } | { error: string }>;

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024;
const IMAGES: Readonly<Record<string, string>> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

type Planned = { readonly at: string; readonly now: Text | null; readonly bytes: Buffer | null; readonly plan: PlanDeEdit; readonly note?: string };

const outcome = (r: Resultado, more: Partial<FileOutcome> = {}): FileOutcome => ({
  response: r.ok ? { ok: true, [CLAVE_TOOL_RESULT]: r.texto } : { ok: false, error: r.error, [CLAVE_TOOL_RESULT]: r.texto },
  ...more,
});
const why = (err: unknown): string => {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === "EACCES" || code === "EPERM" ? "Windows doesn't let it: it is open in another program, read-only, or not the user's." : (code ?? "it failed");
};

export class Disk {
  private readonly read: Leidos = new Map();
  /** One change after another: two at once on the same file would each undo the other. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly o: { cwd: string; search(s: Search, signal?: AbortSignal): Promise<Resultado>; readPdf: ReadPdf },
  ) {}

  /** What was read is no longer in front of the model: it has to read again before it changes anything. */
  forget(): void {
    this.read.clear();
  }

  async run(tool: FileTool, args: Record<string, unknown>, signal?: AbortSignal): Promise<FileOutcome> {
    if (tool === "Read") return this.open(args);
    if (tool === "Glob" || tool === "Grep") return outcome(await this.look(tool, args, signal));
    const mine = this.turn.then(() => this.change(tool, args));
    this.turn = mine.catch(() => {});
    return mine;
  }

  /** What an edit would leave, to be seen before saying yes, or why it can't be made. Nothing is touched. */
  async preview(tool: "Edit" | "MultiEdit" | "Write", args: Record<string, unknown>): Promise<{ change: Change } | { failed: FileOutcome }> {
    const planned = await this.planned(tool, args);
    if ("error" in planned) return { failed: outcome(fallo(planned.error)) };
    const { at, now, plan } = planned;
    return plan.ok ? { change: { path: at, before: now?.text ?? null, after: plan.contenido } } : { failed: outcome(plan.resultado) };
  }

  private place(path: unknown): { at: string } | { error: string } {
    const whole = absolute(typeof path === "string" ? path : "", this.o.cwd);
    if ("error" in whole) return whole;
    const at = realOf(whole.path);
    return at ? { at } : { error: `${String(path)} can't be reached: it is a link to nowhere, or not the user's to open.` };
  }

  private async open(args: Record<string, unknown>): Promise<FileOutcome> {
    const place = this.place(args.file_path ?? args.path);
    if ("error" in place) return outcome(fallo(place.error));
    const { at } = place;
    const path = toPosix(at);
    try {
      const stat = await fs.stat(at);
      if (stat.isDirectory()) return outcome(fallo(`${path} is a folder: list it with Glob or a command.`));
      if (!stat.isFile()) return outcome(fallo(`${path} isn't a file.`));
      if (stat.size > MAX_BYTES) return outcome(fallo(`${path} is ${formatoDeBytes(stat.size)}: too big to read. Look at a part of it with a command.`));
      const bytes = await fs.readFile(at);
      const mimeType = IMAGES[extname(at).toLowerCase()];
      if (mimeType) {
        if (bytes.length > MAX_IMAGE_BYTES) return outcome(fallo(`${path} is ${formatoDeBytes(bytes.length)} and an image can be at most ${formatoDeBytes(MAX_IMAGE_BYTES)}. Make a smaller copy with a command and read that one.`));
        return outcome(exito(`The image ${path} (${formatoDeBytes(bytes.length)}) follows.`), { images: [{ mimeType, dataBase64: bytes.toString("base64") }] });
      }
      if (extname(at).toLowerCase() === ".pdf") {
        const pages = pagesOf(args.pages);
        if (pages === undefined) return outcome(fallo('pages is a page or a range, like "3" or "1-5".'));
        const said = await this.o.readPdf(bytes, pages);
        return outcome("error" in said ? fallo(said.error) : exito(said.text));
      }
      const text = decode(bytes);
      if (!text) return outcome(fallo(`${path} isn't text (${formatoDeBytes(bytes.length)}), so it can't be read as such.`));
      const whole = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined);
      return outcome(
        ejecutarRead({ file_path: path, offset: whole(args.offset), limit: whole(args.limit) }, { ficheros: [path], contenido: () => text.text }, this.read),
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") return outcome(fallo(`${path} can't be read: ${why(err)}`));
      return outcome(fallo(await this.missing(at)));
    }
  }

  private async missing(at: string): Promise<string> {
    const stem = basename(at, extname(at)).toLowerCase();
    const near = (await fs.readdir(dirname(at)).catch(() => [])).find((name) => basename(name, extname(name)).toLowerCase() === stem);
    return `There is no file at ${toPosix(at)}. The folder is ${toPosix(this.o.cwd)}.${near ? ` Did you mean ${toPosix(join(dirname(at), near))}?` : ""}`;
  }

  private async planned(tool: "Edit" | "MultiEdit" | "Write", args: Record<string, unknown>): Promise<Planned | { error: string }> {
    const place = this.place(args.file_path ?? args.path);
    if ("error" in place) return place;
    const { at } = place;
    const path = toPosix(at);
    const raw = { ...args, file_path: path };
    let bytes: Buffer | null = null;
    try {
      const stat = await fs.stat(at);
      if (!stat.isFile()) return { error: `${path} isn't a file.` };
      if (stat.size > MAX_BYTES) return { error: `${path} is too big to change like this.` };
      bytes = await fs.readFile(at);
    } catch (err) {
      if (!["ENOENT", "ENOTDIR"].includes((err as NodeJS.ErrnoException).code ?? "")) return { error: `${path} can't be read: ${why(err)}` };
    }
    const now = bytes && decode(bytes);
    if (bytes && !now) return { error: `${path} isn't text: these tools can't change it.` };
    const site = { ficheros: now ? [path] : [], contenido: () => now?.text ?? null };
    const written = coercerEntradaWrite(raw);
    const isNew = (content: string): PlanDeEdit => ({ ok: true, ruta: path, contenido: content, crea: true, respuesta: () => `Created ${path}.` });
    if (tool === "Write") return { at, now, bytes, plan: now ? planearWrite(written.entrada, site, this.read) : isNew(written.entrada.content), note: written.nota };
    if (!now) {
      const edit = coercerEntradaEdit(raw);
      return tool === "Edit" && edit.old_string === "" ? { at, now, bytes, plan: isNew(edit.new_string) } : { error: await this.missing(at) };
    }
    return { at, now, bytes, plan: tool === "Edit" ? planearEdit(coercerEntradaEdit(raw), site, this.read) : planearMultiEdit(coercerEntradaMultiEdit(raw), site, this.read) };
  }

  private async change(tool: "Edit" | "MultiEdit" | "Write", args: Record<string, unknown>): Promise<FileOutcome> {
    const planned = await this.planned(tool, args);
    if ("error" in planned) return outcome(fallo(planned.error));
    const { at, now, bytes, plan, note } = planned;
    if (!plan.ok) return outcome(plan.resultado);
    const path = toPosix(at);
    const after = encode({ text: plan.contenido, encoding: now?.encoding ?? "utf8" });
    if (!after) return outcome(fallo(`${path} is saved in an old encoding (${now!.encoding}) that has no place for some character of the new text. Nothing was changed.`));
    try {
      await save(at, after, bytes);
    } catch (err) {
      return outcome(fallo(err instanceof Moved ? "The file changed just now, before this was saved. Read it again before changing it." : `${path} couldn't be saved: ${why(err)} Nothing was changed.`));
    }
    this.read.set(path, { instantanea: normalizarFinales(plan.contenido), offset: undefined, limit: undefined });
    const said = plan.respuesta({ guardadoIgual: true });
    return outcome(exito(note ? `${said}\n${note}` : said), { change: { path: at, before: now?.text ?? null, after: plan.contenido } });
  }

  private async look(tool: "Glob" | "Grep", args: Record<string, unknown>, signal?: AbortSignal): Promise<Resultado> {
    if (typeof args.pattern !== "string" || args.pattern === "") return fallo("pattern is missing.");
    let pattern = args.pattern;
    let path = typeof args.path === "string" && args.path.trim() ? args.path : this.o.cwd;
    // A whole path in the pattern has its folder in it: what comes before the first sign.
    const whole = tool === "Glob" ? /^((?:[a-zA-Z]:[\\/]|\/[a-zA-Z]\/)[^*?{[]*[\\/])?(.*)$/s.exec(pattern) : null;
    if (whole?.[1]) [path, pattern] = [whole[1], whole[2]!];
    const place = this.place(path);
    if ("error" in place) return fallo(place.error);
    const stat = await fs.stat(place.at).catch(() => null);
    if (!stat) return fallo(`There is nothing at ${toPosix(place.at)}. The folder is ${toPosix(this.o.cwd)}.`);
    if (stat.isFile() && isSecret(place.at)) return fallo("That file holds keys, so it isn't searched.");
    const input = { ...args, pattern: tool === "Glob" ? pattern.replaceAll("\\", "/") : pattern };
    const base = { cwd: this.o.cwd, root: place.at };
    return this.o.search(tool === "Glob" ? { ...base, tool, args: input as EntradaGlob } : { ...base, tool, args: input as EntradaGrep }, signal);
  }
}

function pagesOf(said: unknown): { first: number; last: number } | null | undefined {
  if (said === undefined || said === null || said === "") return null;
  const range = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(String(said));
  if (!range) return undefined;
  const first = Number(range[1]);
  const last = Number(range[2] ?? range[1]);
  return first >= 1 && last >= first ? { first, last } : undefined;
}

class Moved extends Error {}

/** All of it or nothing: written beside, and put in its place. `before` is what was there when it was decided. */
async function save(at: string, bytes: Buffer, before: Buffer | null): Promise<void> {
  await fs.mkdir(dirname(at), { recursive: true });
  const beside = join(dirname(at), `.${basename(at)}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    await fs.writeFile(beside, bytes, { flag: "wx", flush: true, mode: before ? (await fs.stat(at)).mode : undefined });
    const now = await fs.readFile(at).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });
    if (before ? !now?.equals(before) : now !== null) throw new Moved();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await fs.rename(beside, at);
      } catch (err) {
        // The antivirus or an indexer looking at it lets go in a moment.
        if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
        await new Promise((r) => setTimeout(r, 40 * attempt));
      }
    }
  } finally {
    await fs.rm(beside, { force: true }).catch(() => {});
  }
}
