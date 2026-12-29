import { Box, LocateFixed, Map as MapIcon, Satellite } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";

import type { Page } from "../../app/routes";
import { useDroneStore } from "../../features/drones/droneStore";
import { useBuilderStore } from "../../features/missions/builderStore";
import { useErgodicDraft } from "../../features/missions/ergodic/draftStore";
import { SATELLITE_LAYER } from "../../features/missions/mapStyle";
import { fitFleet, hasPosition } from "../map/fitFleet";
import { IconButton } from "../ui/IconButton";

const CENTRE_MS = 600;

/**
 * Controls of the map itself: back to the drones and satellite imagery on every page, and the 2D/3D
 * view while a builder is open.
 *
 * @param props.map - The loaded map, or `null` while it loads.
 * @param props.page - The page showing.
 */
export function MapTools({ map, page }: { map: MapLibreMap | null; page: Page }) {
  const [satellite, setSatellite] = useState(false);
  const anyPosition = useDroneStore((state) => Object.values(state.drones).some(hasPosition));
  const builderOpen = useBuilderStore((state) => state.framework !== null) && page === "plan";
  const view = useErgodicDraft((state) => state.view);
  const setView = useErgodicDraft((state) => state.setView);

  useEffect(() => {
    if (map?.getLayer(SATELLITE_LAYER)) map.setLayoutProperty(SATELLITE_LAYER, "visibility", satellite ? "visible" : "none");
  }, [map, satellite]);

  return (
    <div className="map-tools" role="toolbar" aria-label="Map tools">
      {builderOpen && (
        <IconButton label={view === "3d" ? "2D view" : "3D view"} onClick={() => setView(view === "3d" ? "2d" : "3d")} pressed={view === "3d"}>
          {view === "3d" ? <MapIcon size={16} /> : <Box size={16} />}
        </IconButton>
      )}
      <IconButton label="Centre on the drones" onClick={() => map && fitFleet(map, Object.values(useDroneStore.getState().drones), CENTRE_MS)} disabled={!map || !anyPosition}>
        <LocateFixed size={16} />
      </IconButton>
      <IconButton label="Satellite imagery (online only)" onClick={() => setSatellite(!satellite)} pressed={satellite}>
        <Satellite size={16} />
      </IconButton>
    </div>
  );
}
