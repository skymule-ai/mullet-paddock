import { Gauge } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";

interface DroneStatusCardProps {
  status: DroneStatus | null;
}

export function DroneStatusCard({ status }: DroneStatusCardProps) {
  if (!status) {
    return <section className="panel empty-panel">No drone selected</section>;
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <Gauge size={18} />
        <h2>Status</h2>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Metric label="State" value={status.state} strong />
        <Metric label="Armed" value={status.armed ? "Yes" : "No"} tone={status.armed ? "amber" : "neutral"} />
        <Metric label="Offboard" value={status.offboard ? "Yes" : "No"} tone={status.offboard ? "blue" : "neutral"} />
        <Metric label="Local position" value={status.local_position_valid ? "Valid" : "Invalid"} />
        <Metric label="Active action" value={status.active_action ?? "None"} />
        <Metric label="Action phase" value={status.action_phase ?? "n/a"} />
        <Metric label="Position" value={`x ${fmt(status.x)} / y ${fmt(status.y)} / z ${fmt(status.z)}`} />
        <Metric label="PX4 nav" value={status.px4_nav_state ?? "n/a"} />
        <Metric label="PX4 arming" value={status.px4_arming_state ?? "n/a"} />
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <MessageBlock label="Last event" value={status.last_event ?? "No events yet"} />
        <MessageBlock label="Last error" value={status.last_error ?? "No errors"} error={Boolean(status.last_error)} />
      </div>
    </section>
  );
}

function Metric({ label, value, strong, tone = "neutral" }: { label: string; value: string; strong?: boolean; tone?: string }) {
  return (
    <div className={`metric metric-${tone}`}>
      <span>{label}</span>
      <strong className={strong ? "text-lg" : ""}>{value}</strong>
    </div>
  );
}

function MessageBlock({ label, value, error }: { label: string; value: string; error?: boolean }) {
  return (
    <div className={`message-block ${error ? "message-block-error" : ""}`}>
      <span>{label}</span>
      <p>{value}</p>
    </div>
  );
}

function fmt(value: number | null): string {
  return value === null ? "n/a" : value.toFixed(1);
}

