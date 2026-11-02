import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatHeartbeatAge, localizationMode } from "../../features/drones/droneUtils";
import { getStateNode } from "../../features/drones/stateMachine";
import { Card } from "../ui/Card";
import { PressHoldButton } from "./PressHoldButton";

interface DroneCardProps {
  status: DroneStatus | null;
  connected?: boolean;
  disabled?: boolean;
  onConnect?: () => void;
  onDisconnect?: () => void;
}

export function DroneCard({ status, connected, disabled, onConnect, onDisconnect }: DroneCardProps) {
  const isConnected = connected ?? Boolean(status?.connected);
  const stateNode = isConnected ? getStateNode(status?.state) : null;
  const stateLabel = status ? (isConnected ? stateNode?.label ?? status.state : "Disconnected") : "No drone";
  const heartbeatLabel = isConnected ? formatHeartbeatAge(status?.last_heartbeat_age_ms ?? null) : "n/a";
  const hasConnectionControls = Boolean(onConnect && onDisconnect);
  const localization = localizationMode(status?.localization);

  return (
    <Card title="Selected" label="Selected drone information">
      <div className="drone-heading">
        <div>
          <h3 className="drone-name">{status?.id ?? "No drone selected"}</h3>
          <span className="drone-state" data-testid="drone-state" data-live={Boolean(status && isConnected)}>
            {stateLabel}
          </span>
        </div>
        {hasConnectionControls &&
          (isConnected ? (
            <PressHoldButton
              armedAriaLabel="Hold for 10 seconds to disconnect the selected drone"
              armedChildren="Hold to disconnect"
              armedTitle="Hold for 10 seconds to disconnect"
              className="btn"
              disabled={disabled}
              holdMs={10000}
              onComplete={() => onDisconnect?.()}
              requireArm
              aria-label="Disconnect selected drone"
              title="Prepare to disconnect"
            >
              Disconnect
            </PressHoldButton>
          ) : (
            <button
              className="btn"
              disabled={disabled}
              onClick={() => onConnect?.()}
              type="button"
              aria-label={disabled ? "Select a drone before connecting" : "Connect selected drone"}
              title={disabled ? "Select a drone before connecting" : undefined}
            >
              Connect
            </button>
          ))}
      </div>

      {isConnected && (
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
