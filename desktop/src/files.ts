import { Channel, invoke } from "@tauri-apps/api/core";
import type { LocalFile, LocalFiles } from "@/components/workspace-v2/chat/runtime/types";
import { LOCAL_FILE } from "@/lib/projects/chat-files";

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
