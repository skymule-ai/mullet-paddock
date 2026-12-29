import { ChevronRight, Copy, Eye, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";

import { gatewayClient } from "../../api/client";
import { droneColor } from "../../features/drones/droneColor";
import type { DroneStatus, StoredMission } from "../../features/drones/droneTypes";
import { FRAMEWORKS, frameworkAvailability, type FrameworkEntry } from "../../features/missions/frameworks";

/** How a stored mission is opened from the library. */
export type StoredAction = "inspect" | "copy";

interface DroneFrameworkPanelProps {
  drones: DroneStatus[];
  /** The target drone, or `null` for offline building. */
  drone: DroneStatus | null;
  onSelectDrone: (id: string | null) => void;
  onOpenFramework: (entry: FrameworkEntry) => void;
  onOpenStored: (entry: FrameworkEntry, mission: StoredMission, action: StoredAction) => void;
}

/**
 * The builder's first floating panel: pick a drone (or build offline), then one of its frameworks.
 * A framework the drone does not run, or runs at another spec schema, is greyed out and says why.
 */
export function DroneFrameworkPanel({ drones, drone, onSelectDrone, onOpenFramework, onOpenStored }: DroneFrameworkPanelProps) {
  return (
    <>
      <section className="mission-builder-section" aria-label="Target drone">
        <span className="eyebrow">Drone</span>
        <div className="mission-choice-list">
          {drones.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className={`mission-choice ${drone?.id === candidate.id ? "selected" : ""}`}
              aria-pressed={drone?.id === candidate.id}
              onClick={() => onSelectDrone(candidate.id)}
            >
              <span style={{ color: droneColor(candidate.id) }}>{candidate.id}</span>
              <small>{candidate.state}</small>
            </button>
          ))}
          <button
            type="button"
            className={`mission-choice ${drone === null ? "selected" : ""}`}
            aria-pressed={drone === null}
            onClick={() => onSelectDrone(null)}
          >
            <span>Offline (no drone)</span>
          </button>
        </div>
      </section>
      <section className="mission-builder-section" aria-label="Mission frameworks">
        <span className="eyebrow">Frameworks{drone ? ` on ${drone.id}` : ""}</span>
        {FRAMEWORKS.map((entry) => {
          const availability = frameworkAvailability(entry, drone);
          return (
            <div key={entry.framework} className="mission-framework">
              <button
                type="button"
                className="mission-choice"
                disabled={!availability.available}
                title={availability.available ? `Build a ${entry.schema} mission` : availability.reason}
                onClick={() => onOpenFramework(entry)}
              >
                <span>{entry.label}</span>
                <small>{entry.schema}</small>
                <ChevronRight size={15} />
              </button>
              {!availability.available && <p className="mission-hint">{availability.reason}</p>}
              {availability.available && drone && <StoredMissions drone={drone} entry={entry} onOpen={onOpenStored} />}
            </div>
          );
        })}
      </section>
    </>
  );
}

function StoredMissions({ drone, entry, onOpen }: { drone: DroneStatus; entry: FrameworkEntry; onOpen: DroneFrameworkPanelProps["onOpenStored"] }) {
  const [missions, setMissions] = useState<StoredMission[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const hasLibrary = Boolean(drone.missions?.find((mission) => mission.framework === entry.framework)?.list_service_path);

  useEffect(() => {
    if (!hasLibrary) return;
    let current = true;
    gatewayClient
      .storedMissions(drone.id, entry.framework)
      .then((stored) => current && setMissions(stored))
      .catch((error) => current && setMessage(String(error instanceof Error ? error.message : error)));
    return () => {
      current = false;
    };
  }, [drone.id, entry.framework, hasLibrary]);

  const reload = async (mission: StoredMission) => {
    setMessage("Loading…");
    try {
      const response = await gatewayClient.loadMission(drone.id, entry.framework, mission.spec);
      setMessage(response.message);
    } catch (error) {
      setMessage(String(error instanceof Error ? error.message : error));
    }
  };

  if (!hasLibrary) return null;
  return (
    <details className="mission-library">
      <summary>Previous missions{missions ? ` (${missions.length})` : ""}</summary>
      {missions?.length === 0 && <p className="mission-hint">No missions stored on {drone.id} yet</p>}
      <ul>
        {missions?.map((mission) => (
          <li key={mission.name}>
            <span title={mission.name}>{String(mission.spec.mission_id ?? mission.name)}</span>
            <small>{mission.name.slice(0, 15).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2}).*/, "$1-$2-$3 $4:$5")}</small>
            <span className="mission-library-actions">
              <button type="button" title="Inspect" aria-label={`Inspect ${mission.name}`} onClick={() => onOpen(entry, mission, "inspect")}>
                <Eye size={14} />
              </button>
              <button type="button" title="Edit a copy" aria-label={`Edit a copy of ${mission.name}`} onClick={() => onOpen(entry, mission, "copy")}>
                <Copy size={14} />
              </button>
              <button type="button" title="Load again on the drone" aria-label={`Reload ${mission.name}`} onClick={() => void reload(mission)}>
                <RotateCcw size={14} />
              </button>
            </span>
          </li>
        ))}
      </ul>
      {message && <p className="mission-hint">{message}</p>}
    </details>
  );
}
