// The «Ajustar» (fit) scale of the canvas: the largest scale at which the device-sized page fits the
// container's CONTENT box, never above 1 and never below 5%.
//
// The room is the container's client size minus ITS padding, read from the element — never a
// constant. It used to take off a fixed 24px while the container has `p-3 sm:p-4` (24px or 32px):
// at `sm` and up the wrapper came out 8px too wide, a scrollbar appeared, the room shrank, the fit
// shrank, the scrollbar went away, and back — every frame (measured in production on 26/11).

export interface CanvasBox {
  /** `clientWidth` / `clientHeight`: padding included, scrollbars excluded. */
  readonly clientWidth: number;
  readonly clientHeight: number;
  /** Left + right and top + bottom padding of the container. */
  readonly paddingX: number;
  readonly paddingY: number;
}

export function canvasFitScale(box: CanvasBox, deviceWidth: number, deviceHeight: number): number {
  const availW = box.clientWidth - box.paddingX;
  const availH = box.clientHeight - box.paddingY;
  // 🔴 NEVER BELOW ZERO: a container that measures 0 (the first render, a very narrow window, a
  // panel opening) gives a negative room, and a negative scale flips the iframe out of view — the
  // black canvas Jesús saw on 2026-08-27. The 5% floor is never seen in normal use.
  return Math.max(0.05, Math.min(1, availW / deviceWidth, availH / deviceHeight));
}
