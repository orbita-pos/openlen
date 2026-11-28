// The other half of `lib/themes/prepaint.ts`: the layer takes over from the scene painted before the first frame.
// Called once the layer's own <img> has loaded (so no frame shows neither), when the layer settles on no scene, and by
// the home when nobody is signed in (`home-shell.tsx`). Idempotent.
import { personPrefersDark } from "@/lib/use-dark-mode";
import { PREPAINT_ATTR, PREPAINT_GLASS_ATTR, PREPAINT_PROPS, PREPAINT_WINDOW_ATTR } from "@/lib/themes/prepaint";

import { FORCED_WINDOW_ATTR } from "./use-forced-theme-window";

export function releaseThemePrepaint(): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (!html.hasAttribute(PREPAINT_ATTR)) return;
  html.removeAttribute(PREPAINT_ATTR);
  html.removeAttribute(PREPAINT_GLASS_ATTR);
  // The glass properties are the prepaint's own on <html>; the layer sets its own on the workspace's root.
  for (const name of PREPAINT_PROPS) html.style.removeProperty(name);
  if (html.hasAttribute(PREPAINT_WINDOW_ATTR)) {
    html.removeAttribute(PREPAINT_WINDOW_ATTR);
    // The layer forcing the same window owns the class now; otherwise it goes back to the person's own mode.
    if (!html.hasAttribute(FORCED_WINDOW_ATTR)) html.classList.toggle("dark", personPrefersDark());
  }
}
