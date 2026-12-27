import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { extractZipArchive } from "@/lib/projects/import-project";

// Written by the app itself (desktop/src-tauri/src/packing.rs), whose test pins these same bytes.
it("🔴 what Len Desktop packs is read whole", async () => {
  const read = await extractZipArchive(new Uint8Array(readFileSync("lib/folder-upload/sample.zip")), { folder: true });
  if (!read.ok) throw new Error(read.error);
  expect(read.archive.entries.map((e) => [e.path, e.text ?? new TextDecoder().decode(e.bytes)])).toEqual([
    ["/img/ñ 1.png", "png"],
    ["/index.html", "<img src='img/ñ 1.png'>"],
  ]);
});
