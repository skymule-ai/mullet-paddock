import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MissionBuilderPage } from "../components/missions/MissionBuilderPage";
import { useDroneStore } from "../features/drones/droneStore";
import { newDraft } from "../features/missions/ergodic/draft";
import { useErgodicDraft } from "../features/missions/ergodic/draftStore";
import { baseStatus, readyMission } from "./fixtures";

// jsdom has no WebGL: the map never loads, so the builder runs without one.
vi.mock("maplibre-gl", () => ({
  Map: class {
    touchZoomRotate = { disableRotation: () => undefined };
    on() {}
    once() {}
    getBearing() {
      return 0;
    }
    getSource() {
      return undefined;
    }
    remove() {}
  },
  Marker: class {},
  LngLatBounds: class {},
  NavigationControl: class {}
}));

const frameworkButton = () => screen.getByRole("button", { name: /MPPI Ergodic Controller/ }) as HTMLButtonElement;

describe("MissionBuilderPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    useErgodicDraft.getState().reset(newDraft([0, 0]));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useDroneStore.setState({ drones: {}, selectedDroneId: null });
  });

  it("builds offline without a drone, but cannot deploy", () => {
    const { container } = render(<MissionBuilderPage />);

    expect(container.querySelector(".mission-builder .drone-map")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Offline (no drone)" }).getAttribute("aria-pressed")).toBe("true");
    expect(frameworkButton().disabled).toBe(false);
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: /Mission$/ }));
    const deploy = screen.getByRole("button", { name: "Deploy" }) as HTMLButtonElement;
    expect(deploy.disabled).toBe(true);
    expect(deploy.title).toMatch(/Select a drone/);
    expect(screen.getByText("Draw the environment")).toBeTruthy();
  });

  it("greys out a framework the drone lacks or runs at an older schema, and says why", () => {
    useDroneStore.setState({
      drones: { uav_0: { ...baseStatus, missions: [] }, uav_1: { ...baseStatus, id: "uav_1", missions: [{ ...readyMission, spec_schema: "ergodic/1" }] } },
      selectedDroneId: "uav_0"
    });
    render(<MissionBuilderPage />);

    expect(frameworkButton().disabled).toBe(true);
    expect(frameworkButton().title).toBe("uav_0 doesn't have the MPPI Ergodic Controller yet: update the drone");
    fireEvent.click(screen.getByRole("button", { name: /uav_1/ }));
    expect(frameworkButton().title).toBe("uav_1 runs ergodic/1: update the drone to ergodic/3");
  });

  it("opens the builder for a drone that runs the framework, with its preflight", () => {
    useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0" });
    render(<MissionBuilderPage />);

    expect(screen.getByText(/Previous missions/)).toBeTruthy();
    fireEvent.click(frameworkButton());
    expect(screen.getByRole("toolbar", { name: "Mission tools" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Mission$/ }));
    expect(screen.getByText("READY")).toBeTruthy();
    expect(screen.getByText("dry_run: ok (20 s)")).toBeTruthy();
    // Nothing drawn yet: the drone would refuse it, so Deploy stays off.
    expect((screen.getByRole("button", { name: "Deploy" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Back to frameworks" }));
    expect(frameworkButton()).toBeTruthy();
  });

  it("treats map buildings as read-only obstacles", () => {
    useErgodicDraft.getState().reset({
      ...newDraft([0, 0]),
      area: { kind: "rect", center: [0, 0], width: 40, length: 40, rotation: 0 },
      obstacles: [
        { kind: "polygon", points: [[0, 0], [4, 0], [4, 4], [0, 4]], height: 8, fromMap: true },
        { kind: "circle", center: [-10, -10], radius: 2, height: 4 }
      ]
    });
    render(<MissionBuilderPage />);
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: /Obstacles$/ }));

    const items = screen.getByRole("list", { name: "Obstacles" }).querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toMatch(/1\. building/);
    expect(items[1].textContent).toMatch(/2\. circle/);

    const heights = screen.getAllByLabelText("Height (m)") as HTMLInputElement[];
    expect(heights[0].disabled).toBe(true);
    expect(heights[1].disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Delete obstacle 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete obstacle 2" })).toBeTruthy();
  });
});
