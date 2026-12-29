import { useCallback, useRef } from "react";
import type { LatestTurn } from "@/lib/workspace-v2/app-birth";

export type TurnNews = "began" | "done" | "failed";

/** Hears once when a turn begins and once when it ends. */
export function useTurnNews(told: (how: TurnNews) => void): (turn: LatestTurn | null) => void {
  const working = useRef(false);
  const tell = useRef(told);
  tell.current = told;
  return useCallback((turn) => {
    const was = working.current;
    working.current = turn?.status === "streaming";
    // With no turn, that chat was closed: nobody follows it any more.
    if (!turn || was === working.current) return;
    tell.current(working.current ? "began" : turn.status === "error" || turn.cut ? "failed" : "done");
  }, []);
}
