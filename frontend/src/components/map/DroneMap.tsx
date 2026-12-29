import "maplibre-gl/dist/maplibre-gl.css";

import { type GeoJSONSource, LngLatBounds, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { droneColor } from "../../features/drones/droneColor";
import { useDroneStore } from "../../features/drones/droneStore";
import type { DroneStatus } from "../../features/drones/droneTypes";
import { formatDms } from "../../features/drones/droneUtils";
import { mapStyle } from "../../features/missions/mapStyle";
import { cardClearance } from "./cardClearance";
import { placeLabels, type Placement } from "./placeLabels";

const TRAIL_LAYER = "drone-trails";
// The dot's hit area; styles/map.css draws the 10px dot inside it.
const DOT_PX = 24;
// Plain arrowhead, tip up (north); each marker rotates it by the drone's heading.
const ARROW_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 3 L19 21 L5 21 Z" /></svg>';

type PositionedDrone = DroneStatus & { lat: number; lon: number };

interface DroneMarker {
  marker: Marker;
  element: HTMLElement;
  arrow: HTMLButtonElement;
  lead: HTMLElement;
  tag: HTMLButtonElement;
  open: boolean;
  /** The dot's or open label's size; `chars` is the text length it was measured at. */
  size: { width: number; height: number; chars: number };
}

function hasPosition(drone: DroneStatus): drone is PositionedDrone {
  return drone.global_position_valid && drone.lat !== null && drone.lon !== null;
}

function markerButton(className: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

function createDroneMarker(id: string, onSelect: () => void, onToggle: () => void): DroneMarker {
  const element = document.createElement("div");
  element.className = "drone-marker";
  element.style.setProperty("--drone-color", droneColor(id));
  const lead = document.createElement("span");
  lead.className = "drone-marker-lead";
  // Selecting from the map is the hook for the future drone detail box.
  const arrow = markerButton("drone-marker-arrow", onSelect);
  arrow.setAttribute("aria-label", `Select ${id}`);
  arrow.innerHTML = ARROW_SVG;
  const tag = markerButton("drone-marker-tag", onToggle);
  element.append(lead, arrow, tag);
  return { marker: new Marker({ element }), element, arrow, lead, tag, open: false, size: { width: DOT_PX, height: DOT_PX, chars: 0 } };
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
      attributionControl: { compact: true },
      // North-up by default; the mission builder's 3D view enables rotation and pitch.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false
    });
    map.touchZoomRotate.disableRotation();
    // The credits the map's makers ask for stay one press away, behind the "i". MapLibre opens them at
    // first unless they are already marked as compact.
    container.querySelector(".maplibregl-ctrl-attrib")?.classList.add("maplibregl-compact");

    const markers = new Map<string, DroneMarker>();
    let placements = new Map<string, Placement>();
    let frame = 0;
    // Every drone that has had a position, to frame the fleet again when a further one arrives.
    const seen = new Set<string>();
    let fitting = false;
    let movedSince = false;
    let drawnTrails: unknown = null;
    let drawnSelection: string | null = null;

    // Dots and labels move aside for each other in screen pixels, so this follows the camera too.
    const placeTags = () => {
      // Every size is read before any position is written, so the browser lays out once.
      const boxes = [...markers].map(([id, entry]) => {
        const chars = entry.tag.textContent?.length ?? 0;
        if (!entry.open) entry.size = { width: DOT_PX, height: DOT_PX, chars: 0 };
        else if (entry.size.chars !== chars) entry.size = { width: entry.tag.offsetWidth || DOT_PX, height: entry.tag.offsetHeight || DOT_PX, chars };
        const { x, y } = map.project(entry.marker.getLngLat());
        return { id, x, y, width: entry.size.width, height: entry.size.height };
      });
      placements = placeLabels(boxes, placements);
      for (const { id, width, height } of boxes) {
        const { tag, lead } = markers.get(id)!;
        const { dx, dy, away } = placements.get(id)!;
        tag.style.transform = `translate(${Math.round(dx - width / 2)}px, ${Math.round(dy - height / 2)}px)`;
        // The line ends at the box's point nearest the arrow.
        const x = Math.max(dx - width / 2, Math.min(0, dx + width / 2));
        const y = Math.max(dy - height / 2, Math.min(0, dy + height / 2));
        lead.style.width = away ? `${Math.hypot(x, y)}px` : "0px";
        lead.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
      }
    };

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
      let further = false;
      for (const drone of Object.values(drones)) {
        if (!hasPosition(drone)) continue;
        let entry = markers.get(drone.id);
        if (!entry) {
          const id = drone.id;
          const created = createDroneMarker(
            id,
            () => useDroneStore.getState().selectDrone(id),
            () => {
              created.open = !created.open;
              schedule();
            }
          );
          entry = created;
          entry.marker.setLngLat([drone.lon, drone.lat]).addTo(map);
          markers.set(id, entry);
          further ||= !seen.has(id);
          seen.add(id);
        }
        entry.marker.setLngLat([drone.lon, drone.lat]);
        const text = entry.open ? `${drone.id} | ${formatDms(drone.lat, drone.lon)}` : "";
        if (entry.tag.textContent !== text) entry.tag.textContent = text;
        entry.tag.setAttribute("aria-expanded", String(entry.open));
        if (entry.open) entry.tag.removeAttribute("aria-label");
        else entry.tag.setAttribute("aria-label", `Show ${drone.id}'s position`);
        entry.arrow.style.transform = `rotate(${((drone.yaw ?? 0) * 180) / Math.PI - map.getBearing()}deg)`;
        entry.element.classList.toggle("drone-marker-selected", drone.id === selectedDroneId);
      }
      const source = map.getSource<GeoJSONSource>(TRAIL_LAYER);
      // A camera move redraws the markers, not the trails: setData would tile them again.
      if (source && (trails !== drawnTrails || selectedDroneId !== drawnSelection)) {
        drawnTrails = trails;
        drawnSelection = selectedDroneId;
        source.setData({
          type: "FeatureCollection",
          features: Object.entries(trails)
            .filter(([, trail]) => trail.length > 1)
            // Features draw in order: the selected trail goes last, above the others.
            .sort(([a], [b]) => Number(a === selectedDroneId) - Number(b === selectedDroneId))
            .map(([id, trail]) => ({
              type: "Feature",
              properties: { color: droneColor(id), width: id === selectedDroneId ? 4 : 2 },
              geometry: { type: "LineString", coordinates: trail }
            }))
        });
      }
      if (further && !movedSince) {
        const bounds = new LngLatBounds();
        for (const { marker } of markers.values()) bounds.extend(marker.getLngLat());
        // One drone: zoom 17 keeps streets in view; closer, the first view can be a blank patch.
        // Several: drones a few metres apart sit on top of each other at 17, so go up to 20.
        fitting = true;
        map.fitBounds(bounds, { padding: cardClearance(map), maxZoom: markers.size > 1 ? 20 : 17, duration: 0 });
        fitting = false;
      }
      placeTags();
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(render);
    };

    // The style, not every tile: on a slow field link the builder must not wait for the basemap.
    map.once("style.load", () => {
      map.addSource(TRAIL_LAYER, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      // A dark edge under the line, as on the arrows: without it a trail vanishes over satellite imagery.
      map.addLayer({
        id: `${TRAIL_LAYER}-edge`,
        type: "line",
        source: TRAIL_LAYER,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#000000", "line-width": ["+", ["get", "width"], 2], "line-opacity": 0.6 }
      });
      map.addLayer({
        id: TRAIL_LAYER,
        type: "line",
        source: TRAIL_LAYER,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": ["get", "width"] }
      });
      schedule();
      onReadyRef.current?.(map);
    });
    // Pixel distances change with every camera move, and a rotated map turns the heading arrows.
    map.on("move", schedule);
    // Whoever else moves the map, the operator or the builder framing a mission, has the view from then
    // on. Without an animation fitBounds moves it before returning.
    map.on("movestart", () => {
      if (!fitting) movedSince = true;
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
