import { expect, it } from "vitest";
import { createBoard } from "./board";
import type { LocalAgent } from "./claude";

const chat = (id: string, at: number) => ({ id, title: id, lastActiveAt: new Date(at).toISOString(), working: false });
const agent = (kept: LocalAgent["kept"]) => ({ kept }) as LocalAgent;
const ids = (board: ReturnType<typeof createBoard>) => board.rows().map((r) => `${r.engine}:${r.id}`);

it("joins them by when they were last used, and those of the same moment always the same way", async () => {
  const board = createBoard({ claude: agent(async () => [chat("a", 3), chat("z", 1)]), gemini: agent(async () => [chat("b", 2), chat("c", 1)]) });
  await board.look("gemini");
  await board.look("claude");
  expect(ids(board)).toEqual(["claude:a", "gemini:b", "gemini:c", "claude:z"]);
  expect(board.rows()).toBe(board.rows());
});

it("one that can't be listed doesn't hide the others", async () => {
  const board = createBoard({ claude: agent(async () => { throw "unreadable"; }), chatgpt: agent(async () => [chat("b", 2)]) });
  await Promise.all([board.look("claude"), board.look("chatgpt"), board.look("opencode")]);
  expect(ids(board)).toEqual(["chatgpt:b"]);
});

it("what an open view says is over what was kept, also when that arrives later", async () => {
  let answer = (_: ReturnType<typeof chat>[]) => {};
  const board = createBoard({ claude: agent(() => new Promise((yes) => { answer = yes; })) });
  const looking = board.look("claude");
  board.heard("claude", [chat("new", 5)]);
  answer([chat("old", 1)]);
  await looking;
  expect(ids(board)).toEqual(["claude:new"]);
  board.drop("claude", "new");
  expect(ids(board)).toEqual([]);
});
