import { describe, expect, it } from "vitest";
import { isPublishableFolderPath } from "@/lib/agent/ficheros/folder";
import { folderFingerprint } from "@/lib/projects/files-hash";
import { hashOf, planUpload, readManifest, sha256, UPLOAD_PATH, type UploadManifest } from "./manifest";

const h = sha256;
const manifest = (files: Record<string, string>): UploadManifest => ({
  v: 1, request: "r", at: "", files: Object.fromEntries(Object.entries(files).map(([p, t]) => [p, { raw: h(t), stored: h(t) }])),
});
const hashes = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([p, t]) => [p, h(t)]));
const plan = (was: Record<string, string> | null, now: Record<string, string>, next: Record<string, string>) =>
  planUpload(was && manifest(was), hashes(now), hashes(next));
const nothing = { added: [], changed: [], gone: [], clash: [], kept: [] };

describe("what an upload does", () => {
  const was = { "/index.html": "a", "/app.js": "a" };
  it("🔴 a file made in OpenLen is never touched, nor named", () => {
    expect(plan(was, { ...was, "/blog.html": "mine" }, was)).toEqual(nothing);
  });
  it("new, changed and removed in the folder", () => {
    expect(plan(was, was, { "/index.html": "b", "/new.css": "n" })).toEqual({ ...nothing, added: ["/new.css"], changed: ["/index.html"], gone: ["/app.js"] });
  });
  it("🔴 changed on both sides is asked about, removed ones too", () => {
    expect(plan(was, { "/index.html": "theirs", "/app.js": "theirs" }, { "/index.html": "mine" }).clash).toEqual(["/app.js", "/index.html"]);
    expect(plan(was, { "/index.html": "a" }, { "/index.html": "a", "/app.js": "b" }).clash).toEqual(["/app.js"]);
  });
  it("changed only in OpenLen stays, and the same change on both sides is nothing", () => {
    expect(plan(was, { ...was, "/app.js": "theirs" }, was)).toEqual({ ...nothing, kept: ["/app.js"] });
    expect(plan(was, { ...was, "/app.js": "b" }, { ...was, "/app.js": "b" })).toEqual(nothing);
  });
  it("🔴 one that was there and no upload put is asked about, unless it is the same", () => {
    expect(plan(null, { "/index.html": "theirs", "/a.css": "a" }, { "/index.html": "mine", "/a.css": "a" })).toEqual({ ...nothing, clash: ["/index.html"] });
  });
});

describe("what is kept of it", () => {
  it("isn't believed when it's broken", () => {
    const good = JSON.stringify(manifest({ "/a": "a" }));
    expect(readManifest({ [UPLOAD_PATH]: good })?.request).toBe("r");
    for (const bad of ["", "{", "null", '{"v":2}', '{"v":1,"request":"r","files":{"/a":{"raw":"x","stored":"y"}}}']) expect(readManifest({ [UPLOAD_PATH]: bad })).toBeNull();
    expect(readManifest({})).toBeNull();
  });
  it("🔴 neither published nor a change to publish", () => {
    expect(isPublishableFolderPath(UPLOAD_PATH)).toBe(false);
    expect(folderFingerprint({ "/a.css": "a", [UPLOAD_PATH]: "x" })).toBe(folderFingerprint({ "/a.css": "a" }));
  });
  it("a binary goes by its own bytes", () => {
    expect(hashOf(`\uffffopenlen-blob:${"a".repeat(64)}:3:${"b".repeat(40)}`)).toBe("a".repeat(64));
  });
});
