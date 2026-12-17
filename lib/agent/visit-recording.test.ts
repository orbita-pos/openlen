import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { frameOverlay, looksAlike, recordingGif, watchMouse, type RecordedFrame } from "./visit-recording";

function fakeMouse() {
  const calls: string[] = [];
  return {
    calls,
    mouse: {
      move: async (x: number, y: number) => void calls.push(`move ${x},${y}`),
      down: async () => void calls.push("down"),
      up: async () => void calls.push("up"),
    },
  };
}

describe("watchMouse", () => {
  it("tells a click from a drag, and still drives the real mouse", async () => {
    const { mouse, calls } = fakeMouse();
    const w = watchMouse(mouse as never);
    await mouse.move(100, 50);
    await mouse.down();
    await mouse.up();
    await mouse.move(10, 10);
    await mouse.down();
    await mouse.move(200, 120);
    await mouse.up();
    expect(w.take()).toEqual({ clicks: [{ x: 100, y: 50 }], drags: [{ from: { x: 10, y: 10 }, to: { x: 200, y: 120 } }] });
    expect(calls).toEqual(["move 100,50", "down", "up", "move 10,10", "down", "move 200,120", "up"]);
    // Taken once: the next frame starts empty.
    expect(w.take()).toEqual({ clicks: [], drags: [] });
  });

  it("beforePress runs where the press lands and BEFORE it reaches the page (Claude's frame before the action)", async () => {
    const { mouse, calls } = fakeMouse();
    watchMouse(mouse as never, async (at) => void calls.push(`before ${at.x},${at.y}`));
    await mouse.move(100, 50);
    await mouse.down();
    await mouse.up();
    expect(calls).toEqual(["move 100,50", "before 100,50", "down", "up"]);
  });

  it("stop puts the mouse back", async () => {
    const { mouse } = fakeMouse();
    const original = mouse.move;
    const w = watchMouse(mouse as never);
    expect(mouse.move).not.toBe(original);
    w.stop();
    expect(mouse.move).toBe(original);
  });
});

describe("looksAlike", () => {
  const grey = (w: number, h: number, paint: (x: number, y: number) => number) =>
    Buffer.from(Array.from({ length: w * h }, (_, i) => paint(i % w, Math.floor(i / w))));
  const page = (dotX: number, shift = 0) =>
    grey(96, 72, (x, y) => (Math.abs(x - dotX) < 2 && Math.abs(y - 10) < 2 ? 0 : (y + shift) % 24 < 12 ? 240 : 200));

  it("a small dot that moved (a canvas animating) still looks alike; the page scrolled does not", () => {
    expect(looksAlike(page(20), page(20))).toBe(true);
    expect(looksAlike(page(20), page(60))).toBe(true);
    expect(looksAlike(page(20), page(20, 12))).toBe(false);
  });

  it("different sizes, or nothing to compare, never look alike", () => {
    expect(looksAlike(page(20), grey(10, 10, () => 0))).toBe(false);
    expect(looksAlike(Buffer.alloc(0), Buffer.alloc(0))).toBe(false);
  });
});

describe("frameOverlay", () => {
  it("draws Claude's marks: an orange circle per click, a red arrow per drag, the label and the progress bar", () => {
    const svg = frameOverlay(
      { label: 'click «Buy <now>»', clicks: [{ x: 100, y: 50 }], drags: [{ from: { x: 0, y: 0 }, to: { x: 40, y: 0 } }] },
      1,
      4,
      { width: 640, height: 450 },
      0.5,
    );
    expect(svg).toContain('<circle cx="50.0" cy="25.0" r="16"');
    expect(svg).toContain('x2="20.0" y2="0.0" stroke="#EF4444"');
    expect(svg).toContain("click «Buy &lt;now&gt;»");
    expect(svg).toContain('width="320.0" height="5" fill="#F97316"');
  });
});

describe("recordingGif", () => {
  const frame = async (r: number, label: string): Promise<RecordedFrame> => ({
    jpeg: await sharp({ create: { width: 1280, height: 900, channels: 3, background: { r, g: 120, b: 200 } } }).jpeg().toBuffer(),
    label,
    clicks: [{ x: 640, y: 450 }],
    drags: [],
  });

  it("joins the frames into an animated GIF the size of a chat card", async () => {
    const gif = await recordingGif([await frame(10, "start"), await frame(200, "click «Buy»")], { width: 1280, height: 900 });
    expect(gif).not.toBeNull();
    const meta = await sharp(gif!, { animated: true }).metadata();
    expect(meta.format).toBe("gif");
    expect(meta.pages).toBe(2);
    expect(meta.width).toBe(720);
    expect(meta.delay).toEqual([1200, 2500]);
  });

  it("one frame is no recording", async () => {
    expect(await recordingGif([await frame(10, "start")], { width: 1280, height: 900 })).toBeNull();
  });
});
