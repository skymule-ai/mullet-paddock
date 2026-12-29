import type { Map as MapLibreMap, PaddingOptions } from "maplibre-gl";

// The card columns float over the map, so anything framed has to fit between them.
const WIDE_LAYOUT_MIN_PX = 1000;
const WIDE = { top: 60, bottom: 60, left: 400, right: 320 };
const NARROW: PaddingOptions = { top: 40, bottom: 40, left: 40, right: 40 };

/**
 * The `fitBounds` padding that keeps a framed area clear of the floating cards.
 *
 * @param map - The map, whose current width decides the layout.
 * @returns Padding per side, in pixels; narrow screens stack the cards, so they get an even margin.
 */
export function cardClearance(map: Pick<MapLibreMap, "getContainer">): PaddingOptions {
  if (map.getContainer().clientWidth < WIDE_LAYOUT_MIN_PX) return NARROW;
  // The operator can widen the right column (EventLog.tsx).
  const column = document.querySelector<HTMLElement>(".fly-right")?.offsetWidth ?? 0;
  return { ...WIDE, right: Math.max(WIDE.right, column + 40) };
}
