import { type GeoJSONSource, type LineLayerSpecification, type Map as MapLibreMap, Marker } from "maplibre-gl";

import type { PlanStep, PlanStepState } from "../../api/duetto";
import { planOnMap, useChatStore, type ApprovalItem } from "../../features/chat/chatStore";
import { droneColor } from "../../features/drones/droneColor";

const LAYER = "plan";
// Steps that end this close, in degrees (about half a metre), share a marker.
const SAME_PLACE = 5e-6;

type State = PlanStepState | "next";

interface Drawn extends PlanStep {
  line: number;
  state: State;
}

/** The steps of a plan that have a place. After a failure the plan is over: what was to come goes. */
export function drawnSteps({ steps = [], states = {} }: ApprovalItem): Drawn[] {
  const over = Object.values(states).includes("failed");
  return steps.flatMap((step, line) => {
    const state = (states[line] ?? "next") as State;
    return step && step.path.length > 0 && !(over && state === "next") ? [{ ...step, line, state }] : [];
  });
}

/** The steps by the place where they end, in the order of the plan. */
export function places(steps: Drawn[]): { at: [number, number]; steps: Drawn[] }[] {
  const found: { at: [number, number]; steps: Drawn[] }[] = [];
  for (const step of steps) {
    const at = step.path[step.path.length - 1]!;
    const here = found.find((place) => Math.hypot(place.at[0] - at[0], place.at[1] - at[1]) < SAME_PLACE);
    if (here) here.steps.push(step);
    else found.push({ at, steps: [step] });
  }
  return found;
}

function createMarker(steps: Drawn[], litLine: number | null): HTMLElement {
  const element = document.createElement("div");
  element.className = "plan-marker";
  for (const { line, drone, state } of steps) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = String(line + 1);
    button.dataset.state = state;
    button.style.setProperty("--drone-color", droneColor(drone));
    button.setAttribute("aria-label", `Step ${line + 1} of the plan, ${drone}`);
    button.setAttribute("aria-pressed", String(line === litLine));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      useChatStore.getState().setLitLine(line === litLine ? null : line);
    });
    element.append(button);
  }
  return element;
}

/**
 * Draw the plan of the chat, a line per flight and a number where it ends, and keep it up to date.
 *
 * @param map - A map whose style has loaded.
 * @returns What stops it; the map takes the lines away with itself.
 */
export function drawPlan(map: MapLibreMap): () => void {
  map.addSource(LAYER, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const layout = { "line-cap": "round", "line-join": "round" } as const;
  map.addLayer({
    id: `${LAYER}-edge`,
    type: "line",
    source: LAYER,
    layout,
    paint: { "line-color": "#000000", "line-width": ["+", ["get", "width"], 2], "line-opacity": ["*", 0.6, ["get", "opacity"]] }
  });
  const paint: LineLayerSpecification["paint"] = { "line-color": ["get", "color"], "line-width": ["get", "width"], "line-opacity": ["get", "opacity"] };
  map.addLayer({ id: LAYER, type: "line", source: LAYER, layout, filter: ["!=", ["get", "state"], "next"], paint });
  // A dash is not something a feature can choose, so what is to come has a layer of its own.
  map.addLayer({ id: `${LAYER}-next`, type: "line", source: LAYER, filter: ["==", ["get", "state"], "next"], paint: { ...paint, "line-dasharray": [2, 2] } });

  let markers: Marker[] = [];
  let drawn: { plan?: ApprovalItem; litLine: number | null } = { litLine: null };
  const render = () => {
    const state = useChatStore.getState();
    const plan = planOnMap(state);
    const { litLine } = state;
    if (plan === drawn.plan && litLine === drawn.litLine) return;
    if (plan?.id !== drawn.plan?.id && litLine !== null) {
      // Another plan: the line pointed at was of the one before.
      state.setLitLine(null);
      return;
    }
    drawn = { plan, litLine };
    const steps = plan ? drawnSteps(plan) : [];
    map.getSource<GeoJSONSource>(LAYER)?.setData({
      type: "FeatureCollection",
      features: steps
        .filter(({ path }) => path.length > 1)
        // Features draw in order: the one pointed at goes last, above the others.
        .sort((a, b) => Number(a.line === litLine) - Number(b.line === litLine))
        .map(({ line, drone, path, state: stage }) => ({
          type: "Feature",
          properties: { color: droneColor(drone), state: stage, width: line === litLine ? 6 : 3, opacity: stage === "done" && line !== litLine ? 0.35 : 1 },
          geometry: { type: "LineString", coordinates: path }
        }))
    });
    markers.forEach((marker) => marker.remove());
    // Below the place, for a drone may be standing there.
    markers = places(steps).map((place) => new Marker({ element: createMarker(place.steps, litLine), offset: [0, 24] }).setLngLat(place.at).addTo(map));
  };
  const unsubscribe = useChatStore.subscribe(render);
  render();
  return () => {
    unsubscribe();
    markers.forEach((marker) => marker.remove());
  };
}
