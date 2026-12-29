// The bot's rules, without a database: who it listens to, what of an update counts, and how an answer is cut.
import { describe, expect, it } from "vitest";

import { gate, pairedBy, type PendingPair } from "./gate";
import { readUpdate } from "./inbound";
import { plainText, splitMessage } from "./text";

const NOW = 1_000_000;
const ana = { id: "7", name: "@ana" };

describe("gate", () => {
  it("gives a stranger a code, says it twice, and then is silent", () => {
    const first = gate({ allowedId: null, pending: [] }, ana, NOW, () => "abc123");
    expect(first).toMatchObject({ action: "pair", code: "abc123" });
    const again = gate({ allowedId: null, pending: (first as { pending: PendingPair[] }).pending }, ana, NOW);
    expect(again).toMatchObject({ action: "pair", code: "abc123" });
    expect(gate({ allowedId: null, pending: (again as { pending: PendingPair[] }).pending }, ana, NOW)).toEqual({ action: "drop" });
  });

  it("keeps three codes at most, and forgets the expired ones", () => {
    const pending = ["1", "2", "3"].map((id) => ({ code: `c${id}`, senderId: id, senderName: id, expiresAt: NOW + 10, replies: 1 }));
    expect(gate({ allowedId: null, pending }, ana, NOW)).toEqual({ action: "drop" });
    expect(gate({ allowedId: null, pending }, ana, NOW + 11)).toMatchObject({ action: "pair" });
  });

  it("paired, answers only that person", () => {
    expect(gate({ allowedId: "7", pending: [] }, ana, NOW)).toEqual({ action: "deliver" });
    expect(gate({ allowedId: "8", pending: [] }, ana, NOW)).toEqual({ action: "drop" });
  });

  it("a code counts whole, whatever its case, until it expires", () => {
    const pending = [{ code: "abc123", senderId: "7", senderName: "@ana", expiresAt: NOW + 10, replies: 1 }];
    expect(pairedBy(pending, " ABC123 ", NOW)?.senderId).toBe("7");
    expect(pairedBy(pending, "abc", NOW)).toBeNull();
    expect(pairedBy(pending, "", NOW)).toBeNull();
    expect(pairedBy(pending, "abc123", NOW + 10)).toBeNull();
  });
});

const update = (message: Record<string, unknown>, from: Record<string, unknown> = {}, chat = "private") => ({
  update_id: 5,
  message: { from: { id: 7, username: "ana", first_name: "Ana", ...from }, chat: { id: 7, type: chat }, ...message },
});

describe("readUpdate", () => {
  it("reads words, and a picture at its largest with its caption", () => {
    expect(readUpdate(update({ text: " hola " }))).toMatchObject({ updateId: 5, sender: ana, chatId: "7", text: "hola", file: null, album: false });
    expect(readUpdate(update({ caption: "mira", media_group_id: "g", photo: [{ file_id: "s" }, { file_id: "l", file_size: 9 }] }))).toMatchObject({ text: "mira", album: true, file: { kind: "photo", fileId: "l", size: 9 } });
  });

  it("cleans a file's name: it is the sender's text", () => {
    expect(readUpdate(update({ document: { file_id: "d", file_name: 'a]"\n<b>.pdf', mime_type: "application/pdf" } }))?.file?.name).toBe("a____b_.pdf");
  });

  it("nothing from a group, a bot, an edit or an empty message", () => {
    expect(readUpdate(update({ text: "hola" }, {}, "group"))).toBeNull();
    expect(readUpdate(update({ text: "hola" }, { is_bot: true }))).toBeNull();
    expect(readUpdate({ update_id: 1, edited_message: { text: "x" } })).toBeNull();
    expect(readUpdate(update({}))).toBeNull();
    expect(readUpdate("x")).toBeNull();
  });
});

describe("the answer's text", () => {
  it("is cut by paragraphs, and loses nothing", () => {
    const text = `${"a".repeat(3000)}\n\n${"b".repeat(3000)}`;
    expect(splitMessage(text)).toEqual(["a".repeat(3000), "b".repeat(3000)]);
    const long = splitMessage("😀".repeat(3000));
    expect(long.every((p) => p.length <= 4096)).toBe(true);
    expect(long.join("")).toBe("😀".repeat(3000));
    expect(splitMessage("  ")).toEqual([]);
  });

  it("goes without Markdown's marks", () => {
    expect(plainText("## Hoy\n**Tres** citas: [ver](https://a.b/c) y `x`")).toBe("Hoy\nTres citas: ver: https://a.b/c y x");
    expect(plainText("```js\nconst a = **1**;\n```")).toBe("const a = **1**;");
    expect(plainText("2 * 3 * 4")).toBe("2 * 3 * 4");
  });
});
