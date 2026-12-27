import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { absolute, isInside, realOf, toPosix, toWindows } from "./paths";

let root = "";
beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), "len-paths-")));
  mkdirSync(join(root, "in"));
  mkdirSync(join(root, "out"));
  writeFileSync(join(root, "out", "a.txt"), "a");
  symlinkSync(join(root, "out"), join(root, "in", "way"), "junction");
  symlinkSync(join(root, "gone"), join(root, "in", "broken"), "junction");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("paths", () => {
  it("go to Git Bash's and back", () => {
    for (const path of ["C:\\Users\\Ana López\\a.ts", "D:\\", "C:\\x"]) expect(toWindows(toPosix(path))).toBe(path);
    expect(toPosix("C:/Users/x/")).toBe("/c/Users/x");
    expect(toPosix("\\\\server\\share\\a")).toBe("//server/share/a");
  });

  it("are taken in any way a model writes them", () => {
    const at = (p: string) => absolute(p, "C:\\proj");
    for (const p of ["src/a.ts", "./src/a.ts", "/c/proj/src/a.ts", "C:/proj/src/a.ts", "C:\\proj\\x\\..\\src\\a.ts"]) expect(at(p)).toEqual({ path: "C:\\proj\\src\\a.ts" });
    expect(at("~/a")).toEqual({ path: join(homedir(), "a") });
    expect(at("/tmp/a")).toEqual({ path: join(tmpdir(), "a") });
  });

  it("🔴 that aren't what they look are refused", () => {
    for (const p of ["", "NUL", "src/con.txt", "a.txt:hidden", "/c/p/.env.", "/c/p/.env ", "\\\\?\\C:\\x", "\\\\.\\pipe\\x", "C:x", "/etc/passwd", "a\0b", "COM1"])
      expect(absolute(p === "/c/p/.env " ? "/c/p/.env /x" : p, "C:\\proj"), p).toHaveProperty("error");
  });

  it("🔴 say where they really are, also what doesn't exist yet", () => {
    expect(realOf(join(root, "in", "way", "a.txt"))).toBe(join(root, "out", "a.txt"));
    expect(realOf(join(root, "in", "way", "new", "b.txt"))).toBe(join(root, "out", "new", "b.txt"));
    expect(realOf(join(root, "in", "broken", "b.txt"))).toBeNull();
    expect(realOf(join(root, "IN", "new.txt"))).toBe(join(root, "in", "new.txt"));
  });

  it("🔴 inside is inside, not alike", () => {
    expect(isInside("C:\\proj", "c:\\PROJ\\a")).toBe(true);
    expect(isInside("C:\\proj", "C:\\proj")).toBe(true);
    expect(isInside("C:\\proj", "C:\\proj2\\a")).toBe(false);
    expect(isInside("C:\\proj", "D:\\proj\\a")).toBe(false);
    expect(isInside("C:\\proj", "\\\\server\\proj")).toBe(false);
    expect(isInside("C:\\proj", "C:\\proj\\..name\\a")).toBe(true);
  });
});
