import type { DroneStatus } from "../../features/drones/droneTypes";
import { Card } from "../ui/Card";

interface PositionCardProps {
  status: DroneStatus | null;
}

export function PositionCard({ status }: PositionCardProps) {
  return (
    <Card title="Position" label="Drone position">
      <dl className="position-grid">
        <PositionMetric label="x" value={fmt(status?.x ?? null)} />
        <PositionMetric label="y" value={fmt(status?.y ?? null)} />
        <PositionMetric label="z" value={fmt(status?.z ?? null)} />
        <PositionMetric label="yaw" value={fmt(status?.yaw ?? null)} />
      </dl>
      <div className="position-meta">
        <span data-valid={Boolean(status?.local_position_valid)}>Local position {status?.local_position_valid ? "valid" : "invalid"}</span>
        <span>Lat {fmtDegrees(status?.global_position_valid ? status.lat : null)}</span>
        <span>Lon {fmtDegrees(status?.global_position_valid ? status.lon : null)}</span>
      </div>
    </Card>
  );
}

function PositionMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function fmt(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(1);
}

function fmtDegrees(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(6);
}
