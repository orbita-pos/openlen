// WHAT AN APP'S SCREENS SAY (29/12): an app's published document is a shell with no text, so the person's own assistant
// knew only its title. After a publish, OpenLen opens the app as a stranger does — the eyes' Chromium, signed in as
// nobody — and reads its first screen and the ones it links to (`#/reservas`). It presses nothing: what is behind a
// login, a button or a form is not read.
//
// 🔴 The PUBLIC address, never 127.0.0.1, as Len Watch does (lib/len-watch/check.ts): a loopback origin is routed to the
// draft database, and a visitor never hears the draft.
import "server-only";

import type { Browser, Page } from "puppeteer";

import { lanzarChromium } from "@/lib/ai/visual-quality-renderer";
import { withCacheBuster } from "@/lib/len-watch/check";
import { allowEgressOrigin } from "@/lib/security/egress-proxy";
import { installSubresourceSsrfGuard } from "@/lib/security/render-ssrf-guard";

import type { AppScreen } from "../knowledge";

export const MAX_SCREENS = 8;
const DEADLINE_MS = 60_000;
const LOAD_MS = 20_000;
const IDLE_MS = 5_000;
const SETTLE_MS = 500;

interface Seen {
  readonly text: string;
  readonly title: string;
  readonly at: string;
  readonly links: string[];
}

// A string, never a function: esbuild's `__name` doesn't exist in the page. The bubble is in a shadow root, so it isn't
// in innerText.
const READ_SCREEN = `(function () {
  var root = document.getElementById("root") || document.body;
  var links = [];
  document.querySelectorAll("a[href]").forEach(function (a) {
    var r = a.getBoundingClientRect();
    if (a.origin === location.origin && a.pathname === location.pathname && a.hash.indexOf("#/") === 0 && r.width > 0 && r.height > 0) links.push(a.hash);
  });
  return { text: root.innerText || "", title: document.title || "", at: location.hash, links: links };
})()`;

async function readScreen(page: Page, settleMs: number): Promise<Seen> {
  await page.waitForNetworkIdle({ idleTime: 500, timeout: IDLE_MS }).catch(() => undefined);
  await new Promise((r) => setTimeout(r, settleMs));
  return (await page.evaluate(READ_SCREEN)) as Seen;
}

const keyOf = (hash: string) => hash.replace(/[?].*$/, "").replace(/\/+$/, "") || "#";

/** The app's screens, its first one first; [] when it couldn't be opened or says nothing. */
export async function readAppScreens(
  url: string,
  internals: { launch?: () => Promise<Browser>; allowOrigins?: readonly string[]; settleMs?: number; now?: () => number } = {},
): Promise<AppScreen[]> {
  const settleMs = internals.settleMs ?? SETTLE_MS;
  const allowOrigins = [...(internals.allowOrigins ?? [])];
  const releases = allowOrigins.map((o) => allowEgressOrigin(o));
  const screens: AppScreen[] = [];
  const browser = await (internals.launch ?? lanzarChromium)().catch((err: unknown) => {
    for (const release of releases) release();
    throw err;
  });
  // Past the deadline the browser closes under whatever hangs, and what was read so far stays.
  const watchdog = setTimeout(() => void browser.close().catch(() => undefined), DEADLINE_MS);
  try {
    const page = await browser.newPage();
    await installSubresourceSsrfGuard(page, { allowOrigins });
    page.on("dialog", (d) => void d.dismiss().catch(() => undefined));
    const res = await page.goto(withCacheBuster(url, (internals.now ?? Date.now)()), { waitUntil: "load", timeout: LOAD_MS });
    if (!res || res.status() >= 400) return [];
    const seen = new Set<string>(["#"]);
    const queue: string[] = [];
    const take = (s: Seen) => {
      seen.add(keyOf(s.at));
      const text = s.text.trim();
      // A screen that sends a stranger to another one (the login) says that one's text again.
      if (text && !screens.some((x) => x.text === text)) screens.push({ path: `/${keyOf(s.at) === "#" ? "" : s.at}`, title: s.title.trim(), text });
      for (const link of s.links) {
        if (seen.has(keyOf(link))) continue;
        seen.add(keyOf(link));
        queue.push(link);
      }
    };
    take(await readScreen(page, settleMs));
    for (let visits = 1; visits < MAX_SCREENS && queue.length > 0; visits++) {
      await page.evaluate(`location.hash = ${JSON.stringify(queue.shift())}`);
      take(await readScreen(page, settleMs));
    }
    return screens;
  } catch (err) {
    console.warn("[assistants] the published app's screens couldn't be read whole", err);
    return screens;
  } finally {
    clearTimeout(watchdog);
    for (const release of releases) release();
    await browser.close().catch(() => undefined);
  }
}

/** One browser at a time: publishing several apps together never opens several. */
let last: Promise<unknown> = Promise.resolve();

/** After a publish, never awaited by it and never failing it: what her app's screens say becomes what she knows. A
 *  read that found nothing leaves what she had. */
export function learnAppScreens(o: {
  readonly url: string;
  readonly save: (screens: readonly AppScreen[]) => Promise<void>;
  readonly read?: (url: string) => Promise<AppScreen[]>;
}): Promise<void> {
  const run = last.then(async () => {
    const screens = await (o.read ?? readAppScreens)(o.url);
    if (screens.length > 0) await o.save(screens);
    else console.warn(`[assistants] nothing to read on the published app's screens: ${o.url}`);
  });
  const quiet = run.catch((err: unknown) => console.warn("[assistants] the published app's screens weren't saved", err));
  last = quiet;
  return quiet;
}
