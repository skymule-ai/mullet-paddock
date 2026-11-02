import { useState } from "react";

import { ROUTES } from "../../app/routes";
import type { ActionAvailability, DroneCommand, DroneStatus } from "../../features/drones/droneTypes";
import { getActionAvailability } from "../../features/drones/droneUtils";
import { getPossibleNextItems, recommendedCommand } from "../../features/drones/stateMachine";
import { Card } from "../ui/Card";

interface CommandPanelProps {
  status: DroneStatus | null;
  // May return the request, so the record toggle can stay disabled until the drone answers.
  onCommand: (command: DroneCommand) => void | Promise<unknown>;
}

interface CommandButton {
  command: DroneCommand;
  label: string;
  enabled: (availability: ActionAvailability) => boolean;
  className?: string;
}

const BUTTONS: CommandButton[] = [
  { command: "takeoff", label: "Takeoff", enabled: (a) => a.canTakeoff },
  { command: "start_mission", label: "Start mission", enabled: (a) => a.canStartMission },
  { command: "hold", label: "Hold", enabled: (a) => a.canHold },
  { command: "return_home", label: "Return home", enabled: (a) => a.canReturnHome },
  // The only land command: whatever the drone is doing, this brings it down.
  { command: "land", label: "Land", enabled: (a) => a.canLand, className: "btn-danger command-land" }
];

export function CommandPanel({ status, onCommand }: CommandPanelProps) {
  const availability = getActionAvailability(status);
  const disabledReason = availability.blockedReason ?? `Not available in ${status?.state ?? "this state"}`;
  const items = getPossibleNextItems(status, availability);
  const notes = items.filter((item) => item.kind !== "command");
  const recommended = recommendedCommand(status, availability);
  const recorder = status?.recorder ?? null;

  return (
    <Card title="Commands" className="command-panel">
      {/* Above the buttons and growing upward: what is written here must never move a button under
          the operator's finger. Tooltips do not reach gloves or a touch screen, so reasons are text. */}
      {notes.length > 0 && (
        <ul className="command-notes" aria-label="Command status">
          {notes.map((note) => (
            <li key={note.label} data-kind={note.kind}>
              <strong>{note.label}</strong>
              <span>{note.detail}</span>
              {note.needsPlan && <a href={ROUTES.plan}>Plan a mission →</a>}
            </li>
          ))}
        </ul>
      )}
      {recorder && <p className="recorder-line">{recorderLine(recorder)}</p>}

      <div className="command-grid">
        {BUTTONS.map(({ command, label, enabled, className }) => {
          const disabled = !enabled(availability);
          const isRecommended = command === recommended;
          const detail = items.find((item) => item.label === label)?.detail ?? label;
          return (
            <button
              key={command}
              className={`btn btn-command ${className ?? ""} ${isRecommended ? "btn-primary" : ""}`}
              disabled={disabled}
              onClick={() => onCommand(command)}
              title={disabled ? disabledReason : detail}
              aria-description={isRecommended ? "Recommended next" : undefined}
              aria-label={disabled ? `${label} disabled. ${disabledReason}` : label}
              type="button"
            >
              {label}
            </button>
          );
        })}
      </div>

      <RecordToggle status={status} availability={availability} onCommand={onCommand} />
    </Card>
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
  onCommand: CommandPanelProps["onCommand"];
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
    <button
      className={`btn ${recording ? "btn-recording" : ""}`}
      disabled={disabled}
      onClick={toggle}
      title={disabled ? reason : label}
      aria-label={disabled ? `${label} disabled. ${reason}` : label}
      type="button"
    >
      {label}
    </button>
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
