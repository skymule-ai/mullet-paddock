import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DroneMap } from "../components/map/DroneMap";
import { useDroneStore } from "../features/drones/droneStore";
import type { DroneStatus } from "../features/drones/droneTypes";
import { DRONE } from "../features/missions/mapTheme";
import { baseStatus } from "./fixtures";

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
    on() {}
    once() {}
    getBearing() {
      return fake.bearing;
    }
    addSource() {}
    addLayer() {}
    fitBounds() {}
    getContainer() {
      return { clientWidth: 1400 };
    }
    remove() {}
    getSource() {
      return { setData: (data: { features: { properties: { color: string } }[] }) => fake.trails.push(data) };
    }
  }
  class FakeBounds {
    extend() {
      return this;
    }
  }
  return {
    markers: [] as FakeMarker[],
    trails: [] as { features: { properties: { color: string } }[] }[],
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
    fake.bearing = 0;
    useDroneStore.setState({ drones: {}, trails: {}, selectedDroneId: null });
  });

  it("draws one heading-rotated, labelled arrow per positioned drone", () => {
    render(<DroneMap />);

    ingest({ ...baseStatus, yaw: Math.PI / 2 });
    ingest({ ...baseStatus, id: "uav_1", lon: 8.547 });
    ingest({ ...baseStatus, id: "uav_2", global_position_valid: false, lat: null, lon: null });

    const markers = liveMarkers();
    // The first drone is selected on arrival, and only the selected one shows its coordinates.
    expect(markers.map((marker) => marker.element.textContent)).toEqual([`uav_0 | 47°23'53"N 8°32'46"E`, "uav_1"]);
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

  it("colours each arrow like its trail, and raises the selected drone's trail above the others", () => {
    render(<DroneMap />);
    for (const id of ["uav_0", "uav_1"]) {
      ingest({ ...baseStatus, id, lon: 8.546 });
      ingest({ ...baseStatus, id, lon: 8.547 });
    }
    const colorOf = (index: number) => liveMarkers()[index]!.element.style.getPropertyValue("--drone-color");
    const lastTrails = () => fake.trails[fake.trails.length - 1]!.features.map((trail) => trail.properties.color);

    // uav_0 was selected on arrival, so its trail is drawn last.
    expect(colorOf(0)).toBe(DRONE.selected);
    expect(colorOf(1)).toBe(DRONE.idle);
    expect(lastTrails()).toEqual([DRONE.idle, DRONE.selected]);

    act(() => {
      fireEvent.click(liveMarkers()[1]!.element);
    });
    flush();

    expect(colorOf(0)).toBe(DRONE.idle);
    expect(colorOf(1)).toBe(DRONE.selected);
    expect(lastTrails()).toEqual([DRONE.idle, DRONE.selected]);
    const geometry = (fake.trails[fake.trails.length - 1]!.features[1] as unknown as { geometry: { coordinates: number[][] } }).geometry;
    expect(geometry.coordinates).toEqual(useDroneStore.getState().trails.uav_1);
  });

  it("keeps the arrow on the drone's heading when the map is rotated", () => {
    fake.bearing = 30;
    render(<DroneMap />);

    ingest({ ...baseStatus, yaw: Math.PI / 2 });

    expect(liveMarkers()[0]?.element.querySelector<HTMLElement>(".drone-marker-arrow")?.style.transform).toBe("rotate(60deg)");
  });

  it("selects a drone from its marker", () => {
    render(<DroneMap />);
    ingest(baseStatus);
    ingest({ ...baseStatus, id: "uav_1", lon: 8.547 });

    act(() => {
      fireEvent.click(liveMarkers()[1]!.element);
    });
    flush();

    expect(useDroneStore.getState().selectedDroneId).toBe("uav_1");
    expect(liveMarkers().map((marker) => marker.element.textContent)).toEqual(["uav_0", `uav_1 | 47°23'53"N 8°32'49"E`]);
    expect(liveMarkers()[1]?.element.classList.contains("drone-marker-selected")).toBe(true);
    expect(liveMarkers()[0]?.element.classList.contains("drone-marker-selected")).toBe(false);
  });
});
