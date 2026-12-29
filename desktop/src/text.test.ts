import { describe, expect, it } from "vitest";
import { ES, sayReply } from "./replies";
import { aboutChatGPT, aboutGemini, aboutLen, aboutOpenCode, loadText, LOCALES, type DesktopText } from "./text";

/** Every sentence, with where it is. */
function all(value: unknown, at = ""): [string, string][] {
  return typeof value === "string" ? [[at, value]] : Object.entries(value as object).flatMap(([k, v]) => all(v, `${at}.${k}`));
}
const said = ({ own, apart }: DesktopText) => all({ own, apart });
const spots = (t: string) => [...new Set(t.match(/\{\w+\}/g))].sort().join();
const NAMES = /Claude Code|Codex|ChatGPT|Antigravity|OpenLen|CLAUDE\.md|AGENTS\.md/g;

describe.each(LOCALES)("in %s", (locale) => {
  it("🔴 says everything, with its places and its names", async () => {
    const [en, its] = [said(await loadText("en")), said(await loadText(locale))];
    expect(its.map(([at]) => at).sort()).toEqual(en.map(([at]) => at).sort());
    const there = new Map(its);
    for (const [at, text] of en) {
      expect(spots(there.get(at)!), at).toBe(spots(text));
      expect(there.get(at)!.trim() === "", at).toBe(text.trim() === "");
      if (locale !== "es") for (const name of text.match(NAMES) ?? []) expect(there.get(at), at).toContain(name);
    }
  });

  it("🔴 of the others, never as if they were Claude", async () => {
    const text = await loadText(locale);
    for (const its of [aboutChatGPT(text), aboutGemini(text), aboutOpenCode(text), aboutLen(text)]) {
      const { family: _f, upload: _u, ...own } = its.own;
      for (const [at, t] of all(own)) if (!t.includes("CLAUDE.md")) expect(t, at).not.toContain("Claude");
    }
  });

  it("knows every button of a permission", async () => {
    const { replies } = await loadText(locale);
    if (locale === "en") return expect(replies).toEqual({});
    expect(Object.keys(replies)).toEqual(Object.keys(ES));
    for (const [en, its] of Object.entries(replies)) expect(spots(its), en).toBe(spots(en));
    expect(sayReply(replies, "Yes, and don't ask again for npm test commands")).toContain("npm test");
  });
});

it("follows the computer's language, whatever its country", async () => {
  const of = async (l: string) => (await loadText(l)).locale;
  expect(await Promise.all(["pt-BR", "zh-Hant-TW", "DE", "es_MX", "nl-BE", "ru-RU", "eng", ""].map(of))).toEqual(["pt", "zh", "de", "es", "nl", "en", "en", "en"]);
});

it("another name fits in its sentence", async () => {
  const [ko, fr] = [aboutLen(await loadText("ko")), aboutGemini(await loadText("fr"))];
  for (const [at, t] of all(ko.own)) expect(t, at).not.toMatch(/(?<!Open)Len[가를는와로]/);
  for (const [at, t] of all(fr.own)) expect(t, at).not.toMatch(/(^|[^\p{L}])(de|que) (Antigravity|OpenCode)/iu);
});
