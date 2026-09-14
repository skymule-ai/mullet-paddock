import type { DroneStatus } from "../features/drones/droneTypes";
import { DroneMap } from "./DroneMap";
import { PositionOverlayCard } from "./PositionOverlayCard";

interface NavigationCanvasProps {
  status: DroneStatus | null;
}

export function NavigationCanvas({ status }: NavigationCanvasProps) {
  return (
    <section className="navigation-canvas" aria-label="Navigation map">
      <DroneMap />
      <PositionOverlayCard status={status} />
    </section>
  );
}
