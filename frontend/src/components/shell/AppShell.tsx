import type { Map as MapLibreMap } from "maplibre-gl";
import { useState, useSyncExternalStore } from "react";

import { pageFromHash } from "../../app/routes";
import { useGatewayLink } from "../../features/drones/useGatewayLink";
import { FlyPage } from "../fly/FlyPage";
import { DroneMap } from "../map/DroneMap";
import { MissionBuilderPage } from "../missions/MissionBuilderPage";
import { MapTools } from "./MapTools";
import { NavRail } from "./NavRail";
import { StatusStrip } from "./StatusStrip";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * The frame around every page: status strip, nav rail and one map behind the page's cards. The map
 * lives here so the camera, markers and trails survive switching pages.
 */
export function AppShell() {
  const page = pageFromHash(useSyncExternalStore(subscribeToHash, () => window.location.hash));
  const gatewayOnline = useGatewayLink();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [logOpen, setLogOpen] = useState(true);

  return (
    <div className="shell" data-page={page}>
      <StatusStrip gatewayOnline={gatewayOnline} />
      <NavRail page={page} logOpen={logOpen} onToggleLog={() => setLogOpen(!logOpen)} gatewayOnline={gatewayOnline} />
      <main className="stage">
        <DroneMap onReady={setMap} />
        <MapTools map={map} page={page} />
        {page === "plan" ? <MissionBuilderPage map={map} /> : <FlyPage logOpen={logOpen} />}
      </main>
    </div>
  );
}
