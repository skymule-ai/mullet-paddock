import { Circle, Home, Pause, PlaneLanding, PlaneTakeoff, Play, ShieldAlert, Square } from "lucide-react";
import { useState, type ReactNode } from "react";

import type { ActionAvailability, DroneCommand, DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";

interface ActionControlCenterProps {
  status: DroneStatus | null;
  // May return the request, so the record toggle can stay disabled until the drone answers.
  onCommand: (command: DroneCommand) => void | Promise<unknown>;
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

      <RecordToggle status={status} availability={availability} onCommand={onCommand} />
    </section>
  );
}

// Start and stop follow the drone's own recorder state, so a reload or a second browser shows
// the truth; while a request is out the toggle is off, so a double click sends one command.
function RecordToggle({
  status,
  availability,
  onCommand
}: {
  status: DroneStatus | null;
  availability: ActionAvailability;
  onCommand: ActionControlCenterProps["onCommand"];
}) {
  const [pending, setPending] = useState(false);
  const recorder = status?.recorder ?? null;
  const { canRecord, recording } = availability;
  const label = recording ? "Stop recording" : "Record";
  const reason = availability.blockedReason ?? (recorder ? "Waiting for the drone" : "No flight recorder on this drone");
  const disabled = !canRecord || pending;

  function toggle() {
    setPending(true);
    void Promise.resolve(onCommand(recording ? "stop_recording" : "start_recording")).finally(() => setPending(false));
  }

  return (
    <div className="record-toggle">
      <button
        className={`action-button control-action ${recording ? "recording" : ""}`}
        disabled={disabled}
        onClick={toggle}
        title={disabled ? reason : label}
        aria-label={disabled ? `${label} disabled. ${reason}` : label}
        type="button"
      >
        {recording ? <Square size={15} /> : <Circle size={15} />}
        {label}
      </button>
      {recorder && <p className="recorder-line">{recorderLine(recorder)}</p>}
    </div>
  );
}

function recorderLine(recorder: NonNullable<DroneStatus["recorder"]>): string {
  if (!recorder.recording) {
    if (recorder.detail === "idle") return "Recorder ready";
    return recorder.path ? `${recorder.detail} · ${recorder.path}` : recorder.detail;
  }
  const missions = recorder.missions.filter(Boolean);
  const flown = missions.length ? ` · ${missions.join(", ")}` : " · waiting for a mission";
  return `REC ${recorder.run} · ${Math.round(recorder.seconds)} s · ${recorder.samples} samples${flown}`;
}
