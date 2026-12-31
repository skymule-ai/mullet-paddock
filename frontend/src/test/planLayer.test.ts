import type { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatEvent, PlanStep } from "../api/duetto";
import { drawPlan } from "../components/map/planLayer";
import { flightsOnMap, useChatStore } from "../features/chat/chatStore";
import { toolTitle } from "../features/chat/toolText";

const fake = vi.hoisted(() => ({ markers: [] as { element: HTMLElement; at: [number, number]; removed: boolean }[] }));

vi.mock("maplibre-gl", () => ({
  Marker: class {
    entry: (typeof fake.markers)[number];
    constructor({ element }: { element: HTMLElement }) {
      this.entry = { element, at: [0, 0], removed: false };
      fake.markers.push(this.entry);
    }
    setLngLat(at: [number, number]) {
      this.entry.at = at;
      return this;
    }
    addTo() {
      return this;
    }
    remove() {
      this.entry.removed = true;
    }
  }
}));

type Lines = { features: { properties: { state: string; width: number }; geometry: { coordinates: unknown } }[] };
let lines: Lines = { features: [] };
const map = { addSource() {}, addLayer() {}, getSource: () => ({ setData: (data: Lines) => (lines = data) }) } as unknown as MapLibreMap;

const HOME: [number, number] = [8.5, 47.4];
const FAR: [number, number] = [8.501, 47.4];
const STEPS: (PlanStep | null)[] = [
  { drone: "uav_1", tool: "takeoff", path: [HOME] },
  { drone: "uav_1", tool: "goto", path: [HOME, FAR] },
  { drone: "uav_1", tool: "goto", path: [] },
  { drone: "uav_1", tool: "return_and_land", path: [FAR, HOME] },
  null
];
const PLAN: ChatEvent = { type: "approval", id: "a", calls: ["1.", "2.", "3.", "4.", "Only one"], plan: true, steps: STEPS };

const tell = (...events: ChatEvent[]) => events.forEach((event) => useChatStore.getState().ingest(event));
const busy = (now: boolean) => useChatStore.setState({ busy: now });
const shown = () => fake.markers.filter(({ removed }) => !removed).map(({ element }) => [...element.querySelectorAll("button")]);
const numbers = () => shown().map((buttons) => buttons.map((button) => `${button.textContent} ${button.dataset.state}`));

describe("the flights on the map", () => {
  let erase = () => {};
  beforeEach(() => {
    fake.markers.length = 0;
    lines = { features: [] };
    useChatStore.setState({ items: [], busy: true, litLine: null });
  });

  afterEach(() => erase());

  it("shows a plan before it is approved, and where each step ends", () => {
    erase = drawPlan(map);
    tell({ type: "user", text: "go" }, PLAN);
    expect(lines.features.map(({ geometry }) => geometry.coordinates)).toEqual([[HOME, FAR], [FAR, HOME]]);
    // Taking off and coming home end in the same place; the third is still to be decided.
    expect(numbers()).toEqual([["1 next", "4 next"], ["2 next"]]);
    erase();
    expect(shown()).toEqual([]);
  });

  it("follows the steps, and leaves out what a failure called off", () => {
    erase = drawPlan(map);
    tell({ type: "user", text: "go" }, PLAN, { type: "approval_closed", id: "a", approved: true });
    tell({ type: "plan_step", line: 0, state: "done" }, { type: "plan_step", line: 1, state: "flying" });
    expect(numbers()).toEqual([["1 done", "4 next"], ["2 flying"]]);
    tell({ type: "plan_step", line: 1, state: "failed" });
    expect(numbers()).toEqual([["1 done"], ["2 failed"]]);
  });

  it("goes with a no, with the end of the turn and with the next message", () => {
    erase = drawPlan(map);
    tell({ type: "user", text: "go" }, PLAN);
    busy(false);
    expect(numbers()).toEqual([]);
    busy(true);
    expect(numbers()).toHaveLength(2);
    tell({ type: "approval_closed", id: "a", approved: false });
    expect(numbers()).toEqual([]);
    useChatStore.setState({ items: [] });
    tell({ type: "user", text: "go" }, PLAN, { type: "approval_closed", id: "a", approved: true }, { type: "user", text: "and now" });
    expect(flightsOnMap(useChatStore.getState())).toBeUndefined();
  });

  it("shows and follows a sweep that is no plan, asked or not", () => {
    const steps: PlanStep[] = [{ drone: "uav_1", tool: "survey_area", path: [HOME, FAR] }];
    erase = drawPlan(map);
    tell({ type: "user", text: "scan" }, { type: "approval", id: "s", calls: ["uav_1 sweeps"], plan: false, steps });
    expect(numbers()).toEqual([["1 next"]]);
    tell({ type: "approval_closed", id: "s", approved: true }, { type: "plan_step", line: 0, state: "flying" });
    expect(numbers()).toEqual([["1 flying"]]);
    tell({ type: "user", text: "again" }, { type: "auto", calls: ["uav_1 sweeps"], by: "risky", steps }, { type: "plan_step", line: 0, state: "done" });
    expect(numbers()).toEqual([["1 done"]]);
  });

  it("keeps the plan while a flight outside it is asked", () => {
    erase = drawPlan(map);
    tell({ type: "user", text: "go" }, PLAN, { type: "approval_closed", id: "a", approved: true });
    tell({ type: "approval", id: "b", calls: ["uav_1 turns"], plan: false, steps: [] }, { type: "approval_closed", id: "b", approved: true });
    tell({ type: "plan_step", line: 1, state: "flying" });
    expect(numbers()).toEqual([["1 next", "4 next"], ["2 flying"]]);
  });

  it("lights up the step that is pressed", () => {
    erase = drawPlan(map);
    tell({ type: "user", text: "go" }, PLAN);
    shown()[1]![0]!.click();
    expect(useChatStore.getState().litLine).toBe(1);
    expect(shown()[1]![0]!.getAttribute("aria-pressed")).toBe("true");
    expect(lines.features[lines.features.length - 1]!.properties.width).toBe(6);
    // The next plan starts with none.
    tell({ ...PLAN, id: "b", steps: [...STEPS] });
    expect(useChatStore.getState().litLine).toBeNull();
  });

  it("says the new tools in words", () => {
    expect(toolTitle("survey_area", '{"drones": ["uav_1", "uav_2"]}')).toBe("Sweep the place · uav_1, uav_2");
    expect(toolTitle("check_object", '{"object_id": "drum-2", "question": "?"}')).toBe("Check · drum-2");
  });
});
