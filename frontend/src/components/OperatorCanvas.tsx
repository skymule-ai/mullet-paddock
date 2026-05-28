import type { DroneEvent, DroneStatus } from "../features/drones/droneTypes";
import { ActionControlCenter } from "./ActionControlCenter";
import { DroneInfoCard } from "./DroneInfoCard";
import { EventTimeline } from "./EventTimeline";
import { StateMachineGraph } from "./StateMachineGraph";

interface OperatorCanvasProps {
  events: DroneEvent[];
  selectedDroneId: string | null;
  status: DroneStatus | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onTakeoff: () => void;
  onEnableOffboard: () => void;
  onDisableOffboard: () => void;
  onLand: (emergency: boolean) => void;
  onCancel: () => void;
}

export function OperatorCanvas({
  events,
  selectedDroneId,
  status,
  onConnect,
  onDisconnect,
  onTakeoff,
  onEnableOffboard,
  onDisableOffboard,
  onLand,
  onCancel
}: OperatorCanvasProps) {
  const isConnected = Boolean(status?.connected);

  return (
    <section className="operator-canvas" aria-label="Operator control canvas">
      {isConnected ? (
        <div className="operator-connected-grid">
          <div className="operator-drone-area">
            <DroneInfoCard connected={isConnected} disabled={!status} status={status} onConnect={onConnect} onDisconnect={onDisconnect} />
          </div>
          <div className="operator-actions-area">
            <ActionControlCenter
              status={status}
              onCancel={onCancel}
              onDisableOffboard={onDisableOffboard}
              onEnableOffboard={onEnableOffboard}
              onLand={onLand}
              onTakeoff={onTakeoff}
            />
          </div>
          <div className="operator-events-area">
            <EventTimeline events={events} selectedDroneId={selectedDroneId} />
          </div>
          <div className="operator-state-area">
            <StateMachineGraph status={status} />
          </div>
        </div>
      ) : (
        <div className="operator-top-row">
          <DroneInfoCard connected={isConnected} disabled={!status} status={status} onConnect={onConnect} onDisconnect={onDisconnect} />
        </div>
      )}
    </section>
  );
}
