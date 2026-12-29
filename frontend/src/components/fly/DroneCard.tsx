import { droneColor } from "../../features/drones/droneColor";
import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatHeartbeatAge, localizationMode } from "../../features/drones/droneUtils";
import { getStateNode } from "../../features/drones/stateMachine";
import { Card } from "../ui/Card";

interface DroneCardProps {
  status: DroneStatus | null;
}

export function DroneCard({ status }: DroneCardProps) {
  const stateNode = status ? getStateNode(status.state) : null;
  const stateLabel = status ? stateNode?.label ?? status.state : "No drone";
  const heartbeatLabel = formatHeartbeatAge(status?.last_heartbeat_age_ms ?? null);
  const localization = localizationMode(status?.localization);

  return (
    <Card title="Selected" label="Selected drone information">
      <div>
        <h3 className="drone-name" style={status ? { color: droneColor(status.id) } : undefined}>{status?.id ?? "No drone selected"}</h3>
        <span className="drone-state" data-testid="drone-state" data-live={Boolean(status)}>
          {stateLabel}
        </span>
      </div>

      {status && (
        <div className="drone-flags" data-testid="drone-flags">
          <Flag value={status?.offboard ? "OFFBOARD" : "NOT OFFBOARD"} tone={status?.offboard ? "active" : "muted"} />
          <Flag value={status?.armed ? "ARMED" : "DISARMED"} tone={status?.armed ? "warn" : "muted"} />
          <Flag ariaLabel={`Heartbeat ${heartbeatLabel}`} title="Heartbeat" value={heartbeatLabel} tone="active" />
          {localization && (
            <Flag
              ariaLabel={`Localization ${localization.label}`}
              title="Localization: what PX4 fuses"
              value={localization.label}
              tone={localization.warn ? "warn" : "muted"}
            />
          )}
        </div>
      )}
    </Card>
  );
}

function Flag({ value, tone, title, ariaLabel }: { value: string; tone: "active" | "muted" | "warn"; title?: string; ariaLabel?: string }) {
  return (
    <span className="drone-flag" data-tone={tone} title={title} aria-label={ariaLabel}>
      {value}
    </span>
  );
}
