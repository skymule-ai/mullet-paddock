import type { DroneStatus } from "../drones/droneTypes";

// Mission frameworks the paddock can build missions for. A drone offers a framework when its
// MissionStatus advertises it with the same spec schema; single-robot builders only for now.
export const FRAMEWORKS = [{ framework: "ergodic", schema: "ergodic/3", label: "MPPI Ergodic Controller" }] as const;

export type FrameworkEntry = (typeof FRAMEWORKS)[number];

export type Availability = { available: true } | { available: false; reason: string };

/**
 * Whether a framework's builder can target a drone.
 *
 * @param entry - The framework.
 * @param drone - The target drone, or `null` to build offline without one.
 * @returns Available, or the reason the operator must update the drone first.
 */
export function frameworkAvailability(entry: FrameworkEntry, drone: DroneStatus | null): Availability {
  if (!drone) return { available: true };
  const onboard = drone.missions?.find((mission) => mission.framework === entry.framework);
  if (!onboard) return { available: false, reason: `${drone.id} doesn't have the ${entry.label} yet: update the drone` };
  if (onboard.spec_schema !== entry.schema) {
    return { available: false, reason: `${drone.id} runs ${onboard.spec_schema}: update the drone to ${entry.schema}` };
  }
  return { available: true };
}
