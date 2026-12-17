// THE RECORDING OF A VISIT, like Claude in Chrome's `gif_creator` (spec local 2026-12-16-grabacion-de-la-visita).
//
// Claude records a browser session's actions and exports an animated GIF FOR THE PERSON, with orange circles where
// it clicked, red arrows for drags, a black label per action and an orange progress bar; the screenshots the model
// looks at stay clean. `use_page` with `record: true` does the same: a frame when the visit starts and one after each
// step, drawn with those marks, joined into a GIF that goes to the step's card in the chat — never to the model.
// Claude's prompt asks to «capture extra frames before and after taking actions» (Claude Code 2.1.347), so a step that
// presses the mouse also gets a frame right BEFORE the press: the page already scrolled to the target, the circle on it.
// A step that doesn't act (a wait, an eval, a screenshot) whose frame looks like the one before adds nothing to watch,
// so it is left out (seen in production on 17/12: half of a 17-frame GIF was waits and evals repeating the last image).
//
// What the mouse did is read by wrapping `page.mouse` for the visit (Puppeteer presses an element with
// `page.mouse.click` too): nothing is injected into the page, so what the visit measures does not change.
import type { Page } from "puppeteer";
import sharp from "sharp";

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** One frame: the tab as it looked after a step, and what the mouse did in that step (CSS pixels of the tab). */
export interface RecordedFrame {
  readonly jpeg: Buffer;
  readonly label: string;
  readonly clicks: readonly Point[];
  readonly drags: readonly { readonly from: Point; readonly to: Point }[];
}

export interface VisitRecorder {
  /**
   * Captures the tab now, with the mouse's marks since the last frame. Never throws: a failed capture is skipped.
   * `quiet`: the step didn't act (wait, eval, screenshot); its frame is left out if it looks like the previous one.
   */
  frame(label: string, options?: { readonly quiet?: boolean }): Promise<void>;
  /** The step about to run: its first press of the mouse is captured BEFORE it lands, with this label. */
  nextStep(label: string): void;
  /** Puts `page.mouse` back as it was. */
  stop(): void;
  readonly frames: readonly RecordedFrame[];
}

/** The visit's steps, each with a frame before its press, plus the frame it starts with (2 × `MAX_PASOS` + 1). */
export const MAX_RECORDED_FRAMES = 41;
/** A press that moves less than this is a click; more, a drag. */
const DRAG_MIN_PX = 6;
/** One frame's capture; past this it is left out. */
const FRAME_TIMEOUT_MS = 3_000;
/** Frames are compared on a grey thumbnail this wide: a moving canvas changes a few of its pixels, a scroll most of them. */
const THUMB_WIDTH = 96;
/** A thumbnail pixel that moved more than this (0–255) changed… */
const PIXEL_CHANGED = 24;
/** …and a frame with fewer than this share of changed pixels looks like the one before. */
const SAME_FRAME_SHARE = 0.01;

async function thumbnail(jpeg: Buffer): Promise<Buffer> {
  return sharp(jpeg).resize(THUMB_WIDTH, Math.round(THUMB_WIDTH * 0.75), { fit: "fill" }).greyscale().raw().toBuffer();
}

/** Whether two thumbnails of the same size look alike (fewer than `SAME_FRAME_SHARE` of their pixels changed). Pure. */
export function looksAlike(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let changed = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > PIXEL_CHANGED) changed++;
  return changed / a.length < SAME_FRAME_SHARE;
}

type MouseLike = Pick<Page["mouse"], "move" | "down" | "up">;

/**
 * Watches a mouse: where it pressed and where it dragged. `take` hands over what it saw and starts again.
 * `beforePress`, if given, runs when a press is about to land, with where (and before the press itself).
 */
export function watchMouse(
  mouse: MouseLike,
  beforePress?: (at: Point) => Promise<void>,
): { take(): Pick<RecordedFrame, "clicks" | "drags">; stop(): void } {
  const original = { move: mouse.move, down: mouse.down, up: mouse.up };
  let at: Point = { x: 0, y: 0 };
  let pressedAt: Point | null = null;
  let clicks: Point[] = [];
  let drags: { from: Point; to: Point }[] = [];
  mouse.move = async (x, y, options) => {
    at = { x, y };
    return original.move.call(mouse, x, y, options);
  };
  mouse.down = async (options) => {
    pressedAt = at;
    if (beforePress) await beforePress(at);
    return original.down.call(mouse, options);
  };
  mouse.up = async (options) => {
    if (pressedAt) {
      const moved = Math.hypot(at.x - pressedAt.x, at.y - pressedAt.y);
      if (moved >= DRAG_MIN_PX) drags.push({ from: pressedAt, to: at });
      else clicks.push(pressedAt);
      pressedAt = null;
    }
    return original.up.call(mouse, options);
  };
  return {
    take() {
      const seen = { clicks, drags };
      clicks = [];
      drags = [];
      return seen;
    },
    stop() {
      mouse.move = original.move;
      mouse.down = original.down;
      mouse.up = original.up;
    },
  };
}

export function startRecording(page: Page): VisitRecorder {
  const frames: RecordedFrame[] = [];
  // The label of the step whose first press hasn't been captured yet; null once it was (a double click gives one).
  let pressDue: string | null = null;
  const watcher = watchMouse(page.mouse, async (at) => {
    if (pressDue === null) return;
    const label = pressDue;
    pressDue = null;
    await capture(label, { clicks: [at], drags: [] });
  });
  // The thumbnail of the last frame kept, to tell whether a quiet step's frame shows anything new.
  let lastThumb: Buffer | null = null;
  async function capture(label: string, marks: Pick<RecordedFrame, "clicks" | "drags">, quiet = false): Promise<void> {
    if (frames.length >= MAX_RECORDED_FRAMES) return;
    try {
      // Bounded: a page with its thread busy doesn't hold the visit here.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const shot = await Promise.race([
        page.screenshot({ type: "jpeg", quality: 75 }),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), FRAME_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      if (!shot) return;
      const jpeg = Buffer.from(shot as Uint8Array);
      const thumb = await thumbnail(jpeg).catch(() => null);
      const nothingNew = quiet && marks.clicks.length === 0 && marks.drags.length === 0 && thumb && lastThumb && looksAlike(thumb, lastThumb);
      if (nothingNew) return;
      frames.push({ jpeg, label, ...marks });
      lastThumb = thumb;
    } catch {
      // A frame that can't be taken (the page went away mid-step) is left out; the rest still makes the GIF.
    }
  }
  return {
    frames,
    frame: (label, options) => capture(label, watcher.take(), options?.quiet === true),
    nextStep(label) {
      pressDue = label;
    },
    stop: () => watcher.stop(),
  };
}

// Claude's colours: orange circles and progress bar, red drag arrows, black labels.
const ORANGE = "#F97316";
const RED = "#EF4444";
const GIF_WIDTH = 720;
/** Past this the GIF is drawn again smaller: a chat card, not a film. */
const MAX_GIF_BYTES = 6 * 1024 * 1024;
const FRAME_DELAY_MS = 1200;
const LAST_FRAME_DELAY_MS = 2500;
const MAX_LABEL_CHARS = 80;

const escapeXml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/** The marks of one frame, as an SVG the size of the GIF. Pure, so it can be tested. */
export function frameOverlay(
  frame: Pick<RecordedFrame, "label" | "clicks" | "drags">,
  index: number,
  total: number,
  size: { readonly width: number; readonly height: number },
  scale: number,
): string {
  const { width, height } = size;
  const parts: string[] = [];
  for (const d of frame.drags) {
    const [x0, y0, x1, y1] = [d.from.x * scale, d.from.y * scale, d.to.x * scale, d.to.y * scale];
    const angle = Math.atan2(y1 - y0, x1 - x0);
    const head = (a: number) => `${(x1 - 14 * Math.cos(angle + a)).toFixed(1)},${(y1 - 14 * Math.sin(angle + a)).toFixed(1)}`;
    parts.push(
      `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" stroke="${RED}" stroke-width="4" stroke-linecap="round"/>`,
      `<polygon points="${x1.toFixed(1)},${y1.toFixed(1)} ${head(0.45)} ${head(-0.45)}" fill="${RED}"/>`,
    );
  }
  for (const c of frame.clicks) {
    const [x, y] = [c.x * scale, c.y * scale];
    parts.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="16" fill="${ORANGE}" fill-opacity="0.25" stroke="${ORANGE}" stroke-width="4"/>`,
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="${ORANGE}"/>`,
    );
  }
  const label = frame.label.length > MAX_LABEL_CHARS ? `${frame.label.slice(0, MAX_LABEL_CHARS - 1)}…` : frame.label;
  const fontSize = width < 500 ? 12 : 15;
  const boxHeight = fontSize + 14;
  const boxWidth = Math.min(width - 16, Math.round(label.length * fontSize * 0.56) + 20);
  const boxY = height - boxHeight - 14;
  parts.push(
    `<rect x="8" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="6" fill="#000" fill-opacity="0.82"/>`,
    `<text x="18" y="${boxY + boxHeight / 2 + fontSize * 0.36}" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" fill="#fff">${escapeXml(label)}</text>`,
    `<rect x="0" y="${height - 5}" width="${((width * (index + 1)) / total).toFixed(1)}" height="5" fill="${ORANGE}"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${parts.join("")}</svg>`;
}

async function drawGif(frames: readonly RecordedFrame[], tab: { readonly width: number; readonly height: number }, gifWidth: number): Promise<Buffer> {
  const width = Math.min(gifWidth, tab.width);
  const scale = width / tab.width;
  const height = Math.round(tab.height * scale);
  const drawn = await Promise.all(
    frames.map(async (f, i) =>
      sharp(f.jpeg)
        .resize(width, height, { fit: "fill" })
        .composite([{ input: Buffer.from(frameOverlay(f, i, frames.length, { width, height }, scale)) }])
        .png()
        .toBuffer(),
    ),
  );
  return sharp(drawn, { join: { animated: true } })
    .gif({ delay: frames.map((_, i) => (i === frames.length - 1 ? LAST_FRAME_DELAY_MS : FRAME_DELAY_MS)), loop: 0, colours: 128 })
    .toBuffer();
}

/** The visit as an animated GIF with Claude's marks, or `null` (fewer than two frames, or it couldn't be drawn). */
export async function recordingGif(frames: readonly RecordedFrame[], tab: { readonly width: number; readonly height: number }): Promise<Buffer | null> {
  if (frames.length < 2) return null;
  try {
    const gif = await drawGif(frames, tab, GIF_WIDTH);
    if (gif.length <= MAX_GIF_BYTES) return gif;
    const smaller = await drawGif(frames, tab, Math.round(GIF_WIDTH * 0.6));
    return smaller.length <= MAX_GIF_BYTES ? smaller : null;
  } catch {
    return null;
  }
}
