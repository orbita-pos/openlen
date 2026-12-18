// Two players in one Chromium, for an online game: host A and guest B, each in its own context
// (its own storage, so two different players), with their errors and their network state side by side.
// How to use it: references/two-players.md. Require it from a short scenario script:
//
//   const { twoPlayers } = require("<base directory>/scripts/two_players.cjs");
//
// Time is REAL here, never page.clock: the realtime connection (Supabase Realtime, a WebSocket) joins,
// beats and reconnects on timers, and a paused clock freezes them — the room never fills and you end up
// rewriting the script. Every wait is for a CONDITION, with a short timeout, never a fixed sleep.
"use strict";

const { chromium } = require("@playwright/test");
const { mkdirSync } = require("node:fs");

const OUT = "/tmp/two";

/**
 * Opens A and B (not yet on any page). Options:
 *   url       the game (default: $BASE_URL)
 *   viewport  small by default: the box paints WebGL with its CPU, and two big canvases are minutes
 *   light     calls window.__GAME_DEBUG__.noRender(true) after each load when the game has it (default true)
 *   timeoutMs the most the WHOLE script may run (default 120 s): past it, it prints what it has and exits
 */
async function twoPlayers(options = {}) {
  const url = options.url ?? process.env.BASE_URL;
  if (!url) throw new Error("two_players: no url and no $BASE_URL");
  const viewport = options.viewport ?? { width: 480, height: 360 };
  const light = options.light ?? true;
  const timeoutMs = options.timeoutMs ?? 120_000;
  mkdirSync(OUT, { recursive: true });

  const t0 = Date.now();
  const since = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
  const browser = await chromium.launch();
  // Exits at once: the browser goes with the process, and the scenario's pending step never gets to throw.
  const guard = setTimeout(() => {
    console.log(`[${since()}] two_players: the script passed ${timeoutMs / 1000}s — stopping it here`);
    process.exit(2);
  }, timeoutMs);
  guard.unref();

  const errors = [];
  async function player(name) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.on("pageerror", (e) => {
      errors.push(`${name} ${e.message}`);
      console.log(`[${since()}] ${name} PAGE ERROR ${e.message.slice(0, 300)}`);
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.log(`[${since()}] ${name} console.error ${m.text().slice(0, 300)}`);
    });
    return { name, context, page };
  }
  const A = await player("A");
  const B = await player("B");

  /** Loads (or reloads) the game for a player and waits until window.__GAME_DEBUG__ exists. */
  async function open(p, path = "") {
    const started = Date.now();
    if (path === null) await p.page.reload({ waitUntil: "domcontentloaded" });
    else await p.page.goto(url.replace(/\/$/, "") + path, { waitUntil: "domcontentloaded" });
    await p.page.waitForFunction(() => !!window.__GAME_DEBUG__, null, { timeout: 60_000 });
    if (light) await p.page.evaluate(() => window.__GAME_DEBUG__.noRender?.(true)).catch(() => {});
    console.log(`[${since()}] ${p.name} loaded ${path === null ? "(reload)" : path || "/"} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }

  /** Waits until fn(arg) is true IN the player's page (polls every 100 ms). Returns false on timeout instead of throwing. */
  async function until(p, fn, arg, timeout = 15_000, what = String(fn).slice(0, 160)) {
    try {
      await p.page.waitForFunction(fn, arg, { timeout, polling: 100 });
      return true;
    } catch {
      console.log(`[${since()}] ${p.name} waited ${timeout / 1000}s and it didn't happen: ${what}`);
      return false;
    }
  }

  /** Waits until the player's page shows this text. */
  function untilText(p, text, timeout) {
    return until(p, (t) => (document.body?.innerText ?? "").includes(t), text, timeout, `the text "${text}" on screen`);
  }

  /** The game's own network state: window.__GAME_DEBUG__.net() (see references/two-players.md). */
  function net(p) {
    return p.page.evaluate(() => (window.__GAME_DEBUG__?.net ? window.__GAME_DEBUG__.net() : null)).catch((e) => `unreadable: ${e.message}`);
  }

  /** One line per player with its network state, labelled with the step. */
  async function show(label) {
    const [a, b] = await Promise.all([net(A), net(B)]);
    console.log(`[${since()}] ${label}\n  A: ${JSON.stringify(a)}\n  B: ${JSON.stringify(b)}`);
  }

  /** Clicks a button by its accessible name (string or RegExp). */
  async function click(p, name) {
    await p.page.getByRole("button", { name }).first().click({ timeout: 10_000 });
    console.log(`[${since()}] ${p.name} clicked ${name}`);
  }

  /** Cuts a player's network for ms milliseconds, then gives it back. */
  async function offline(p, ms) {
    await p.context.setOffline(true);
    console.log(`[${since()}] ${p.name} offline`);
    await new Promise((r) => setTimeout(r, ms));
    await p.context.setOffline(false);
    console.log(`[${since()}] ${p.name} online again`);
  }

  /** A screenshot of each player: /tmp/two/<step>-A.png and -B.png (join them with contact_sheet.py). */
  async function shots(step) {
    if (light) await Promise.all([A, B].map((p) => p.page.evaluate(() => window.__GAME_DEBUG__?.noRender?.(false)).catch(() => {})));
    // Two frames, so the canvas has painted again before the picture.
    await Promise.all([A, B].map((p) => p.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {})));
    await Promise.all([A, B].map((p) => p.page.screenshot({ path: `${OUT}/${step}-${p.name}.png` })));
    if (light) await Promise.all([A, B].map((p) => p.page.evaluate(() => window.__GAME_DEBUG__?.noRender?.(true)).catch(() => {})));
    console.log(`[${since()}] screenshots ${OUT}/${step}-A.png ${OUT}/${step}-B.png`);
  }

  async function close() {
    clearTimeout(guard);
    await browser.close().catch(() => {});
    console.log(`[${since()}] done — ${errors.length ? `${errors.length} page error(s)` : "no page errors"}`);
  }

  return { A, B, open, until, untilText, net, show, click, offline, shots, close, errors, since };
}

module.exports = { twoPlayers };
