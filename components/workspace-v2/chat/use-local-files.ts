"use client";

// FILES OF A LOCAL HOST (Len Desktop): they stay on the person's computer. What the box holds is the name the host gave
// each one; picked, pasted or dropped, they arrive the same way.
import { useCallback, useEffect, useRef, useState } from "react";

import { MAX_FILES_PER_MESSAGE, type AttachedFile } from "@/lib/projects/chat-files";
import { MAX_PHOTOS_PER_MESSAGE } from "@/lib/projects/chat-photos";
import type { LocalFile, LocalFiles } from "./runtime/types";
import type { AttachedImage } from "./use-agent-chat";

export function useLocalFiles({ host, chat, images, files, setImages, setFiles, onLeftOut, onFailed }: {
  readonly host: LocalFiles | undefined;
  readonly chat: string | null;
  readonly images: readonly AttachedImage[];
  readonly files: readonly AttachedFile[];
  readonly setImages: (images: readonly AttachedImage[]) => void;
  readonly setFiles: (files: readonly AttachedFile[]) => void;
  readonly onLeftOut: (count: number) => void;
  readonly onFailed: (name: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const now = useRef({ images, files, setImages, setFiles, onLeftOut, onFailed });
  now.current = { images, files, setImages, setFiles, onLeftOut, onFailed };

  const add = useCallback((more: readonly LocalFile[]) => {
    if (more.length === 0) return;
    const { images, files, setImages, setFiles, onLeftOut } = now.current;
    const allImages = [...images, ...more.filter((f) => f.image).map((f) => ({ url: f.url, alt: f.name }))];
    const allFiles = [...files, ...more.filter((f) => !f.image).map(({ url, name, size }) => ({ url, name, size }))];
    setImages(allImages.slice(0, MAX_PHOTOS_PER_MESSAGE));
    setFiles(allFiles.slice(0, MAX_FILES_PER_MESSAGE));
    const out = Math.max(0, allImages.length - MAX_PHOTOS_PER_MESSAGE) + Math.max(0, allFiles.length - MAX_FILES_PER_MESSAGE);
    if (out > 0) onLeftOut(out);
  }, []);

  const pick = useCallback(() => void host?.pick().then(add, () => {}), [host, add]);
  const paste = useCallback(async (pasted: readonly File[]) => {
    if (!host || chat === null) return;
    const got: LocalFile[] = [];
    for (const file of pasted) {
      try {
        got.push(await host.paste(chat, file));
      } catch {
        now.current.onFailed(file.name);
      }
    }
    add(got);
  }, [host, chat, add]);

  useEffect(() => {
    if (!host) return;
    const stop = host.onDrag((drag) => {
      setDragging(drag === "over");
      if (typeof drag !== "string") add(drag);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "u" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      pick();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      stop();
      window.removeEventListener("keydown", onKey);
    };
  }, [host, add, pick]);

  return { dragging, pick, paste };
}
