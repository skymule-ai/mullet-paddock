import { SKYMULE } from "../missions/mapTheme";

/**
 * A drone's colour, the same on the map and beside its name. It follows the number that ends its id
 * (uav_1 the first of the palette, wrapping around), so it never depends on which drone was found
 * first or which is selected.
 */
export function droneColor(id: string): string {
  const number = Number(/\d+$/.exec(id)?.[0] ?? 1);
  return SKYMULE[(number + SKYMULE.length - 1) % SKYMULE.length]!;
}
