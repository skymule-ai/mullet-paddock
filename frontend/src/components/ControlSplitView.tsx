import type { DroneCommand, DroneEvent, DroneStatus } from "../features/drones/droneTypes";
import { NavigationCanvas } from "./NavigationCanvas";
import { OperatorCanvas } from "./OperatorCanvas";

interface ControlSplitViewProps {
  events: DroneEvent[];
  selectedDroneId: string | null;
  status: DroneStatus | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onCommand: (command: DroneCommand) => void | Promise<unknown>;
}

export function ControlSplitView({ events, selectedDroneId, status, onConnect, onDisconnect, onCommand }: ControlSplitViewProps) {
  return (
    <div className="control-split-view">
      <OperatorCanvas
        events={events}
        selectedDroneId={selectedDroneId}
        status={status}
        onCommand={onCommand}
        onConnect={onConnect}
        onDisconnect={onDisconnect}
      />
      <NavigationCanvas status={status} />
    </div>
  );
}
