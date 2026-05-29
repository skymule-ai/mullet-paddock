import type { DroneEvent, DroneStatus } from "../features/drones/droneTypes";
import { NavigationCanvas } from "./NavigationCanvas";
import { OperatorCanvas } from "./OperatorCanvas";

interface ControlSplitViewProps {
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

export function ControlSplitView({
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
}: ControlSplitViewProps) {
  return (
    <div className="control-split-view">
      <OperatorCanvas
        events={events}
        selectedDroneId={selectedDroneId}
        status={status}
        onCancel={onCancel}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
        onDisableOffboard={onDisableOffboard}
        onEnableOffboard={onEnableOffboard}
        onLand={onLand}
        onTakeoff={onTakeoff}
      />
      <NavigationCanvas status={status} />
    </div>
  );
}
