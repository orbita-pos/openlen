/**
 * Claude Code's mascot, block by block as its terminal draws it:
 *    ▐▛███▜▌
 *   ▝▜█████▛▘
 *     ▘▘ ▝▝
 * It is Anthropic's: ask them, or change it, before giving the app out.
 */
const ROWS: readonly (readonly [x: number, y: number, width: number])[] = [
  [3, 0, 12],
  [3, 1, 2], [6, 1, 6], [13, 1, 2],
  [1, 2, 16],
  [3, 3, 12],
  [4, 4, 1], [6, 4, 1], [11, 4, 1], [13, 4, 1],
];

export function ClaudeFace({ size }: { readonly size: number }) {
  return (
    <svg width={size} height={size} viewBox="1 -3 16 16" fill="rgb(215 119 87)" shapeRendering="crispEdges" className="shrink-0" aria-hidden>
      {ROWS.map(([x, y, width]) => <rect key={`${x}-${y}`} x={x} y={y * 2} width={width} height={2} />)}
    </svg>
  );
}
