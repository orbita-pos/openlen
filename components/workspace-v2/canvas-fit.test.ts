import { describe, expect, it } from "vitest";
import { canvasFitScale } from "./canvas-fit";

// Measured in production on 26/11 (the «Menú del día» app, desktop device): the canvas container has
// `sm:p-4` (16px each side) and the fit took off 24px. The wrapper came out 8px wider than the room,
// a scrollbar appeared, the room shrank by the scrollbar, the fit shrank, the scrollbar went away —
// every frame: clientWidth 746 ↔ 754, wrapper 730px ↔ 722px. The canvas stuttered.
describe("canvasFitScale", () => {
  it("fits the canvas inside the container's content box, padding included", () => {
    const box = { clientWidth: 754, clientHeight: 900, paddingX: 32, paddingY: 32 };
    const scale = canvasFitScale(box, 1280, 800);
    expect(1280 * scale).toBeLessThanOrEqual(754 - 32);
    expect(800 * scale).toBeLessThanOrEqual(900 - 32);
  });

  it("is limited by the height when the container is short", () => {
    const scale = canvasFitScale({ clientWidth: 1400, clientHeight: 500, paddingX: 32, paddingY: 32 }, 1280, 800);
    expect(800 * scale).toBeLessThanOrEqual(500 - 32);
    expect(scale).toBeCloseTo((500 - 32) / 800, 5);
  });

  it("never scales up past 1", () => {
    expect(canvasFitScale({ clientWidth: 3000, clientHeight: 2000, paddingX: 32, paddingY: 32 }, 1280, 800)).toBe(1);
  });

  it("never goes below 5%, not even with a container of zero size", () => {
    expect(canvasFitScale({ clientWidth: 0, clientHeight: 0, paddingX: 24, paddingY: 24 }, 1280, 800)).toBe(0.05);
  });
});
