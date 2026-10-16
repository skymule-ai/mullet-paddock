import type { ReactNode } from "react";
import { Gauge, HeartPulse, Link, LocateFixed, ShieldCheck, ShieldOff, Unplug, WandSparkles } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { formatHeartbeatAge, localizationMode } from "../features/drones/droneUtils";
import { getStateNode } from "../features/drones/stateMachine";
import { PressHoldButton } from "./PressHoldButton";

interface DroneInfoCardProps {
  status: DroneStatus | null;
  connected?: boolean;
  disabled?: boolean;
  onConnect?: () => void;
  onDisconnect?: () => void;
}

export function DroneInfoCard({ status, connected, disabled, onConnect, onDisconnect }: DroneInfoCardProps) {
  const isConnected = connected ?? Boolean(status?.connected);
  const stateNode = isConnected ? getStateNode(status?.state) : null;
  const stateLabel = status ? (isConnected ? stateNode?.label ?? status.state : "Disconnected") : "No drone";
  const heartbeatLabel = isConnected ? formatHeartbeatAge(status?.last_heartbeat_age_ms ?? null) : "n/a";
  const hasConnectionControls = Boolean(onConnect && onDisconnect);
  const localization = localizationMode(status?.localization);

  return (
    <section className="drone-info-card" aria-label="Selected drone information">
      <div className="drone-info-heading">
        <div className="panel-heading">
          <Gauge size={18} />
          <h2>Drone</h2>
        </div>
      </div>

      <div className="drone-info-main">
        <div className="drone-summary-row">
          <div className="drone-identity-block">
            <span className="eyebrow">Selected</span>
            <div className="drone-name-row">
              <h3>{status?.id ?? "No drone selected"}</h3>
              <span
                className={`drone-state-bubble${status && !isConnected ? " drone-state-bubble-muted" : ""}`}
                data-testid="drone-state-bubble"
              >
                {stateLabel}
              </span>
            </div>
          </div>
          {hasConnectionControls && (
            <div className="drone-connection-control" aria-label="Connection control">
              {isConnected ? (
                <PressHoldButton
                  armedAriaLabel="Hold for 10 seconds to disconnect the selected drone"
                  armedChildren={
                    <>
                      <Unplug size={17} />
                      Hold to Disconnect
                    </>
                  }
                  armedTitle="Hold for 10 seconds to disconnect"
                  className="action-button disconnect-hold"
                  disabled={disabled}
                  holdMs={10000}
                  onComplete={() => onDisconnect?.()}
                  requireArm
                  aria-label="Disconnect selected drone"
                  title="Prepare to disconnect"
                >
                  <Unplug size={17} />
                  Disconnect
                </PressHoldButton>
              ) : (
                <button
                  className="action-button connect-button"
                  disabled={disabled}
                  onClick={() => onConnect?.()}
                  type="button"
                  aria-label={disabled ? "Select a drone before connecting" : "Connect selected drone"}
                  title={disabled ? "Select a drone before connecting" : undefined}
                >
                  <Link size={17} />
                  Connect
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {isConnected && (
        <div className="drone-info-grid">
          <StatusBubble
            icon={<WandSparkles size={15} />}
            value={status?.offboard ? "OFFBOARD" : "NOT OFFBOARD"}
            tone={status?.offboard ? "purple" : "muted"}
          />
          <StatusBubble
            icon={status?.armed ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
            value={status?.armed ? "ARMED" : "DISARMED"}
            tone={status?.armed ? "amber" : "muted"}
          />
          <StatusBubble
            ariaLabel={`Heartbeat ${heartbeatLabel}`}
            icon={<HeartPulse size={15} />}
            title="Heartbeat"
            value={heartbeatLabel}
            tone="heartbeat"
          />
          {localization && (
            <StatusBubble
              ariaLabel={`Localization ${localization.label}`}
              icon={<LocateFixed size={15} />}
              title="Localization: what PX4 fuses"
              value={localization.label}
              tone={localization.warn ? "amber" : "muted"}
            />
          )}
        </div>
      )}
    </section>
  );
}

function StatusBubble({
  value,
  tone,
  title,
  ariaLabel,
  icon
}: {
  value: string;
  tone: "purple" | "muted" | "amber" | "heartbeat";
  title?: string;
  ariaLabel?: string;
  icon?: ReactNode;
}) {
  return (
    <span className={`info-bubble info-bubble-${tone}`} title={title} aria-label={ariaLabel}>
      {icon && <span className="info-bubble-icon">{icon}</span>}
      {value}
    </span>
  );
}
