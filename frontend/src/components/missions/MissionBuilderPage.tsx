import { ArrowLeft, Route } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMemo, useState } from "react";

import { useDroneStore } from "../../features/drones/droneStore";
import type { DroneStatus, StoredMission } from "../../features/drones/droneTypes";
import { startNewDraft, useErgodicDraft } from "../../features/missions/ergodic/draftStore";
import { fromSpec } from "../../features/missions/ergodic/spec";
import type { FrameworkEntry } from "../../features/missions/frameworks";
import type { LatLon } from "../../features/missions/geo";
import { DroneMap } from "../DroneMap";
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
 * The Mission Builder page: the map with a floating panel that picks a drone and a framework,
 * then hosts that framework's builder. Single robot for now.
 */
export function MissionBuilderPage() {
  const drones = useDroneStore((state) => state.drones);
  const selectedDroneId = useDroneStore((state) => state.selectedDroneId);
  const [droneId, setDroneId] = useState<string | null>(selectedDroneId);
  const [framework, setFramework] = useState<FrameworkEntry | null>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const droneList = useMemo(() => Object.values(drones).sort((a, b) => a.id.localeCompare(b.id)), [drones]);
  const drone = droneId ? drones[droneId] ?? null : null;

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
    <main className="mission-builder">
      <DroneMap onReady={setMap} />
      <aside className="panel mission-builder-panel" aria-label="Mission builder">
        {framework?.framework === "ergodic" ? (
          <ErgodicBuilder map={map} drone={drone} onBack={() => setFramework(null)} />
        ) : (
          <>
            <a className="mission-builder-back" href="#/">
              <ArrowLeft size={16} />
              Dashboard
            </a>
            <div className="panel-heading">
              <Route size={18} />
              <h2>Mission Builder</h2>
            </div>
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
          </>
        )}
      </aside>
    </main>
  );
}
