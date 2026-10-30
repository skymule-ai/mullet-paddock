import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MissionBuilderPage } from "../components/missions/MissionBuilderPage";
import { NumberField } from "../components/ui/NumberField";
import { droneNear } from "../components/missions/ergodic/useMapEditor";
import { useDroneStore } from "../features/drones/droneStore";
import { useBuilderStore } from "../features/missions/builderStore";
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

const closeBuilder = () => useBuilderStore.setState({ framework: null, droneId: undefined });

describe("MissionBuilderPage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    useErgodicDraft.getState().reset(newDraft([0, 0]));
    closeBuilder();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useDroneStore.setState({ drones: {}, selectedDroneId: null });
  });

  it("builds offline without a drone, but cannot deploy", () => {
    render(<MissionBuilderPage map={null} />);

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
    render(<MissionBuilderPage map={null} />);

    expect(frameworkButton().disabled).toBe(true);
    expect(frameworkButton().title).toBe("uav_0 doesn't have the MPPI Ergodic Controller yet: update the drone");
    fireEvent.click(screen.getByRole("button", { name: /uav_1/ }));
    expect(frameworkButton().title).toBe("uav_1 runs ergodic/1: update the drone to ergodic/3");
  });

  it("opens the builder for a drone that runs the framework, with its preflight", () => {
    useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0" });
    render(<MissionBuilderPage map={null} />);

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

  it("reopens where it was after going to Fly and back", () => {
    useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0" });
    const first = render(<MissionBuilderPage map={null} />);
    fireEvent.click(frameworkButton());
    first.unmount();

    render(<MissionBuilderPage map={null} />);
    expect(screen.getByRole("toolbar", { name: "Mission tools" })).toBeTruthy();
  });

  it("offers to fly a READY mission, selecting its drone, and not before", () => {
    useDroneStore.setState({ drones: { uav_0: baseStatus, uav_1: { ...baseStatus, id: "uav_1", missions: [{ ...readyMission, state: "IDLE" }] } }, selectedDroneId: "uav_1" });
    render(<MissionBuilderPage map={null} />);
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: /Mission$/ }));
    expect(screen.queryByRole("link", { name: /Fly this mission/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Back to frameworks" }));
    fireEvent.click(screen.getByRole("button", { name: /uav_0/ }));
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: /Mission$/ }));
    const fly = screen.getByRole("link", { name: /Fly this mission/ });
    expect(fly.getAttribute("href")).toBe("#/");
    fireEvent.click(fly);
    expect(useDroneStore.getState().selectedDroneId).toBe("uav_0");
  });

  it("types into every kind of field, one undo step per commit", () => {
    useErgodicDraft.getState().reset({
      ...newDraft([0, 0]),
      area: { kind: "rect", center: [0, 0], width: 40, length: 40, rotation: 0 },
      obstacles: [{ kind: "circle", center: [-10, -10], radius: 2, height: 4 }],
      blobs: [{ mean: [5, 5], altitude: 3, sigmaMajor: 3, sigmaMinor: 1.5, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 1 }]
    });
    render(<MissionBuilderPage map={null} />);
    fireEvent.click(frameworkButton());
    const enter = (label: string, text: string) => {
      const input = screen.getByLabelText(label);
      fireEvent.change(input, { target: { value: "" } });
      fireEvent.change(input, { target: { value: text } });
      fireEvent.blur(input);
    };
    const draft = () => useErgodicDraft.getState().draft;

    fireEvent.click(screen.getByRole("button", { name: /Obstacles$/ }));
    fireEvent.click(screen.getByRole("button", { name: /1\. circle/ }));
    enter("Height (m)", "2.5");
    expect(draft().obstacles[0].height).toBe(2.5);

    fireEvent.click(screen.getByRole("button", { name: /Density$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Gaussian 1/ }));
    enter("Altitude (m)", "6.5");
    enter("σ vertical (m)", "0.5");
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

  it("keeps map buildings undeletable, with a fixed footprint and a correctable height", () => {
    useErgodicDraft.getState().reset({
      ...newDraft([0, 0]),
      area: { kind: "rect", center: [0, 0], width: 40, length: 40, rotation: 0 },
      obstacles: [
        { kind: "polygon", points: [[0, 0], [4, 0], [4, 4], [0, 4]], height: 8, fromMap: true },
        { kind: "circle", center: [-10, -10], radius: 2, height: 4 }
      ]
    });
    render(<MissionBuilderPage map={null} />);
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: /Obstacles$/ }));

    const items = screen.getByRole("list", { name: "Obstacles" }).querySelectorAll("li");
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toMatch(/1\. building/);
    expect(items[1].textContent).toMatch(/2\. circle/);

    expect(screen.queryByRole("button", { name: "Delete obstacle 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete obstacle 2" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /1\. building/ }));
    expect(screen.queryByLabelText("North (m)")).toBeNull();
    const height = screen.getByLabelText("Height (m)") as HTMLInputElement;
    fireEvent.change(height, { target: { value: "20" } });
    fireEvent.blur(height);
    expect(useErgodicDraft.getState().draft.obstacles[0]).toMatchObject({ height: 20, heightOverride: true, fromMap: true });
    expect(screen.getByRole("button", { name: /1\. building/ }).textContent).toContain("20.0 m (corrected)");
  });
});

describe("the item inspector", () => {
  const blob = { mean: [5, 5] as [number, number], altitude: 3, sigmaMajor: 3, sigmaMinor: 1.5, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 0.5 };
  const draft = () => useErgodicDraft.getState().draft;
  const enter = (label: string, text: string) => {
    const input = screen.getByLabelText(label);
    fireEvent.change(input, { target: { value: text } });
    fireEvent.blur(input);
  };
  const openStep = (step: RegExp) => {
    render(<MissionBuilderPage map={null} />);
    fireEvent.click(frameworkButton());
    fireEvent.click(screen.getByRole("button", { name: step }));
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    closeBuilder();
    useErgodicDraft.getState().reset({
      ...newDraft([0, 0]),
      area: { kind: "rect", center: [0, 0], width: 40, length: 40, rotation: 0 },
      obstacles: [
        { kind: "rect", center: [1, 2], width: 4, length: 6, rotation: 0, height: 5 },
        { kind: "circle", center: [-10, -10], radius: 2, height: 4 },
        { kind: "polygon", points: [[0, 0], [4, 0], [4, 4]], height: 3 }
      ],
      blobs: [blob, { ...blob, mean: [-5, -5] }]
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("types every parameter of a Gaussian, angles in degrees", () => {
    openStep(/Density$/);
    fireEvent.click(screen.getByRole("button", { name: /Gaussian 1/ }));

    enter("North (m)", "7.5");
    enter("East (m)", "-3");
    enter("Altitude (m)", "6");
    enter("σ major (m)", "9");
    enter("σ minor (m)", "2.5");
    enter("σ vertical (m)", "1.5");
    enter("Bearing (°)", "450");
    enter("Pitch (°)", "30");
    enter("Roll (°)", "-45");
    enter("Weight", "0.75");

    const edited = draft().blobs[0];
    expect(edited).toMatchObject({ mean: [7.5, -3], altitude: 6, sigmaMajor: 9, sigmaMinor: 2.5, sigmaVertical: 1.5, weight: 0.75 });
    expect(edited.bearing).toBeCloseTo(Math.PI / 2);
    expect(edited.pitch).toBeCloseTo(Math.PI / 6);
    expect(edited.roll).toBeCloseTo(-Math.PI / 4);
    // The rest of the mixture takes up what the weight left.
    expect(draft().blobs[1].weight).toBeCloseTo(0.25);
  });

  it("clamps pitch and altitude to what the drone accepts", () => {
    openStep(/Density$/);
    fireEvent.click(screen.getByRole("button", { name: /Gaussian 1/ }));

    enter("Pitch (°)", "120");
    expect(draft().blobs[0].pitch).toBeCloseTo(Math.PI / 2);
    enter("Altitude (m)", "500");
    expect(draft().blobs[0].altitude).toBe(draft().settings.maxAltitudeM);
  });

  it("says what a planar mission does with the 3D fields, and hides that in 3D", () => {
    openStep(/Density$/);
    fireEvent.click(screen.getByRole("button", { name: /Gaussian 1/ }));
    expect(screen.getByText(/Planar mode ignores altitude/)).toBeTruthy();

    act(() => useErgodicDraft.getState().edit({ ...draft(), settings: { ...draft().settings, commandMode: "trajectory_3d" } }));
    expect(screen.queryByText(/Planar mode ignores altitude/)).toBeNull();
  });

  it("types a rectangle's position, size and rotation", () => {
    openStep(/Obstacles$/);
    fireEvent.click(screen.getByRole("button", { name: /1\. rect/ }));

    enter("North (m)", "3");
    enter("East (m)", "4");
    enter("Length (m)", "8");
    enter("Width (m)", "5");
    enter("Rotation (°)", "90");
    enter("Height (m)", "7");

    const edited = draft().obstacles[0];
    expect(edited).toMatchObject({ kind: "rect", center: [3, 4], length: 8, width: 5, height: 7 });
    expect(edited.kind === "rect" && edited.rotation).toBeCloseTo(Math.PI / 2);
  });

  it("types a circle's radius", () => {
    openStep(/Obstacles$/);
    fireEvent.click(screen.getByRole("button", { name: /2\. circle/ }));

    enter("Radius (m)", "3.5");
    expect(draft().obstacles[1]).toMatchObject({ kind: "circle", radius: 3.5, height: 4 });
  });

  it("moves a polygon by its centre, or one vertex at a time, keeping its height", () => {
    openStep(/Obstacles$/);
    fireEvent.click(screen.getByRole("button", { name: /3\. polygon/ }));

    enter("Vertex 2 N (m)", "6");
    expect(draft().obstacles[2]).toMatchObject({ points: [[0, 0], [6, 0], [4, 4]], height: 3 });

    enter("North (m)", "10");
    const moved = draft().obstacles[2];
    expect(moved.kind === "polygon" && moved.points[0][0]).toBeCloseTo(10 - 10 / 3);
    expect(moved.height).toBe(3);
  });

  it("highlights the row of an item selected on the map, and closes", () => {
    openStep(/Density$/);
    expect(screen.queryByRole("region", { name: "Inspector" })).toBeNull();

    act(() => useErgodicDraft.getState().select({ layer: "blob", index: 1 }));
    expect(screen.getByRole("button", { name: /Gaussian 2/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Gaussian 1/ }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("region", { name: "Inspector" }).textContent).toContain("Gaussian 2");

    fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
    expect(useErgodicDraft.getState().selected).toBeNull();
    expect(screen.queryByRole("region", { name: "Inspector" })).toBeNull();
  });

  it("shows a stored mission's parameters but does not let them change", () => {
    useErgodicDraft.getState().reset(draft(), true);
    openStep(/Density$/);
    fireEvent.click(screen.getByRole("button", { name: /Gaussian 1/ }));

    // Disabled through its fieldset, which the input's own property does not reflect.
    expect(screen.getByLabelText("Bearing (°)").matches(":disabled")).toBe(true);
  });
});

describe("the selection", () => {
  const blob = { mean: [5, 5] as [number, number], altitude: 3, sigmaMajor: 3, sigmaMinor: 1.5, sigmaVertical: 1, bearing: 0, pitch: 0, roll: 0, weight: 0.5 };
  const store = () => useErgodicDraft.getState();

  beforeEach(() => {
    store().reset({ ...newDraft([0, 0]), blobs: [blob, { ...blob, mean: [-5, -5] }] });
    store().select({ layer: "blob", index: 1 });
  });

  it("survives an edit that keeps the list, and an undo of it", () => {
    store().edit({ ...store().draft, blobs: store().draft.blobs.map((other) => ({ ...other, altitude: 4 })) });
    expect(store().selected).toEqual({ layer: "blob", index: 1 });
    store().undo();
    expect(store().selected).toEqual({ layer: "blob", index: 1 });
  });

  it("clears when an item goes or comes back, since positions shift", () => {
    store().edit({ ...store().draft, blobs: store().draft.blobs.slice(1) });
    expect(store().selected).toBeNull();

    store().select({ layer: "blob", index: 0 });
    store().undo();
    expect(store().selected).toBeNull();
  });

  it("clears on a step change, a drawing tool and a new mission", () => {
    store().setStep("obstacles");
    expect(store().selected).toBeNull();

    store().select({ layer: "blob", index: 0 });
    store().setTool("blob");
    expect(store().selected).toBeNull();

    store().select({ layer: "blob", index: 0 });
    store().reset(newDraft([0, 0]));
    expect(store().selected).toBeNull();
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

  it("shows the committed number, not how it was typed", () => {
    function Controlled() {
      const [value, setValue] = useState(1);
      return <NumberField label="Field" value={value} onChange={setValue} />;
    }
    render(<Controlled />);
    const input = screen.getByLabelText("Field") as HTMLInputElement;

    type(input, "040");
    fireEvent.blur(input);
    expect(input.value).toBe("40");

    type(input, "40.0");
    fireEvent.blur(input);
    expect(input.value).toBe("40");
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
