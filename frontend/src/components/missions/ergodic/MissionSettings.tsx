import { COMMAND_MODES, type CommandMode, type Draft, type VehicleLimits } from "../../../features/missions/ergodic/draft";
import { inflationRadius } from "../../../features/missions/ergodic/gmm";
import { NumberField } from "../../ui/NumberField";

const VEHICLE_LABELS: Record<keyof VehicleLimits, string> = {
  radius_m: "Radius (m)",
  clearance_m: "Clearance (m)",
  tracking_allowance_m: "Tracking allowance (m)",
  max_speed_mps: "Max speed (m/s)",
  max_accel_mps2: "Max accel (m/s²)",
  brake_accel_mps2: "Brake accel (m/s²)",
  reaction_time_s: "Reaction time (s)",
  max_vertical_speed_mps: "Max vertical speed, 3D (m/s)"
};

interface MissionSettingsProps {
  draft: Draft;
  readOnly: boolean;
  onEdit: (draft: Draft) => void;
}

/**
 * The mission step's form: id, command mode, duration, ceiling and vehicle limits, with the safety
 * margin they add up to.
 *
 * @param props.onEdit - Receives the edited mission.
 */
export function MissionSettings({ draft, readOnly, onEdit }: MissionSettingsProps) {
  const settings = (changes: Partial<Draft["settings"]>) => onEdit({ ...draft, settings: { ...draft.settings, ...changes } });

  return (
    <>
      <fieldset className="mission-form" disabled={readOnly}>
        <label>
          Mission id
          <input value={draft.settings.missionId} onChange={(event) => settings({ missionId: event.target.value })} />
        </label>
        <label>
          Command mode
          <select value={draft.settings.commandMode} onChange={(event) => settings({ commandMode: event.target.value as CommandMode })}>
            {COMMAND_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </label>
        <NumberField label="Duration (s)" value={draft.settings.durationS} min={1} onChange={(durationS) => settings({ durationS })} />
        <NumberField label="Ceiling (m above takeoff)" value={draft.settings.maxAltitudeM} min={0.5} onChange={(maxAltitudeM) => settings({ maxAltitudeM })} />
      </fieldset>
      <details className="mission-more">
        <summary>Vehicle limits</summary>
        <fieldset className="mission-form" disabled={readOnly}>
          {(Object.keys(VEHICLE_LABELS) as (keyof VehicleLimits)[]).map((key) => (
            <NumberField
              key={key}
              label={VEHICLE_LABELS[key]}
              value={draft.settings.vehicle[key]}
              min={0}
              step={0.05}
              onChange={(value) => settings({ vehicle: { ...draft.settings.vehicle, [key]: value } })}
            />
          ))}
        </fieldset>
      </details>
      <p className="mission-hint">
        Safety margin {inflationRadius(draft.settings.vehicle, draft.settings.commandMode).toFixed(2)} m around every obstacle and boundary.
      </p>
    </>
  );
}
