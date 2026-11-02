import { Satellite } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";

import { SATELLITE_LAYER } from "../../features/missions/mapStyle";
import { IconButton } from "../ui/IconButton";

/**
 * Map controls that apply on every page.
 *
 * @param props.map - The loaded map, or `null` while it loads.
 */
export function MapTools({ map }: { map: MapLibreMap | null }) {
  const [satellite, setSatellite] = useState(false);

  useEffect(() => {
    if (map?.getLayer(SATELLITE_LAYER)) map.setLayoutProperty(SATELLITE_LAYER, "visibility", satellite ? "visible" : "none");
  }, [map, satellite]);

  return (
    <div className="map-tools" role="toolbar" aria-label="Map tools">
      <IconButton label="Satellite imagery (online only)" onClick={() => setSatellite(!satellite)} pressed={satellite}>
        <Satellite size={16} />
      </IconButton>
    </div>
  );
}
