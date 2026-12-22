import { useEffect, useRef, useState } from "react";
import { detectRenderer, measureFps, prefersReducedMotion, shouldStayStill } from "@/components/workspace-v2/theme/motion-guard";
import { stillOf, type Theme } from "./themes";

/** Scenes this computer couldn't move smoothly, while the app is open. */
const quieted = new Set<string>();

/** The theme's drawing behind the chat. It stops moving where the web's would (`motion-guard.ts`). */
export function Scene({ theme: { id, scene } }: { readonly theme: Theme }) {
  const [src, setSrc] = useState(scene);
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    let gone = false;
    const quiet = () => {
      quieted.add(id);
      void stillOf(id).then((still) => !gone && setSrc(still), () => {});
    };
    if (quieted.has(id) || shouldStayStill({ reducedMotion: prefersReducedMotion(), fps: null, renderer: detectRenderer(), heavy: false })) quiet();
    else {
      void (async () => {
        await img.current?.decode?.();
        const fps = await measureFps();
        if (!gone && shouldStayStill({ reducedMotion: false, fps, renderer: null, heavy: false })) quiet();
      })().catch(() => {});
    }
    return () => {
      gone = true;
    };
  }, [id]);
  return (
    <div className="scene" aria-hidden>
      <img ref={img} src={src} alt="" draggable={false} />
    </div>
  );
}
