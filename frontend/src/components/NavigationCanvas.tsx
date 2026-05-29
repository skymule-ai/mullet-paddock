import { Map } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { PositionOverlayCard } from "./PositionOverlayCard";

interface NavigationCanvasProps {
  status: DroneStatus | null;
}

export function NavigationCanvas({ status }: NavigationCanvasProps) {
  return (
    <section className="navigation-canvas" aria-label="Navigation map placeholder">
      <div className="map-placeholder">
        <div className="map-grid-lines" />
        <div className="map-center-marker" />
        <div className="map-placeholder-copy">
          <Map size={24} />
          <h2>Navigation Map</h2>
          <p>Map, route, waypoint, and geofence visualization will be added here.</p>
        </div>
      </div>
      <PositionOverlayCard status={status} />
    </section>
  );
}
