"use client";

// LEN'S ANSWER TO A SUBAGENT THAT ENDED. A child that ends with no turn alive starts one on the SERVER
// (`launchSubagentNoticeTurn`), and nothing told the open chat: the answer waited for the window to get focus (found
// with a real turn, 2026-12-08). Seen ending here, the chat asks again for its history — a few times, since the turn may
// still be queued —, which brings the new turn and follows it.
import { useEffect, useRef } from "react";

import { subagentsLive } from "./subagents-live";

/** When to ask, after a child ends. */
export const WAKE_ASKS_MS = [1500, 5000, 12_000, 25_000] as const;

export function useSubagentWake(projectId: string, refresh: () => void): void {
  const ask = useRef(refresh);
  ask.current = refresh;
  useEffect(() => {
    const running = new Set<string>();
    let timers: ReturnType<typeof setTimeout>[] = [];
    const look = () => {
      let ended = false;
      for (const r of subagentsLive.snapshot().values()) {
        if (r.projectId !== projectId) continue;
        if (r.status === "running") running.add(r.id);
        else if (running.delete(r.id)) ended = true;
      }
      if (!ended) return;
      timers.forEach(clearTimeout);
      timers = WAKE_ASKS_MS.map((ms) => setTimeout(() => ask.current(), ms));
    };
    look();
    const off = subagentsLive.subscribe(look);
    return () => {
      off();
      timers.forEach(clearTimeout);
    };
  }, [projectId]);
}
