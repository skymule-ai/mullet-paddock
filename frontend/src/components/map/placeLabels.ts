/** A drone's arrow centre on screen and the size of the box beside it: its dot, or its open label. */
export interface LabelBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Placement {
  /** The box's centre relative to the arrow's, in px. */
  dx: number;
  dy: number;
  /** Which way from the arrow, to stay there on the next frame. */
  side: number;
  /** Too far to read as the arrow's without a line to it. */
  away: boolean;
}

type Rect = Omit<LabelBox, "id">;

const ARROW_PX = 26;
// Space between arrow and box, nearest first.
const GAPS = [2, 28, 56, 84];
// Right, left, above, below, then the diagonals.
const SIDES = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]] as const;
const CANDIDATES = GAPS.flatMap((gap) => SIDES.map(([x, y], side) => ({ x, y, side, gap })));

function overlapArea(a: Rect, b: Rect): number {
  const along = (distance: number, p: number, q: number) => Math.max(0, Math.min((p + q) / 2 - Math.abs(distance), p, q));
  return along(a.x - b.x, a.width, b.width) * along(a.y - b.y, a.height, b.height);
}

/**
 * Puts every drone's dot or label where it covers no arrow and no other box, greedily and in input
 * order; where nothing is free, where it covers least. It stays as close to its arrow as it can, and on
 * its previous side while there is room there, so it does not flicker.
 *
 * @param boxes - One per drone, in a stable order.
 * @param previous - The last frame's result.
 * @returns The placement of each box, by drone id.
 */
export function placeLabels(boxes: LabelBox[], previous: Map<string, Placement> = new Map()): Map<string, Placement> {
  const taken: Rect[] = boxes.map(({ x, y }) => ({ x, y, width: ARROW_PX, height: ARROW_PX }));
  const placed = new Map<string, Placement>();
  for (const { id, x, y, width, height } of boxes) {
    const side = previous.get(id)?.side;
    // Nearest first, so that no line runs across another drone; at each distance, the previous side first.
    const candidates = [...CANDIDATES].sort((a, b) => a.gap - b.gap || Number(b.side === side) - Number(a.side === side));
    let best: Placement | null = null;
    let least = Infinity;
    for (const candidate of candidates) {
      const dx = candidate.x * (ARROW_PX / 2 + candidate.gap + width / 2);
      const dy = candidate.y * (ARROW_PX / 2 + candidate.gap + height / 2);
      const rect = { x: x + dx, y: y + dy, width, height };
      const area = taken.reduce((sum, other) => sum + overlapArea(rect, other), 0);
      if (area < least) {
        least = area;
        best = { dx, dy, side: candidate.side, away: candidate.gap > GAPS[0]! };
        if (area === 0) break;
      }
    }
    placed.set(id, best!);
    taken.push({ x: x + best!.dx, y: y + best!.dy, width, height });
  }
  return placed;
}
