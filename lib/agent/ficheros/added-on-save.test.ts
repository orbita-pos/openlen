import { describe, expect, it } from "vitest";

import { addedOnSave, addedOnSaveNote } from "./added-on-save";

const page = (head: string, body = "<h1>Hola</h1>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe("what OpenLen adds to a page on save", () => {
  it("names each tag that is new, in order, without its content", () => {
    const sent = page("<title>Café</title>");
    const saved = page(
      '<title>Café</title><meta name="description" content="Un > café" /><meta property="og:title" content="Café" /><link rel="icon" href="data:image/svg+xml,<svg>" />',
    );
    expect(addedOnSave(sent, saved)).toEqual(["description", "og:title", "icon"]);
    expect(addedOnSaveNote(sent, saved)).not.toContain("Un > café");
  });

  it("a title it filled in, and a form's id", () => {
    const sent = page("<title></title>", '<form action="/x"></form>');
    const saved = page("<title>Hola</title>", '<form data-ol-form-id="f1" action="/x"></form>');
    expect(addedOnSave(sent, saved)).toEqual(["title", "data-ol-form-id on 1 form"]);
  });

  it("said short when the same answer already explained it", () => {
    const saved = page('<title>Café</title><meta property="og:type" content="website" />');
    expect(addedOnSaveNote(page("<title>Café</title>"), saved, true)).toBe(" (OpenLen added: og:type)");
  });

  it("nothing added, nothing said; what was already there isn't listed", () => {
    const head = '<title>Café</title><meta name="description" content="x">';
    expect(addedOnSaveNote(page(head), page(head))).toBe("");
    expect(addedOnSave(page(head), page(`${head}<meta property="og:type" content="website" />`))).toEqual(["og:type"]);
  });

  it("a tag written inside the page's own script isn't one of the page's", () => {
    const js = "<script>const s = '<meta name=\"robots\">';</script>";
    expect(addedOnSave(page(""), page("", js))).toEqual([]);
  });
});
