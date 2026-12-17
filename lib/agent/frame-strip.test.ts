import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { frameStrip, stripColumns } from "./frame-strip";

const frame = async (r: number, ms: number) => ({
  jpeg: await sharp({ create: { width: 1280, height: 900, channels: 3, background: { r, g: 0, b: 0 } } }).jpeg().toBuffer(),
  ms,
});

describe("frameStrip", () => {
  it("a near-square grid for 2 to 8 frames", () => {
    expect([2, 3, 4, 5, 6, 7, 8].map(stripColumns)).toEqual([2, 2, 2, 3, 3, 4, 4]);
  });

  it("one JPEG no wider than DeepSeek's widest image, cells in reading order", async () => {
    const frames = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => frame(i * 40, i * 400)));
    const sheet = await frameStrip(frames, { width: 1280, height: 900 });
    const meta = await sharp(sheet).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBeLessThanOrEqual(1708);
    // 3 columns × 2 rows: the second row starts with frame 4.
    const { data, info } = await sharp(sheet).raw().toBuffer({ resolveWithObject: true });
    const red = (x: number, y: number) => data[(y * info.width + x) * info.channels]!;
    const cellW = Math.floor((1708 - 8) / 3);
    const rowH = Math.round((900 * cellW) / 1280) + 26 + 4;
    expect(Math.abs(red(cellW + 20, 100) - 40)).toBeLessThan(12);
    expect(Math.abs(red(20, rowH + 100) - 120)).toBeLessThan(12);
  });
});
