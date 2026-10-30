import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MissionBuilderPage } from "../components/missions/MissionBuilderPage";
import { NumberField } from "../components/ui/NumberField";
import { droneNear } from "../components/missions/ergodic/useMapEditor";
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

  it("types into every kind of field, one undo step per commit", () => {
    useErgodicDraft.getState().reset({
      ...newDraft([0, 0]),
      area: { kind: "rect", center: [0, 0], width: 40, length: 40, rotation: 0 },
      obstacles: [{ kind: "circle", center: [-10, -10], radius: 2, height: 4 }],
      blobs: [{ mean: [5, 5], altitude: 3, sigmaMajor: 3, sigmaMinor: 1.5, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 1 }]
    });
    render(<MissionBuilderPage />);
    fireEvent.click(frameworkButton());
    const enter = (label: string, text: string) => {
      const input = screen.getByLabelText(label);
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: text } });
      fireEvent.blur(input);
    };
    const draft = () => useErgodicDraft.getState().draft;

    fireEvent.click(screen.getByRole("button", { name: /Obstacles$/ }));
    enter("Height (m)", "2.5");
    expect(draft().obstacles[0].height).toBe(2.5);

    fireEvent.click(screen.getByRole("button", { name: /Density$/ }));
    enter("Alt (m)", "6.5");
    enter("σ vert (m)", "0.5");
    expect(draft().blobs[0]).toMatchObject({ altitude: 6.5, sigmaVertical: 0.5 });
    enter("Gaussians", "7");
    expect((screen.getByLabelText("Gaussians") as HTMLInputElement).value).toBe("7");
    enter("σ min (m)", "1.5");
    expect((screen.getByLabelText("σ min (m)") as HTMLInputElement).value).toBe("1.5");

    fireEvent.click(screen.getByRole("button", { name: /Mission$/ }));
    enter("Duration (s)", "120");
    enter("Max speed (m/s)", "0.75");
    expect(draft().settings).toMatchObject({ durationS: 120, vehicle: { max_speed_mps: 0.75 } });

    useErgodicDraft.getState().undo();
    expect(draft().settings.vehicle.max_speed_mps).toBe(1.5);
    expect(draft().settings.durationS).toBe(120);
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

describe("NumberField", () => {
  afterEach(cleanup);

  const setup = (props: { value?: number; min?: number; max?: number } = {}) => {
    const onChange = vi.fn();
    render(<NumberField label="Field" value={1} onChange={onChange} {...props} />);
    return { onChange, input: screen.getByLabelText("Field") as HTMLInputElement };
  };
  const type = (input: HTMLInputElement, text: string) => fireEvent.change(input, { target: { value: text } });

  it("keeps a cleared box empty while typing, then commits the new number on blur", () => {
    const { onChange, input } = setup({ min: 0.1 });

    type(input, "");
    expect(input.value).toBe("");
    expect(onChange).not.toHaveBeenCalled();
    type(input, "7");
    expect(input.value).toBe("7");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(7);
  });

  it("lets a value pass through the out-of-range steps of typing it", () => {
    const decimal = setup({ min: 0.1 });
    type(decimal.input, "0");
    expect(decimal.input.value).toBe("0");
    type(decimal.input, "0.5");
    fireEvent.blur(decimal.input);
    expect(decimal.onChange).toHaveBeenCalledWith(0.5);
    cleanup();

    const tens = setup({ min: 5, value: 6 });
    type(tens.input, "1");
    expect(tens.input.value).toBe("1");
    type(tens.input, "12");
    fireEvent.blur(tens.input);
    expect(tens.onChange).toHaveBeenCalledWith(12);
  });

  it("flags an out-of-range entry while typing and clamps it on commit", () => {
    const { onChange, input } = setup({ min: 0.5, max: 10 });

    expect(input.getAttribute("aria-invalid")).toBe("false");
    type(input, "50");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(10);
  });

  it("commits on Enter and reverts on Escape", () => {
    const { onChange, input } = setup();

    type(input, "3");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(3);

    onChange.mockClear();
    type(input, "9");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("1");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("restores the last value when the box is left empty, and flags it until then", () => {
    const { onChange, input } = setup();

    type(input, "");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("1");
  });

  it("does not edit anything when the number is unchanged or the box was only visited", () => {
    const { onChange, input } = setup();

    fireEvent.focus(input);
    fireEvent.blur(input);
    type(input, "1.0");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("follows the value when it changes from outside, as a map drag does", () => {
    const onChange = vi.fn();
    const { rerender } = render(<NumberField label="Field" value={1} onChange={onChange} />);
    rerender(<NumberField label="Field" value={4.5} onChange={onChange} />);
    expect((screen.getByLabelText("Field") as HTMLInputElement).value).toBe("4.5");
  });
});

describe("drones as GPS landmarks", () => {
  // A flat fake projection: one pixel per 1e-6 degree, east right and north up.
  const map = { project: ([lon, lat]: [number, number]) => ({ x: lon * 1e6, y: -lat * 1e6 }) } as unknown as Parameters<typeof droneNear>[0];
  const at = (lat: number, lon: number) => ({ x: lon * 1e6, y: -lat * 1e6 });

  afterEach(() => useDroneStore.setState({ drones: {} }));

  it("snaps a pointer near a drone to the drone's own position, and only near one", () => {
    const uav1 = { ...baseStatus, id: "uav_1", lat: 44.63, lon: 10.95 };
    const uav2 = { ...baseStatus, id: "uav_2", lat: 44.63, lon: 10.95002 }; // 20 px east
    const noFix = { ...baseStatus, id: "uav_3", lat: 44.63, lon: 10.95001, global_position_valid: false };
    useDroneStore.setState({ drones: { uav_1: uav1, uav_2: uav2, uav_3: noFix } });

    expect(droneNear(map, { x: at(44.63, 10.95).x + 8, y: at(44.63, 10.95).y })).toEqual([44.63, 10.95]);
    // Between two drones, the nearer one wins; a drone without a GPS fix is never a landmark.
    expect(droneNear(map, { x: at(44.63, 10.95).x + 12, y: at(44.63, 10.95).y })).toEqual([44.63, 10.95002]);
    expect(droneNear(map, { x: at(44.63, 10.95).x, y: at(44.63, 10.95).y + 30 })).toBeNull();
  });
});
