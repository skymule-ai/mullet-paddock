import "maplibre-gl/dist/maplibre-gl.css";

import { type GeoJSONSource, Map as MapLibreMap, Marker } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { droneColor } from "../../features/drones/droneColor";
import { useDroneStore } from "../../features/drones/droneStore";
import { formatDms } from "../../features/drones/droneUtils";
import { mapStyle } from "../../features/missions/mapStyle";
import { fitFleet, hasPosition } from "./fitFleet";
import { placeLabel } from "./placeLabel";
import { drawPlan } from "./planLayer";

const TRAIL_LAYER = "drone-trails";
// Plain arrowhead, tip up (north); each marker rotates it by the drone's heading.
const ARROW_SVG = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 3 L19 21 L5 21 Z" /></svg>';

interface DroneMarker {
  marker: Marker;
  element: HTMLElement;
  arrow: HTMLButtonElement;
  /** The selected drone's name and position, and the line to it when it is not beside the arrow. */
  label: HTMLElement;
  lead: HTMLElement;
}

function createDroneMarker(id: string, onPress: () => void): DroneMarker {
  const element = document.createElement("div");
  element.className = "drone-marker";
  element.style.setProperty("--drone-color", droneColor(id));
  const lead = document.createElement("span");
  lead.className = "drone-marker-lead";
  const arrow = document.createElement("button");
  arrow.type = "button";
  arrow.className = "drone-marker-arrow";
  arrow.setAttribute("aria-label", `Select ${id}`);
  arrow.title = id;
  arrow.innerHTML = ARROW_SVG;
  arrow.addEventListener("click", (event) => {
    event.stopPropagation();
    onPress();
  });
  const label = document.createElement("span");
  label.className = "drone-marker-label";
  element.append(lead, arrow, label);
  return { marker: new Marker({ element }), element, arrow, label, lead };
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
    let labelSide: number | undefined;
    let labelSize = { id: "", chars: 0, width: 0, height: 0 };
    let frame = 0;
    // Every drone that has had a position, to frame the fleet again when a further one arrives.
    const seen = new Set<string>();
    let movedByOperator = false;
    let drawnTrails: unknown = null;
    let drawnSelection: string | null = null;

    // The label keeps off the other drones in screen pixels, so this follows the camera too.
    const placeSelected = (id: string) => {
      const { marker, label, lead } = markers.get(id)!;
      const chars = label.textContent!.length;
      // Measuring lays the page out, so only when the text can have changed size.
      if (labelSize.id !== id || labelSize.chars !== chars) labelSize = { id, chars, width: label.offsetWidth, height: label.offsetHeight };
      const own = map.project(marker.getLngLat());
      const others = [...markers].filter(([other]) => other !== id).map(([, entry]) => map.project(entry.marker.getLngLat()));
      const { width, height } = labelSize;
      const { dx, dy, side, away } = placeLabel(labelSize, others.map(({ x, y }) => ({ x: x - own.x, y: y - own.y })), labelSide);
      labelSide = side;
      label.style.transform = `translate(${Math.round(dx - width / 2)}px, ${Math.round(dy - height / 2)}px)`;
      // The line ends at the label's point nearest the arrow.
      const x = Math.max(dx - width / 2, Math.min(0, dx + width / 2));
      const y = Math.max(dy - height / 2, Math.min(0, dy + height / 2));
      lead.style.width = away ? `${Math.hypot(x, y)}px` : "0px";
      lead.style.transform = `rotate(${Math.atan2(y, x)}rad)`;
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
          entry = createDroneMarker(id, () => useDroneStore.getState().toggleDrone(id));
          entry.marker.setLngLat([drone.lon, drone.lat]).addTo(map);
          markers.set(id, entry);
          further ||= !seen.has(id);
          seen.add(id);
        }
        entry.marker.setLngLat([drone.lon, drone.lat]);
        const selected = drone.id === selectedDroneId;
        const text = selected ? `${drone.id} | ${formatDms(drone.lat, drone.lon)}` : "";
        if (entry.label.textContent !== text) entry.label.textContent = text;
        entry.arrow.setAttribute("aria-pressed", String(selected));
        entry.arrow.style.transform = `rotate(${((drone.yaw ?? 0) * 180) / Math.PI - map.getBearing()}deg)`;
        entry.element.classList.toggle("drone-marker-selected", selected);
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
      if (further && !movedByOperator) {
        fitFleet(map, Object.values(drones), 0);
      }
      if (selectedDroneId && markers.has(selectedDroneId)) placeSelected(selectedDroneId);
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
      erasePlan = drawPlan(map);
      schedule();
      onReadyRef.current?.(map);
    });
    // Pixel distances change with every camera move, and a rotated map turns the heading arrows.
    map.on("move", schedule);
    // Only the operator's own moves carry the DOM event behind them. A window that changes size is a
    // move for MapLibre too, and must not count.
    map.on("movestart", (event) => {
      if (event.originalEvent) movedByOperator = true;
    });
    const unsubscribe = useDroneStore.subscribe(schedule);
    let erasePlan = () => {};
    schedule();

    return () => {
      unsubscribe();
      erasePlan();
      cancelAnimationFrame(frame);
      map.remove();
    };
  }, []);

  return <div ref={containerRef} className="drone-map" aria-label="Drone map" />;
}
