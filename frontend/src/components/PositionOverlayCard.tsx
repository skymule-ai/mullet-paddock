import { Crosshair } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";

interface PositionOverlayCardProps {
  status: DroneStatus | null;
}

export function PositionOverlayCard({ status }: PositionOverlayCardProps) {
  return (
    <section className="position-overlay-card" aria-label="Drone position">
      <div className="panel-heading">
        <Crosshair size={17} />
        <h2>Position</h2>
      </div>
      <div className="position-grid">
        <PositionMetric label="x" value={fmt(status?.x ?? null)} />
        <PositionMetric label="y" value={fmt(status?.y ?? null)} />
        <PositionMetric label="z" value={fmt(status?.z ?? null)} />
        <PositionMetric label="yaw" value={fmt(status?.yaw ?? null)} />
      </div>
      <div className="position-meta">
        <span className={status?.local_position_valid ? "position-valid" : "position-invalid"}>
          Local position {status?.local_position_valid ? "valid" : "invalid"}
        </span>
        <span>Lat {fmtDegrees(status?.global_position_valid ? status.lat : null)}</span>
        <span>Lon {fmtDegrees(status?.global_position_valid ? status.lon : null)}</span>
      </div>
    </section>
  );
}

function PositionMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function fmt(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(1);
}

function fmtDegrees(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(6);
}
