# Two players: testing an online game

For a game where two people play together over the network (a room with a code, a lobby, a race against a friend). In the box, with Playwright. `scripts/two_players.cjs` already opens both players, waits, reads their state and stops on time: write only the scenario, and run it again changing only the scenario.

## Before the script: let the game tell you its network state

A lobby's text says little ("Waiting…"). Add a `net()` to `window.__GAME_DEBUG__` that returns, as plain data, what each player believes:

```ts
net: () => ({
  me: room.selfId, host: room.isHost, phase: room.phase,          // lobby | countdown | race | results
  players: room.players.map((p) => ({ id: p.id, name: p.name, host: p.host, ready: p.ready })),
  connected: channel.state,                                         // joined | joining | closed …
}),
```

and, if it isn't there, `noRender(on)`: while on, the game updates but doesn't draw. The box draws WebGL with its CPU; with two games at once that is most of the time a run takes. The script turns drawing back on only for its screenshots.

## The scenario

```js
// /tmp/two/lobby.cjs — run it with: node /tmp/two/lobby.cjs
const { twoPlayers } = require("<base directory>/scripts/two_players.cjs");

(async () => {
  const t = await twoPlayers();            // A = host, B = guest; $BASE_URL is the draft
  const { A, B } = t;

  await t.open(A);
  await t.click(A, /Jugar con un amigo/i);
  await t.click(A, /Crear sala/i);
  await t.until(A, () => /#\/sala\/[A-Z]{4}/.test(location.hash));
  const code = await A.page.evaluate(() => location.hash.match(/sala\/([A-Z]{4})/)[1]);

  await t.open(B, `/#/sala/${code}`);
  await t.until(A, () => window.__GAME_DEBUG__.net().players.length === 2);
  await t.show("B joined");

  await t.click(B, /^Listo$/);
  await t.until(A, () => window.__GAME_DEBUG__.net().players.some((p) => !p.host && p.ready));
  await t.show("B ready");

  await t.open(A, null);                   // the host reloads
  await t.until(B, () => window.__GAME_DEBUG__.net().players.length === 2, undefined, 20_000);
  await t.show("after the host reloaded");

  await t.shots("end");
  await t.close();
})();
```

What it gives you:

- `open(player, path)` loads the game at that path and waits for `__GAME_DEBUG__`; `open(player, null)` reloads.
- `until(player, fn, arg, ms)` waits for a condition in that page (15 s by default) and says so, without stopping, if it doesn't happen; `untilText(player, "text")` the same for a text on screen.
- `show("step")` prints both players' `net()` under that label: where they disagree is the bug.
- `click(player, name)`, `offline(player, ms)` (cut its network and give it back), `shots("step")` (`/tmp/two/<step>-A.png` and `-B.png`), `close()`.
- `A.page` and `B.page` are Playwright pages, for anything else (`keyboard.down`, `evaluate`).
- Every page error and `console.error` of each player is printed with its time and letter, and the whole script stops at 120 s (`twoPlayers({ timeoutMs })`), so a stuck run never eats minutes.

## Rules

- **Real time, never `page.clock`**: the connection joins, beats and reconnects on timers, and a paused clock freezes it. Wait for conditions with `until`, never with fixed sleeps.
- **What the user already saw happen is your first scenario**, step by step as they told it. Reproduce it once, read the two `net()` lines, fix, and run the SAME scenario again: it has to end with both players agreeing.
- A rule of the game itself (a race, items, a lap) is tested with one player as always (the verify skill's "When it moves"): two players are for what crosses the network — joining, ready, who is host, leaving and coming back, the start, what one player sees of the other.
- To see both screens: `python3 <base directory>/../verify/scripts/contact_sheet.py --out /tmp/two-sheet.png /tmp/two`, then `Read` `/tmp/two-sheet.png`.
- Each run takes some seconds of loading per player. If two or three runs don't make it clear, stop and tell the user what each player saw.
