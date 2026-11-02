import { NavigationControl, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";

import { outline, type Draft } from "../../../features/missions/ergodic/draft";
import { useErgodicDraft, type View } from "../../../features/missions/ergodic/draftStore";
import { toLatLon } from "../../../features/missions/geo";
import { TERRAIN_SOURCE } from "../../../features/missions/mapStyle";
import { cardClearance } from "../../map/cardClearance";

const VIEW_PITCH_DEG = 60;
// MapLibre stops at 60 degrees by default; a CAD-like orbit wants to look closer to the horizon.
const MAX_PITCH_DEG = 80;
const VIEW_EASE_MS = 500;

/**
 * Keeps the map's camera in step with the builder: the 2D or 3D view, framing a new or opened
 * mission, and handing the map back north-up and flat when the builder closes.
 *
 * @param map - The loaded map, or `null` while it loads.
 * @param view - The builder's view.
 * @param anchor - The mission's frame origin, which changes when a mission is opened.
 */
export function useBuilderCamera(map: MapLibreMap | null, view: View, anchor: Draft["anchor"]): void {
  // The 3D view: terrain, free rotation and pitch; 2D goes back to the north-up plan view.
  // Switching terrain moves the camera: MapLibre re-elevates the centre as DEM tiles arrive and
  // rescales the zoom to keep the camera where it was. So the view keeps its centre and zoom
  // across the switch, and only tilts once the terrain has loaded.
  useEffect(() => {
    if (!map) return;
    const camera = { center: map.getCenter(), zoom: map.getZoom() };
    let current = true;
    if (view === "3d") {
      map.setMaxPitch(MAX_PITCH_DEG);
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: 1 });
      map.once("idle", () => {
        if (!current) return;
        map.jumpTo(camera);
        map.easeTo({ pitch: VIEW_PITCH_DEG, duration: VIEW_EASE_MS });
      });
    } else {
      map.setTerrain(null);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.jumpTo({ ...camera, pitch: 0, bearing: 0 });
    }
    return () => {
      current = false;
    };
  }, [map, view]);

  // A navigator in the corner while in 3D: zoom, and a compass that resets north on click and
  // turns and tilts the view on drag (it draws the current pitch).
  useEffect(() => {
    if (!map || view !== "3d") return;
    const navigator = new NavigationControl({ visualizePitch: true });
    // Bottom right: the top right is where the cards float.
    map.addControl(navigator, "bottom-right");
    return () => {
      map.removeControl(navigator);
    };
  }, [map, view]);
  // Leaving the builder hands the map back to Fly north-up and flat.
  useEffect(
    () => () => {
      useErgodicDraft.getState().setView("2d");
      if (!map) return;
      map.setTerrain(null);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.jumpTo({ pitch: 0, bearing: 0 });
      map.setMaxPitch(60);
    },
    [map]
  );

  // A new or opened mission: frame its environment.
  useEffect(() => {
    const { draft: current } = useErgodicDraft.getState();
    if (!map || !current.area) return;
    const corners = outline(current.area).map((point) => toLatLon(point, current.anchor));
    const lats = corners.map(([lat]) => lat);
    const lons = corners.map(([, lon]) => lon);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: cardClearance(map), maxZoom: 20, duration: 0 });
  }, [map, anchor]);
}
