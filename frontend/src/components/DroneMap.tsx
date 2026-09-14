import "maplibre-gl/dist/maplibre-gl.css";

import { type GeoJSONSource, LngLatBounds, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { useDroneStore } from "../features/drones/droneStore";
import type { DroneStatus } from "../features/drones/droneTypes";

// Raster basemap. Point these at satellite imagery or an offline tile server for field work; the
// attribution must follow the tile provider.
const TILE_URL = import.meta.env.VITE_MAP_TILE_URL ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ?? "© OpenStreetMap contributors";
const DRONE_COLORS = ["#2563eb", "#db2777", "#16a34a", "#ea580c", "#7c3aed", "#0891b2"];
const TRAIL_LAYER = "drone-trails";
// Navigation pointer, tip up (north); each marker rotates it by the drone's heading.
const ARROW_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 2 L20 21 L12 16.5 L4 21 Z" /></svg>';

type PositionedDrone = DroneStatus & { lat: number; lon: number };

interface DroneMarker {
  marker: Marker;
  element: HTMLButtonElement;
  arrow: HTMLElement;
}

// Stable per drone id, so a drone keeps its colour when others join or leave.
export function droneColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return DRONE_COLORS[Math.abs(hash) % DRONE_COLORS.length];
}

function hasPosition(drone: DroneStatus): drone is PositionedDrone {
  return drone.global_position_valid && drone.lat !== null && drone.lon !== null;
}

function createDroneMarker(id: string, onSelect: () => void): DroneMarker {
  const element = document.createElement("button");
  element.type = "button";
  element.className = "drone-marker";
  element.style.setProperty("--drone-color", droneColor(id));
  element.setAttribute("aria-label", `Select ${id}`);
  const arrow = document.createElement("span");
  arrow.className = "drone-marker-arrow";
  arrow.innerHTML = ARROW_SVG;
  const label = document.createElement("span");
  label.className = "drone-marker-label";
  label.textContent = id;
  element.append(arrow, label);
  // Selecting from the map is the hook for the future drone detail box.
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    onSelect();
  });
  return { marker: new Marker({ element }), element, arrow };
}

export function DroneMap() {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const map = new MapLibreMap({
      container,
      style: {
        version: 8,
        sources: { basemap: { type: "raster", tiles: [TILE_URL], tileSize: 256, maxzoom: 19, attribution: TILE_ATTRIBUTION } },
        layers: [{ id: "basemap", type: "raster", source: "basemap" }]
      },
      center: [0, 20],
      zoom: 1.5,
      // North-up only, so a marker's rotation is just the drone's heading.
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
        entry.arrow.style.transform = `rotate(${((drone.yaw ?? 0) * 180) / Math.PI}deg)`;
        entry.element.classList.toggle("drone-marker-selected", drone.id === selectedDroneId);
      }
      map.getSource<GeoJSONSource>(TRAIL_LAYER)?.setData({
        type: "FeatureCollection",
        features: Object.entries(trails)
          .filter(([, trail]) => trail.length > 1)
          .map(([id, trail]) => ({
            type: "Feature",
            properties: { color: droneColor(id) },
            geometry: { type: "LineString", coordinates: trail }
          }))
      });
      if (!fitted && markers.size > 0) {
        fitted = true;
        const bounds = new LngLatBounds();
        for (const { marker } of markers.values()) bounds.extend(marker.getLngLat());
        // Zoom 17 keeps streets in view around a tight fleet; closer, the first view can be a blank patch.
        map.fitBounds(bounds, { padding: 80, maxZoom: 17, duration: 0 });
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    map.on("load", () => {
      map.addSource(TRAIL_LAYER, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: TRAIL_LAYER,
        type: "line",
        source: TRAIL_LAYER,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 3, "line-opacity": 0.75 }
      });
      schedule();
    });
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
