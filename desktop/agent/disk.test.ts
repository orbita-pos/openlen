import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Disk } from "./disk";
import { toPosix } from "./paths";
import { pdfReader } from "./pdf";
import { search } from "./search";
import { ENDS, NAMES, PLACES, STARTS, STEMS, CODE, isSecret } from "./secrets";
import { decode, encode } from "./text";

let cwd = "";
let disk: Disk;
const at = (p: string) => join(cwd, p);
const put = (p: string, what: string | Buffer) => {
  mkdirSync(dirname(at(p)), { recursive: true });
  writeFileSync(at(p), what);
};
const make = () => new Disk({ cwd, search: async (s) => search(s), readPdf: pdfReader(() => import("../../node_modules/pdfjs-dist/legacy/build/pdf.mjs" as string)) });
const say = async (tool: Parameters<Disk["run"]>[0], args: Record<string, unknown>) => String((await disk.run(tool, args)).response.tool_result);

beforeEach(() => {
  cwd = realpathSync.native(mkdtempSync(join(tmpdir(), "len disk ñ-")));
  disk = make();
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

describe("Read", () => {
  it("numbers the lines, and gives a part", async () => {
    put("a b/ñ.txt", "one\r\ntwo\r\nthree");
    expect(await say("Read", { file_path: "a b/ñ.txt" })).toBe("1\tone\n2\ttwo\n3\tthree");
    expect(await say("Read", { file_path: toPosix(at("a b/ñ.txt")), offset: 2, limit: 1 })).toBe("2\ttwo");
  });
  it("an image is seen, and a file that isn't text isn't", async () => {
    put("p.png", Buffer.from([137, 80, 78, 71]));
    expect((await disk.run("Read", { file_path: "p.png" })).images).toEqual([{ mimeType: "image/png", dataBase64: "iVBORw==" }]);
    put("x.bin", Buffer.from([1, 0, 2]));
    expect(await say("Read", { file_path: "x.bin" })).toContain("isn't text");
  });
  it("the text of a PDF", async () => {
    put("a.pdf", pdf("Hola Ana"));
    expect(await say("Read", { file_path: "a.pdf" })).toBe("[Page 1 of 1]\nHola Ana");
    expect(await say("Read", { file_path: "a.pdf", pages: "4" })).toContain("has 1 pages");
    put("bad.pdf", "nope");
    expect(await say("Read", { file_path: "bad.pdf" })).toContain("can't be opened");
  });
  it("says what there is instead", async () => {
    put("menu.tsx", "");
    expect(await say("Read", { file_path: "menu.ts" })).toContain(`Did you mean ${toPosix(at("menu.tsx"))}`);
    expect(await say("Read", { file_path: "." })).toContain("is a folder");
  });
});

describe("changing", () => {
  it("🔴 only what was read, and as it was when it was read", async () => {
    put("a.ts", "let a = 1;\nlet b = 2;\n");
    const edit = { file_path: "a.ts", old_string: "a = 1", new_string: "a = 9" };
    expect(await say("Edit", edit)).toContain("have not read");
    expect(await say("Write", { file_path: "a.ts", content: "x" })).toContain("have not read");
    await disk.run("Read", { file_path: "A.TS" });
    put("a.ts", "let a = 7;\nlet b = 2;\n");
    expect(await say("Edit", edit)).toContain("changed after you read");
    expect(await say("Write", { file_path: "a.ts", content: "x" })).toContain("changed after you read");
    await disk.run("Read", { file_path: "a.ts" });
    const done = await disk.run("Edit", { ...edit, old_string: "a = 7" });
    expect(readFileSync(at("a.ts"), "utf8")).toBe("let a = 9;\nlet b = 2;\n");
    expect(done.change).toEqual({ path: at("a.ts"), before: "let a = 7;\nlet b = 2;\n", after: "let a = 9;\nlet b = 2;\n" });
    expect(readdirSync(cwd)).toEqual(["a.ts"]);
    disk.forget();
    expect(await say("Edit", { ...edit, old_string: "a = 9", new_string: "a = 1" })).toContain("have not read");
  });

  it("🔴 keeps the encoding and the ends of line", async () => {
    const cases: Record<string, Buffer> = {
      crlf: Buffer.from("á\r\nb\r\n"),
      bom: Buffer.from("\uFEFFá\r\nb\r\n"),
      le: Buffer.from("\uFEFFá\r\nb\r\n", "utf16le"),
      be: Buffer.from("\uFEFFá\r\nb\r\n", "utf16le").swap16(),
      old: Buffer.from("á\r\nb\r\n", "latin1"),
    };
    for (const [name, bytes] of Object.entries(cases)) {
      put(name, bytes);
      expect(await say("Read", { file_path: name }), name).toBe("1\tá\n2\tb\n3\t");
      await disk.run("Edit", { file_path: name, old_string: "b", new_string: "é" });
      const now = decode(readFileSync(at(name)))!;
      expect(now, name).toEqual({ text: "á\r\né\r\n", encoding: decode(bytes)!.encoding });
    }
    expect(await say("Edit", { file_path: "old", old_string: "é", new_string: "日" })).toContain("old encoding");
    expect(encode({ text: "€ñ", encoding: "windows-1252" })).toEqual(Buffer.from([0x80, 0xf1]));
  });

  it("creates with its folders, and doesn't touch what isn't text", async () => {
    expect(await say("Write", { file_path: "x/y/z.md", content: "hola" })).toContain("Created");
    expect(readFileSync(at("x/y/z.md"), "utf8")).toBe("hola");
    expect(await say("Edit", { file_path: "x/y/z.md", old_string: "hola", new_string: "adiós" })).toContain("Edited");
    put("x.bin", Buffer.from([1, 0, 2]));
    expect(await say("Write", { file_path: "x.bin", content: "a" })).toContain("isn't text");
  });

  it("several edits, all or none, one call after another", async () => {
    put("a.txt", "a b c");
    await disk.run("Read", { file_path: "a.txt" });
    const no = { file_path: "a.txt", edits: [{ old_string: "a", new_string: "1" }, { old_string: "z", new_string: "2" }] };
    expect(await say("MultiEdit", no)).toContain("edit #2");
    expect(readFileSync(at("a.txt"), "utf8")).toBe("a b c");
    await Promise.all(["a", "b", "c"].map((l) => disk.run("Edit", { file_path: "a.txt", old_string: l, new_string: l.repeat(2) })));
    expect(readFileSync(at("a.txt"), "utf8")).toBe("aa bb cc");
  });

  it("shows what it would do without doing it", async () => {
    put("a.txt", "a");
    await disk.run("Read", { file_path: "a.txt" });
    expect(await disk.preview("Edit", { file_path: "a.txt", old_string: "a", new_string: "b" })).toEqual({ change: { path: at("a.txt"), before: "a", after: "b" } });
    expect(await disk.preview("Edit", { file_path: "a.txt", old_string: "z", new_string: "b" })).toMatchObject({ failed: { response: { ok: false } } });
    expect(readFileSync(at("a.txt"), "utf8")).toBe("a");
    expect(await disk.preview("Write", { file_path: "n/new.txt", content: "b" })).toMatchObject({ change: { before: null } });
    expect(existsSync(at("n"))).toBe(false);
  });
});

describe("Glob and Grep", () => {
  for (const git of [false, true])
    it(`🔴 leave out what isn't the person's work (${git ? "with" : "without"} git)`, async () => {
      put("src/a.ts", "needle\nx");
      put("node_modules/m/i.js", "needle");
      put(".env", "KEY=needle");
      put("deep/node_modules/m.js", "needle");
      put("x.bin", Buffer.from("needle\0"));
      const out = realpathSync.native(mkdtempSync(join(tmpdir(), "len-out-")));
      writeFileSync(join(out, "far.ts"), "needle");
      symlinkSync(out, at("way"), "junction");
      if (git) {
        put(".gitignore", "ignored.ts\n");
        put("ignored.ts", "needle");
        execFileSync("git", ["init", "-q"], { cwd });
      }
      expect(await say("Grep", { pattern: "needle" })).toBe("1 matching file\nsrc/a.ts");
      expect(await say("Grep", { pattern: "needle", output_mode: "content" })).toBe("src/a.ts:1:needle");
      expect(await say("Glob", { pattern: "**/*.ts" })).toBe("src/a.ts");
      expect(await say("Glob", { pattern: "*.ts", path: "src" })).toBe("src/a.ts");
      expect(await say("Glob", { pattern: `${toPosix(cwd)}/src/*.ts` })).toBe("src/a.ts");
      expect(await say("Glob", { pattern: "*.ts", path: out })).toBe(toPosix(join(out, "far.ts")));
      expect(await say("Grep", { pattern: "needle", path: ".env" })).toContain("holds keys");
      expect(await say("Grep", { pattern: "needle", path: "node_modules" })).toContain("m/i.js");
      expect(await say("Grep", { pattern: "x", type: "rust" })).toBe("No file matches.");
      expect(await say("Glob", { pattern: "*", path: "nowhere" })).toContain("nothing at");
      rmSync(out, { recursive: true });
    });
});

it("🔴 the list of files with keys is the app's", () => {
  const rust = readFileSync(join(import.meta.dirname, "../src-tauri/src/review.rs"), "utf8");
  const body = rust.slice(rust.indexOf("pub fn is_secret"), rust.indexOf("\n}\n", rust.indexOf("pub fn is_secret")));
  const words = [...body.matchAll(/"([^"\n]+)"/g)].map((m) => m[1]).filter((w) => w !== ".{e}" && w !== "/{p}").sort();
  expect([...ENDS, ...STARTS, ...PLACES, ...NAMES, ...STEMS, ...CODE].sort()).toEqual(words);
  expect([".env.local", "a/prod.env", "B.PEM", "secrets.json", ".secrets", "C:\\a\\.aws\\config", ".kube/config"].every(isSecret)).toBe(true);
  expect(["secrets.ts", "environment.ts", "keys.md"].some(isSecret)).toBe(false);
});

function pdf(text: string): string {
  const stream = `BT /F1 12 Tf 10 100 Td (${text}) Tj ET`;
  const objs = [
    "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${stream.length}>>stream\n${stream}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return n; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return out;
}
