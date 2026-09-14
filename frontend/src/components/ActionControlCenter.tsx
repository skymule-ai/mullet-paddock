import { Home, Pause, PlaneLanding, PlaneTakeoff, Play, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";

import type { ActionAvailability, DroneCommand, DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";

interface ActionControlCenterProps {
  status: DroneStatus | null;
  onCommand: (command: DroneCommand) => void;
}

interface CommandButton {
  command: DroneCommand;
  label: string;
  icon: ReactNode;
  enabled: (availability: ActionAvailability) => boolean;
  className?: string;
}

const BUTTONS: CommandButton[] = [
  { command: "takeoff", label: "Takeoff", icon: <PlaneTakeoff size={17} />, enabled: (a) => a.canTakeoff },
  { command: "start_mission", label: "Start mission", icon: <Play size={17} />, enabled: (a) => a.canStartMission },
  { command: "hold", label: "Hold", icon: <Pause size={17} />, enabled: (a) => a.canHold },
  { command: "return_home", label: "Return home", icon: <Home size={17} />, enabled: (a) => a.canReturnHome },
  // The only land command: whatever the drone is doing, this brings it down.
  { command: "land", label: "Land", icon: <PlaneLanding size={17} />, enabled: (a) => a.canLand, className: "emergency" }
];

export function ActionControlCenter({ status, onCommand }: ActionControlCenterProps) {
  const availability = getActionAvailability(status);
  const disabledReason = availability.blockedReason ?? `Not available in ${status?.state ?? "this state"}`;

  return (
    <section className="panel action-control-center" aria-label="Action control center">
      <div className="panel-heading">
        <ShieldAlert size={18} />
        <h2>Action Control Center</h2>
      </div>

      <div className="action-grid">
        {BUTTONS.map(({ command, label, icon, enabled, className }) => {
          const disabled = !enabled(availability);
          return (
            <button
              key={command}
              className={`action-button control-action ${className ?? ""}`}
              disabled={disabled}
              onClick={() => onCommand(command)}
              title={disabled ? disabledReason : label}
              aria-label={disabled ? `${label} disabled. ${disabledReason}` : label}
              type="button"
            >
              {icon}
              {label}
            </button>
          );
        })}
      </div>
    </section>
  );
}
