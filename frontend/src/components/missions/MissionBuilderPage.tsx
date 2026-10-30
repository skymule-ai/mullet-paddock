import type { Map as MapLibreMap } from "maplibre-gl";
import { useMemo, useState } from "react";

import { useDroneStore } from "../../features/drones/droneStore";
import type { DroneStatus, StoredMission } from "../../features/drones/droneTypes";
import { useBuilderStore } from "../../features/missions/builderStore";
import { startNewDraft, useErgodicDraft } from "../../features/missions/ergodic/draftStore";
import { fromSpec } from "../../features/missions/ergodic/spec";
import type { FrameworkEntry } from "../../features/missions/frameworks";
import type { LatLon } from "../../features/missions/geo";
import { DroneFrameworkPanel, type StoredAction } from "./DroneFrameworkPanel";
import { ErgodicBuilder } from "./ergodic/ErgodicBuilder";

/**
 * Where a new mission's local frame starts: the drone, or the map centre when building offline.
 *
 * @param drone - The target drone, if any.
 * @param map - The map, if loaded.
 * @returns `[lat, lon]`.
 */
function anchorFor(drone: DroneStatus | null, map: MapLibreMap | null): LatLon {
  if (drone?.global_position_valid && drone.lat !== null && drone.lon !== null) return [drone.lat, drone.lon];
  const center = map?.getCenter();
  return center ? [center.lat, center.lng] : [0, 0];
}

/**
 * The Mission Builder page: a floating panel that picks a drone and a framework, then hosts that
 * framework's builder on the shell's map. Single robot for now.
 *
 * @param props.map - The loaded map, or `null` while it loads.
 */
export function MissionBuilderPage({ map }: { map: MapLibreMap | null }) {
  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const { framework, droneId, setFramework, setDroneId } = useBuilderStore();
  const [error, setError] = useState<string | null>(null);
  const droneList = useMemo(() => Object.values(drones).sort((a, b) => a.id.localeCompare(b.id)), [drones]);
  const targetId = droneId === undefined ? selectedDroneId : droneId;
  const drone = targetId ? drones[targetId] ?? null : null;

  const openFramework = (entry: FrameworkEntry) => {
    const { draft } = useErgodicDraft.getState();
    // Keep a mission in progress across trips back to the picker; start fresh otherwise.
    if (!draft.area && draft.obstacles.length === 0 && draft.blobs.length === 0) startNewDraft(anchorFor(drone, map));
    setError(null);
    setFramework(entry);
  };

  const openStored = (entry: FrameworkEntry, mission: StoredMission, action: StoredAction) => {
    try {
      const draft = fromSpec(mission.spec);
      if (action === "copy") draft.settings.missionId = `${draft.settings.missionId}-copy`;
      useErgodicDraft.getState().reset(draft, action === "inspect");
      setError(null);
      setFramework(entry);
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : String(exception));
    }
  };

  return (
    <div className="mission-builder">
      {framework?.framework === "ergodic" ? (
        <ErgodicBuilder map={map} drone={drone} onBack={() => setFramework(null)} />
      ) : (
        <aside className="card mission-builder-panel" aria-label="Mission builder">
          <h2 className="card-title">Mission Builder</h2>
          <DroneFrameworkPanel
            drones={droneList}
            drone={drone}
            onSelectDrone={setDroneId}
            onOpenFramework={openFramework}
            onOpenStored={openStored}
          />
          {error && (
            <p className="mission-result fail" role="status">
              {error}
            </p>
          )}
        </aside>
      )}
    </div>
  );
}
