"use client";

// WHAT IS DROPPED ON A WINDOW THAT ISN'T A BROWSER'S (Len Desktop): the page gets no drop event of its own there, so its
// host brings the files and they go up like any other of the box's.
import { useEffect, useRef, useState } from "react";

import type { HostDrop } from "./chat-host";
import type { ChatAttachmentMessages } from "./use-chat-attachments";

interface Options {
  readonly onDrops: ((hears: (now: HostDrop) => void) => () => void) | undefined;
  readonly onFiles: (files: readonly File[]) => void;
  readonly notify: (message: string) => void;
  readonly messages: ChatAttachmentMessages;
}

/** Whether something is being dragged over it. */
export function useHostDrops(o: Options): boolean {
  const [dragging, setDragging] = useState(false);
  const now = useRef(o);
  now.current = o;
  const { onDrops } = o;
  useEffect(() => {
    if (!onDrops) return;
    const stop = onDrops((drop) => {
      setDragging(drop === "over");
      if (typeof drop === "string") return;
      const { onFiles, notify, messages } = now.current;
      if (drop.tooBig.length > 0) notify(messages.tooBig(drop.tooBig.join(", ")));
      for (const name of drop.failed) notify(messages.failed(name));
      onFiles(drop.files);
    });
    return () => {
      stop();
      setDragging(false);
    };
  }, [onDrops]);
  return dragging;
}
