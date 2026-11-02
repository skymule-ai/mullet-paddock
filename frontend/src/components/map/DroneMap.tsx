import "maplibre-gl/dist/maplibre-gl.css";

import { type GeoJSONSource, LngLatBounds, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { useDroneStore } from "../../features/drones/droneStore";
import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatDms } from "../../features/drones/droneUtils";
import { DRONE } from "../../features/missions/mapTheme";
import { mapStyle } from "../../features/missions/mapStyle";
import { cardClearance } from "./cardClearance";

const TRAIL_LAYER = "drone-trails";
// Plain arrowhead, tip up (north); each marker rotates it by the drone's heading.
const ARROW_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 3 L19 21 L5 21 Z" /></svg>';

type PositionedDrone = DroneStatus & { lat: number; lon: number };

interface DroneMarker {
  marker: Marker;
  element: HTMLButtonElement;
  arrow: HTMLElement;
  label: HTMLElement;
}

function hasPosition(drone: DroneStatus): drone is PositionedDrone {
  return drone.global_position_valid && drone.lat !== null && drone.lon !== null;
}

function createDroneMarker(id: string, onSelect: () => void): DroneMarker {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "drone-marker";
  element.setAttribute("aria-label", `Select ${id}`);
  const arrow = document.createElement("span");
  arrow.className = "drone-marker-arrow";
  arrow.innerHTML = ARROW_SVG;
  const label = document.createElement("span");
  label.className = "drone-marker-label";
  element.append(arrow, label);
  // Selecting from the map is the hook for the future drone detail box.
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    onSelect();
  });
  return { marker: new Marker({ element }), element, arrow, label };
}

/**
 * The fleet map. Fly uses it as is; the mission builder draws on it through `onReady`.
 *
 * @param props.onReady - Receives the map once its style has loaded.
 */
export function DroneMap({ onReady }: { onReady?: (map: MapLibreMap) => void }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new MapLibreMap({
      container,
      style: mapStyle(),
      center: [0, 20],
      zoom: 1.5,
      // North-up by default; the mission builder's 3D view enables rotation and pitch.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false
    });
    map.touchZoomRotate.disableRotation();

    const markers = new Map<string, DroneMarker>();
    let frame = 0;
    let fitted = false;

    // Telemetry never re-renders React: store changes are batched into one animation frame that
    // moves the markers and redraws the trails.
    const render = () => {
      frame = 0;
      const { drones, trails, selectedDroneId } = useDroneStore.getState();
      for (const [id, entry] of markers) {
        const drone = drones[id];
        if (!drone || !hasPosition(drone)) {
          entry.marker.remove();
          markers.delete(id);
        }
      }
      for (const drone of Object.values(drones)) {
        if (!hasPosition(drone)) continue;
        let entry = markers.get(drone.id);
        if (!entry) {
          const id = drone.id;
          entry = createDroneMarker(id, () => useDroneStore.getState().selectDrone(id));
          entry.marker.setLngLat([drone.lon, drone.lat]).addTo(map);
          markers.set(id, entry);
        }
        entry.marker.setLngLat([drone.lon, drone.lat]);
        // Coordinates on the selected drone only: a tight fleet's labels would cover each other.
        entry.label.textContent = drone.id === selectedDroneId ? `${drone.id} | ${formatDms(drone.lat, drone.lon)}` : drone.id;
        entry.arrow.style.transform = `rotate(${((drone.yaw ?? 0) * 180) / Math.PI - map.getBearing()}deg)`;
        entry.element.classList.toggle("drone-marker-selected", drone.id === selectedDroneId);
        entry.element.style.setProperty("--drone-color", drone.id === selectedDroneId ? DRONE.selected : DRONE.idle);
      }
      map.getSource<GeoJSONSource>(TRAIL_LAYER)?.setData({
        type: "FeatureCollection",
        features: Object.entries(trails)
          .filter(([, trail]) => trail.length > 1)
          // Features draw in order: the selected trail goes last, above the others.
          .sort(([a], [b]) => Number(a === selectedDroneId) - Number(b === selectedDroneId))
          .map(([id, trail]) => ({
            type: "Feature",
            properties: { color: id === selectedDroneId ? DRONE.selected : DRONE.idle },
            geometry: { type: "LineString", coordinates: trail }
          }))
      });
      if (!fitted && markers.size > 0) {
        fitted = true;
        const bounds = new LngLatBounds();
        for (const { marker } of markers.values()) bounds.extend(marker.getLngLat());
        // Zoom 17 keeps streets in view around a tight fleet; closer, the first view can be a blank patch.
        map.fitBounds(bounds, { padding: cardClearance(map), maxZoom: 17, duration: 0 });
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    // The style, not every tile: on a slow field link the builder must not wait for the basemap.
    map.once("style.load", () => {
      map.addSource(TRAIL_LAYER, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      // A dark edge under the line, as on the arrows: without it gray vanishes over satellite pavement.
      map.addLayer({
        id: `${TRAIL_LAYER}-edge`,
        type: "line",
        source: TRAIL_LAYER,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#000000", "line-width": 4, "line-opacity": 0.6 }
      });
      map.addLayer({
        id: TRAIL_LAYER,
        type: "line",
        source: TRAIL_LAYER,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 2 }
      });
      schedule();
      onReadyRef.current?.(map);
    });
    // A rotated map turns the heading arrows with it.
    map.on("rotate", schedule);
    const unsubscribe = useDroneStore.subscribe(schedule);
    schedule();

    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      map.remove();
    };
  }, []);

  return <div ref={containerRef} className="drone-map" aria-label="Drone map" />;
}
