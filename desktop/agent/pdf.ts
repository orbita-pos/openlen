// THE TEXT OF A PDF, with pdf.js (Firefox's own), which never runs what a PDF brings inside.
import type { ReadPdf } from "./disk";

const WITHOUT_RANGE = 10;
const AT_MOST = 20;
const MAX_CHARS = 100_000;

interface Pdfjs {
  getDocument(o: object): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
}
interface PdfDocument {
  readonly numPages: number;
  getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }> }>;
}

export const pdfReader =
  (load: () => Promise<unknown>): ReadPdf =>
  async (bytes, pages) => {
    const pdfjs = (await load()) as Pdfjs;
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
    try {
      const doc = await task.promise;
      if (!pages && doc.numPages > WITHOUT_RANGE) return { error: `This PDF has ${doc.numPages} pages: say which with pages, at most ${AT_MOST} at a time.` };
      const { first, last } = pages ?? { first: 1, last: doc.numPages };
      if (first > doc.numPages) return { error: `This PDF has ${doc.numPages} pages.` };
      if (last - first >= AT_MOST) return { error: `At most ${AT_MOST} pages at a time.` };
      const said: string[] = [];
      for (let n = first; n <= Math.min(last, doc.numPages); n += 1) {
        const { items } = await (await doc.getPage(n)).getTextContent();
        const text = items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : "")).join("").trim();
        said.push(`[Page ${n} of ${doc.numPages}]\n${text || "(no text: it may be a scanned image)"}`);
      }
      const whole = said.join("\n\n");
      return { text: whole.length > MAX_CHARS ? `${whole.slice(0, MAX_CHARS)}\n\n[Cut here: ask for fewer pages.]` : whole };
    } catch (err) {
      return { error: (err as Error)?.name === "PasswordException" ? "This PDF has a password." : "This PDF can't be opened: it may be damaged." };
    } finally {
      await task.destroy().catch(() => {});
    }
  };
