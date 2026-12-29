import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DroneMap } from "../components/map/DroneMap";
import { useDroneStore } from "../features/drones/droneStore";
import type { DroneStatus } from "../features/drones/droneTypes";
import { SKYMULE } from "../features/missions/mapTheme";
import { baseStatus } from "./fixtures";

type Trails = { features: { properties: { color: string; width: number } }[] };

// jsdom has no WebGL, so maplibre is replaced by a recorder of what the map was asked to draw.
const fake = vi.hoisted(() => {
  class FakeMarker {
    element: HTMLElement;
    lngLat: [number, number] = [0, 0];
    removed = false;
    constructor(options: { element: HTMLElement }) {
      this.element = options.element;
      fake.markers.push(this);
    }
    setLngLat(lngLat: [number, number]) {
      this.lngLat = lngLat;
      return this;
    }
    getLngLat() {
      return this.lngLat;
    }
    addTo() {
      return this;
    }
    remove() {
      this.removed = true;
    }
  }
  class FakeMap {
    touchZoomRotate = { disableRotation: () => undefined };
    on(type: string, handler: () => void) {
      fake.handlers[type] = handler;
    }
    once() {}
    project([lng, lat]: [number, number]) {
      return { x: (lng - 8.546) * 1e5, y: (47.398 - lat) * 1e5 };
    }
    getBearing() {
      return fake.bearing;
    }
    addSource() {}
    addLayer() {}
    fitBounds(_bounds: unknown, options: { maxZoom: number }) {
      fake.fits.push(options.maxZoom);
      fake.handlers.movestart!();
    }
    getContainer() {
      return { clientWidth: 1400 };
    }
    remove() {}
    getSource() {
      return { setData: (data: Trails) => fake.trails.push(data) };
    }
  }
  class FakeBounds {
    extend() {
      return this;
    }
  }
  return {
    markers: [] as FakeMarker[],
    trails: [] as Trails[],
    fits: [] as number[],
    handlers: {} as Record<string, () => void>,
    bearing: 0,
    FakeMap,
    FakeMarker,
    FakeBounds
  };
});

vi.mock("maplibre-gl", () => ({ Map: fake.FakeMap, Marker: fake.FakeMarker, LngLatBounds: fake.FakeBounds, NavigationControl: class {} }));

// Animation frames queue up and run on flush(), as a browser runs them after the current task.
const frames: FrameRequestCallback[] = [];

function flush() {
  while (frames.length > 0) frames.shift()?.(0);
}

function ingest(drone: DroneStatus) {
  act(() => useDroneStore.getState().ingestMessage({ type: "drone_status", data: drone }));
  flush();
}

function liveMarkers() {
  return fake.markers.filter((marker) => !marker.removed);
}

function arrow(index: number) {
  return liveMarkers()[index]!.element.querySelector<HTMLElement>(".drone-marker-arrow")!;
}

function tag(index: number) {
  return liveMarkers()[index]!.element.querySelector<HTMLElement>(".drone-marker-tag")!;
}

function press(element: HTMLElement) {
  act(() => {
    fireEvent.click(element);
  });
  flush();
}

describe("drone map", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    frames.length = 0;
    fake.markers.length = 0;
    fake.trails.length = 0;
    fake.fits.length = 0;
    fake.handlers = {};
    fake.bearing = 0;
    useDroneStore.setState({ drones: {}, trails: {}, selectedDroneId: null });
  });

  it("draws one heading-rotated arrow and a closed dot per positioned drone", () => {
    render(<DroneMap />);

    ingest({ ...baseStatus, yaw: Math.PI / 2 });
    ingest({ ...baseStatus, id: "uav_1", lon: 8.547 });
    ingest({ ...baseStatus, id: "uav_2", global_position_valid: false, lat: null, lon: null });

    const markers = liveMarkers();
    // All labels start closed, the selected drone's too.
    expect(markers.map((marker) => marker.element.textContent)).toEqual(["", ""]);
    expect(arrow(1).getAttribute("aria-label")).toBe("Select uav_1");
    expect(tag(1).getAttribute("aria-label")).toBe("Show uav_1's position");
    expect(tag(1).getAttribute("aria-expanded")).toBe("false");
    expect(markers[0]?.lngLat).toEqual([8.546164, 47.397971]);
    expect(markers[0]?.element.querySelector<HTMLElement>(".drone-marker-arrow")?.style.transform).toBe("rotate(90deg)");
  });

  it("draws a trail once a drone has moved and removes markers of lost drones", () => {
    render(<DroneMap />);

    ingest(baseStatus);
    expect(fake.trails[fake.trails.length - 1]?.features).toHaveLength(0);
    ingest({ ...baseStatus, lon: 8.5462 });
    expect(fake.trails[fake.trails.length - 1]?.features).toHaveLength(1);

    act(() => useDroneStore.getState().ingestMessage({ type: "drone_removed", data: { drone_id: "uav_0", reason: "Heartbeat stale" } }));
    flush();
    expect(liveMarkers()).toHaveLength(0);
  });

  it("gives each drone its own colour, and tells the selected one by its trail and outline", () => {
    render(<DroneMap />);
    for (const id of ["uav_1", "uav_2"]) {
      ingest({ ...baseStatus, id, lon: 8.546 });
      ingest({ ...baseStatus, id, lon: 8.547 });
    }
    const colorOf = (index: number) => liveMarkers()[index]!.element.style.getPropertyValue("--drone-color");
    const lastTrails = () => fake.trails[fake.trails.length - 1]!.features.map((trail) => trail.properties);

    expect([colorOf(0), colorOf(1)]).toEqual([SKYMULE[0], SKYMULE[1]]);
    // uav_1 was selected on arrival, so its trail is drawn last and thicker.
    expect(lastTrails()).toEqual([{ color: SKYMULE[1], width: 2 }, { color: SKYMULE[0], width: 4 }]);

    press(arrow(1));

    expect([colorOf(0), colorOf(1)]).toEqual([SKYMULE[0], SKYMULE[1]]);
    expect(lastTrails()).toEqual([{ color: SKYMULE[0], width: 2 }, { color: SKYMULE[1], width: 4 }]);
    const geometry = (fake.trails[fake.trails.length - 1]!.features[1] as unknown as { geometry: { coordinates: number[][] } }).geometry;
    expect(geometry.coordinates).toEqual(useDroneStore.getState().trails.uav_2);
  });

  it("keeps the arrow on the drone's heading when the map is rotated", () => {
    fake.bearing = 30;
    render(<DroneMap />);

    ingest({ ...baseStatus, yaw: Math.PI / 2 });

    expect(liveMarkers()[0]?.element.querySelector<HTMLElement>(".drone-marker-arrow")?.style.transform).toBe("rotate(60deg)");
  });

  it("selects a drone from its arrow without opening its label", () => {
    render(<DroneMap />);
    ingest(baseStatus);
    ingest({ ...baseStatus, id: "uav_1", lon: 8.547 });

    press(arrow(1));

    expect(useDroneStore.getState().selectedDroneId).toBe("uav_1");
    expect(liveMarkers().map((marker) => marker.element.textContent)).toEqual(["", ""]);
    expect(liveMarkers()[1]?.element.classList.contains("drone-marker-selected")).toBe(true);
    expect(liveMarkers()[0]?.element.classList.contains("drone-marker-selected")).toBe(false);
  });

  it("opens and closes a label from its dot without selecting the drone", () => {
    render(<DroneMap />);
    ingest(baseStatus);
    ingest({ ...baseStatus, id: "uav_1", lon: 8.547 });

    press(tag(1));
    expect(tag(1).textContent).toBe(`uav_1 | 47°23'53"N 8°32'49"E`);
    expect(tag(1).getAttribute("aria-expanded")).toBe("true");
    expect(tag(1).hasAttribute("aria-label")).toBe(false);
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");

    press(tag(1));
    expect(tag(1).textContent).toBe("");
    expect(tag(1).getAttribute("aria-expanded")).toBe("false");
  });

  it("frames the fleet again for each further drone, until somebody else moves the map", () => {
    render(<DroneMap />);
    ingest(baseStatus);
    ingest({ ...baseStatus, lon: 8.5462 });
    expect(fake.fits).toEqual([17]);

    // The move that the fit itself made does not count.
    ingest({ ...baseStatus, id: "uav_1" });
    expect(fake.fits).toEqual([17, 20]);

    fake.handlers.movestart!();
    ingest({ ...baseStatus, id: "uav_2" });
    expect(fake.fits).toEqual([17, 20]);
  });
});
