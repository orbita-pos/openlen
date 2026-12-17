// THE FRAME STRIP (spec local 2026-12-16-tira-de-fotogramas-en-use-page): `use_page` `wait` + `frames` takes N screenshots of
// the tab spread over the wait and hands Len ONE image, a grid with each cell numbered and timed — the contact sheet the
// `verify` skill's `contact_sheet.py` makes in the box, here for every plan. DeepSeek reads no video; one image keeps the
// visit's screenshot cap.
import sharp from "sharp";

export interface StripFrame {
  readonly jpeg: Buffer;
  /** Real ms since the wait began: the server's Chromium paints by software, so the asked spacing isn't the measured one. */
  readonly ms: number;
}

/** DeepSeek V4.1's widest image (`deepseek-image-grid.ts`: 16:9 goes to 1708×961). */
const MAX_SHEET_WIDTH = 1708;
const LABEL_H = 26;
const GAP = 4;

/** How many columns for n frames: a near-square grid that stays one readable image. */
export function stripColumns(n: number): number {
  if (n <= 2) return n;
  if (n <= 4) return 2;
  if (n <= 6) return 3;
  return 4;
}

/** The frames as one JPEG grid, each cell labelled «#i · t ms». */
export async function frameStrip(frames: readonly StripFrame[], tab: { readonly width: number; readonly height: number }): Promise<Buffer> {
  const cols = stripColumns(frames.length);
  const rows = Math.ceil(frames.length / cols);
  const cellW = Math.min(tab.width, Math.floor((MAX_SHEET_WIDTH - GAP * (cols - 1)) / cols));
  const cellH = Math.round((tab.height * cellW) / tab.width);
  const width = cols * cellW + GAP * (cols - 1);
  const height = rows * (cellH + LABEL_H) + GAP * (rows - 1);
  const fontSize = cellW < 500 ? 14 : 16;
  const cells = await Promise.all(
    frames.map(async (f, i) => {
      const left = (i % cols) * (cellW + GAP);
      const top = Math.floor(i / cols) * (cellH + LABEL_H + GAP);
      const label = `#${i + 1} · ${Math.round(f.ms)} ms`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${cellW}" height="${LABEL_H}"><rect width="100%" height="100%" fill="#111"/><text x="8" y="${LABEL_H / 2 + fontSize * 0.36}" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" fill="#fff">${label}</text></svg>`;
      return [
        { input: Buffer.from(svg), left, top },
        { input: await sharp(f.jpeg).resize(cellW, cellH, { fit: "fill" }).toBuffer(), left, top: top + LABEL_H },
      ];
    }),
  );
  return sharp({ create: { width, height, channels: 3, background: { r: 64, g: 64, b: 64 } } })
    .composite(cells.flat())
    .jpeg({ quality: 80 })
    .toBuffer();
}
