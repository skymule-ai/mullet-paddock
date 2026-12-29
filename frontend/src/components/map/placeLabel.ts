export interface Point {
  x: number;
  y: number;
}

export interface Placement {
  /** The label's centre relative to its own arrow's, in px. */
  dx: number;
  dy: number;
  /** Which way from the arrow, to stay there on the next frame. */
  side: number;
  /** Too far to read as the arrow's without a line to it. */
  away: boolean;
}

const ARROW_PX = 26;
// Space between arrow and label, nearest first.
const GAPS = [2, 28, 56, 84];
// Right, left, above, below, then the diagonals.
const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]] as const;

/**
 * Puts the selected drone's label where it covers no other drone's arrow; where nothing is free,
 * where it covers least. It stays as close to its arrow as it can, so that its line runs across no
 * other drone, and on its previous side while there is room there, so that it does not flicker.
 *
 * @param size - The label's.
 * @param others - The other arrows' centres, relative to the label's own arrow, in px.
 * @param previousSide - The last frame's side.
 */
export function placeLabel(size: { width: number; height: number }, others: Point[], previousSide?: number): Placement {
  let best: Placement | null = null;
  let least = Infinity;
  const sides = SIDES.map(([x, y], side) => ({ x, y, side })).sort((a, b) => Number(b.side === previousSide) - Number(a.side === previousSide));
  for (const gap of GAPS) {
    for (const { x, y, side } of sides) {
      const dx = x * (ARROW_PX / 2 + gap + size.width / 2);
      const dy = y * (ARROW_PX / 2 + gap + size.height / 2);
      const covered = others.reduce((sum, other) => {
        const wide = Math.max(0, (size.width + ARROW_PX) / 2 - Math.abs(dx - other.x));
        const high = Math.max(0, (size.height + ARROW_PX) / 2 - Math.abs(dy - other.y));
        return sum + wide * high;
      }, 0);
      const placement = { dx, dy, side, away: gap > GAPS[0]! };
      if (covered === 0) return placement;
      if (covered < least) {
        least = covered;
        best = placement;
      }
    }
  }
  return best!;
}
