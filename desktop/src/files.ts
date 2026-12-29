import { Channel, invoke } from "@tauri-apps/api/core";
import type { HostDrop } from "@/components/workspace-v2/chat/chat-host";
import type { LocalFile, LocalFiles } from "@/components/workspace-v2/chat/runtime/types";
import { LOCAL_FILE, MAX_VIDEO_BYTES } from "@/lib/projects/chat-files";

/** `files.rs`'s Shown. */
export interface Shown { readonly id: string; readonly name: string; readonly size: number; readonly image: string | null }
type Drag = { kind: "over" | "out" } | { kind: "dropped"; files: readonly Shown[] };

// Rust's name for the file goes at the end of its address: a picture is its own address.
export const shownAs = ({ id, name, size, image }: Shown): LocalFile => ({ url: `${image ?? LOCAL_FILE}#${id}`, name, size, image: image !== null });
export const idOf = (url: string) => url.slice(url.lastIndexOf("#") + 1);

const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

export function createFiles(): LocalFiles {
  const listeners = new Set<Parameters<LocalFiles["onDrag"]>[0]>();
  const updates = new Channel<Drag>();
  updates.onmessage = (drag) => {
    const now = drag.kind === "dropped" ? drag.files.map(shownAs) : drag.kind;
    for (const listener of listeners) listener(now);
  };
  // Without it nothing can be dropped; it can still be chosen.
  void invoke("watch_drags", { updates }).catch(() => {});
  return {
    pick: async () => (await invoke<Shown[]>("pick_files")).map(shownAs),
    paste: async (id, file) => shownAs(await invoke<Shown>("paste_file", { id, name: file.name, data: await base64(file) })),
    onDrag(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Only a picture is known by what it is; the rest, by its name. */
const PICTURES: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/** For the chat with Len, which uploads what is dropped: the files themselves. */
export function dropsOf(files: Pick<LocalFiles, "onDrag">) {
  return (hears: (now: HostDrop) => void): (() => void) => {
    let gone = false;
    const stop = files.onDrag((drag) => {
      if (typeof drag === "string") return hears(drag);
      hears("out");
      const small = drag.filter((f) => f.size <= MAX_VIDEO_BYTES);
      void Promise.all(
        small.map((f) =>
          invoke<ArrayBuffer>("read_file", { id: idOf(f.url) }).then(
            (bytes) => new File([bytes], f.name, { type: PICTURES[f.name.slice(f.name.lastIndexOf(".") + 1).toLowerCase()] ?? "" }),
            () => f.name,
          ),
        ),
      ).then((read) => {
        if (gone) return;
        hears({
          files: read.filter((r) => typeof r !== "string"),
          failed: read.filter((r) => typeof r === "string"),
          tooBig: drag.filter((f) => !small.includes(f)).map((f) => f.name),
        });
      });
    });
    return () => { gone = true; stop(); };
  };
}
