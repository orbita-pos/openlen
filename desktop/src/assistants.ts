import { useCallback, useEffect, useRef, useState } from "react";
import type { AssistantListItem } from "@/lib/assistants/view";

const NONE: readonly AssistantListItem[] = [];

export interface Assistants {
  /** Null until it is known. Empty where nobody is signed in, or that server has none. */
  readonly list: readonly AssistantListItem[] | null;
  /** The last request couldn't be answered. */
  readonly failed: boolean;
  look(): Promise<void>;
}

/** The person's own assistants. They live on OpenLen: `on` is having signed in. */
export function useAssistants(on: boolean): Assistants {
  const [list, setList] = useState<Assistants["list"]>(null);
  const [failed, setFailed] = useState(false);
  // An answer that arrives after a newer one, or after signing out, is dropped.
  const asked = useRef(0);
  const look = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const answer = await fetch("/api/assistants", { cache: "no-store" });
      // 404: that server has them off.
      if (!answer.ok && answer.status !== 404) throw new Error(`HTTP ${answer.status}`);
      const { assistants = NONE } = answer.ok ? ((await answer.json()) as { assistants?: readonly AssistantListItem[] }) : {};
      if (mine !== asked.current) return;
      setList(assistants);
      setFailed(false);
    } catch {
      if (mine === asked.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (!on) return;
    const again = () => void look();
    again();
    // One may have been made, renamed or deleted on the web meanwhile.
    window.addEventListener("focus", again);
    return () => {
      asked.current += 1;
      window.removeEventListener("focus", again);
      setList(null);
      setFailed(false);
    };
  }, [on, look]);
  return { list, failed, look };
}
