import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionControlCenter } from "../components/ActionControlCenter";
import { ControlSplitView } from "../components/ControlSplitView";
import { DroneInfoCard } from "../components/DroneInfoCard";
import { DroneList } from "../components/DroneList";
import { NavigationCanvas } from "../components/NavigationCanvas";
import { OperatorCanvas } from "../components/OperatorCanvas";
import { StateMachineGraph } from "../components/StateMachineGraph";
import { useDroneStore } from "../features/drones/droneStore";
import type { DroneEvent } from "../features/drones/droneTypes";
import { DRONE_STATES } from "../features/drones/stateMachine";
import { baseStatus, idleRecorder, idleStatus } from "./fixtures";

// The navigation canvas embeds a WebGL map that jsdom cannot run; its behaviour is covered in droneMap.test.tsx.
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

const baseEvent: DroneEvent = {
  id: "event-1",
  drone_id: "uav_0",
  timestamp: "2026-05-28T10:00:00.000Z",
  severity: "info",
  source: "gateway",
  message: "Takeoff complete"
};

function isDisabled(name: string | RegExp): boolean {
  return (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
}

describe("operator UI components", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useDroneStore.setState({ drones: {}, selectedDroneId: null });
  });

  it("renders selected drone identity and basic state", () => {
    const { container } = render(<DroneInfoCard status={baseStatus} />);

    expect(screen.getByText("uav_0")).toBeTruthy();
    expect(screen.queryByText("/uav_0")).toBeNull();
    expect(screen.getByText("Hold")).toBeTruthy();
    expect(container.querySelector(".drone-name-row")?.textContent).toContain("Hold");
    expect(container.querySelector(".drone-state-bubble")?.className).toBe("drone-state-bubble");
    expect(screen.getByText("OFFBOARD")).toBeTruthy();
    expect(screen.getByText("ARMED")).toBeTruthy();
    expect(screen.getByLabelText("Heartbeat 25 ms")).toBeTruthy();
    expect(container.querySelectorAll(".drone-info-grid .info-bubble-icon")).toHaveLength(3);
  });

  it("shows the localization badge when the drone reports EKF2 sources", () => {
    const localization = {
      gnss_pos: true,
      gnss_vel: true,
      ev_pos: false,
      ev_vel: false,
      ev_yaw: false,
      mag_hdg: true,
      baro_hgt: true,
      rng_hgt: false,
      yaw_aligned: true,
      dead_reckoning: false
    };
    render(<DroneInfoCard status={{ ...baseStatus, localization }} />);

    expect(screen.getByLabelText("Localization Outdoor · GPS+compass").className).toContain("info-bubble-muted");
  });

  it("renders connected discovery rows with live summary fields", () => {
    const { container } = render(<DroneList drones={[baseStatus]} selectedDroneId="uav_0" onSelect={vi.fn()} />);

    expect(screen.getByRole("button", { name: /uav_0/i }).textContent).toContain("heartbeat25 ms");
    expect(screen.getByText("CONNECTED")).toBeTruthy();
    expect(container.querySelector(".connection-badge-connected")).toBeTruthy();
  });

  it("renders an empty discovery state with no drones", () => {
    render(<DroneList drones={[]} selectedDroneId={null} onSelect={vi.fn()} />);

    expect(screen.getByText("No drones discovered")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("masks stale discovery row telemetry while keeping disconnected drones selectable", () => {
    const onSelect = vi.fn();
    render(<DroneList drones={[{ ...baseStatus, connected: false, last_heartbeat_age_ms: 2500 }]} selectedDroneId={null} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: /uav_0/i }));

    expect(onSelect).toHaveBeenCalledWith("uav_0");
    expect(screen.getByText("DISCONNECTED")).toBeTruthy();
    expect(screen.getByRole("button", { name: /uav_0/i }).textContent).toContain("heartbeatn/a");
  });

  it("masks telemetry-derived drone info while disconnected", () => {
    const { container } = render(<DroneInfoCard status={{ ...baseStatus, connected: false }} />);

    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText("Hold")).toBeNull();
    expect(container.querySelector(".drone-info-grid")).toBeNull();
  });

  it("connects with a click and disconnects after arming and holding", () => {
    vi.useFakeTimers();
    const onConnect = vi.fn();
    const onDisconnect = vi.fn();
    const { rerender } = render(
      <DroneInfoCard connected={false} status={{ ...baseStatus, connected: false }} onConnect={onConnect} onDisconnect={onDisconnect} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect selected drone" }));
    expect(onConnect).toHaveBeenCalledTimes(1);

    rerender(<DroneInfoCard connected status={baseStatus} onConnect={onConnect} onDisconnect={onDisconnect} />);
    const armDisconnect = screen.getByRole("button", { name: "Disconnect selected drone" });
    fireEvent.pointerDown(armDisconnect);
    fireEvent.pointerUp(armDisconnect);
    expect(onDisconnect).not.toHaveBeenCalled();

    const disconnect = screen.getByRole("button", { name: "Hold for 10 seconds to disconnect the selected drone" });
    fireEvent.pointerDown(disconnect);
    vi.advanceTimersByTime(9999);
    expect(onDisconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("enables exactly the commands the heartbeat allows in HOLD", () => {
    const onCommand = vi.fn();
    render(<ActionControlCenter status={baseStatus} onCommand={onCommand} />);

    expect(isDisabled("Start mission")).toBe(false);
    expect(isDisabled("Return home")).toBe(false);
    expect(isDisabled("Land")).toBe(false);
    expect(isDisabled("Takeoff disabled. Not available in HOLD")).toBe(true);
    expect(isDisabled("Hold disabled. Not available in HOLD")).toBe(true);
    expect(screen.queryByRole("button", { name: /Emergency|Offboard|Cancel/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Land" }));
    fireEvent.click(screen.getByRole("button", { name: "Start mission" }));
    expect(onCommand.mock.calls).toEqual([["land"], ["start_mission"]]);
  });

  it("offers takeoff on the ground and hold during a mission", () => {
    const onCommand = vi.fn();
    const { rerender } = render(<ActionControlCenter status={idleStatus} onCommand={onCommand} />);

    fireEvent.click(screen.getByRole("button", { name: "Takeoff" }));
    expect(isDisabled(/^Land disabled/)).toBe(true);

    rerender(<ActionControlCenter status={{ ...baseStatus, state: "MISSION", can_hold: true, can_start_mission: false }} onCommand={onCommand} />);
    fireEvent.click(screen.getByRole("button", { name: "Hold" }));

    expect(onCommand.mock.calls).toEqual([["takeoff"], ["hold"]]);
  });

  it("disables every command for a disconnected drone and says why", () => {
    render(<ActionControlCenter status={{ ...baseStatus, connected: false }} onCommand={vi.fn()} />);

    expect(isDisabled("Land disabled. Connect to the drone first")).toBe(true);
  });

  it("offers Record only when the drone runs a recorder, and says why not", () => {
    const { rerender } = render(<ActionControlCenter status={baseStatus} onCommand={vi.fn()} />);
    expect(isDisabled("Record disabled. No flight recorder on this drone")).toBe(true);

    rerender(<ActionControlCenter status={{ ...baseStatus, connected: false, recorder: idleRecorder }} onCommand={vi.fn()} />);
    expect(isDisabled("Record disabled. Connect to the drone first")).toBe(true);
  });

  it("records in any flight state: on the ground, holding or in a mission", () => {
    const onCommand = vi.fn();
    for (const status of [idleStatus, baseStatus, { ...baseStatus, state: "MISSION" }]) {
      cleanup();
      render(<ActionControlCenter status={{ ...status, recorder: idleRecorder }} onCommand={onCommand} />);
      expect(screen.getByText("Recorder ready")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Record" }));
    }
    expect(onCommand.mock.calls).toEqual([["start_recording"], ["start_recording"], ["start_recording"]]);
  });

  it("sends one command per click while the drone has not answered", async () => {
    let answer: () => void = () => undefined;
    const onCommand = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    render(<ActionControlCenter status={{ ...baseStatus, recorder: idleRecorder }} onCommand={onCommand} />);

    fireEvent.click(screen.getByRole("button", { name: "Record" }));
    expect(isDisabled("Record disabled. Waiting for the drone")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Record/ }));
    expect(onCommand).toHaveBeenCalledTimes(1);

    await act(async () => answer());
    expect(isDisabled("Record")).toBe(false);
  });

  it("follows the drone's recorder: stop while recording, then what was saved", async () => {
    const onCommand = vi.fn();
    const recording = { ...idleRecorder, recording: true, run: "20260923-091500", samples: 1520, seconds: 30.4, missions: [] };
    const { rerender } = render(<ActionControlCenter status={{ ...idleStatus, recorder: recording }} onCommand={onCommand} />);

    expect(screen.getByText("REC 20260923-091500 · 30 s · 1520 samples · waiting for a mission")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(onCommand).toHaveBeenCalledWith("stop_recording");
    await act(async () => undefined);  // the gateway answered

    const saved = { ...idleRecorder, run: "20260923-091500", path: "/home/mullet/flights/20260923-091500", detail: "stopped; 1520 samples over 1 mission(s) saved, building viewer" };
    rerender(<ActionControlCenter status={{ ...idleStatus, recorder: saved }} onCommand={onCommand} />);
    expect(screen.getByText(`${saved.detail} · ${saved.path}`)).toBeTruthy();

    const nothing = { ...idleRecorder, detail: "stopped; no mission commands arrived, nothing saved" };
    rerender(<ActionControlCenter status={{ ...idleStatus, recorder: nothing }} onCommand={onCommand} />);
    expect(screen.getByText(nothing.detail)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record" })).toBeTruthy();
  });

  it("renders the four-state strip with the current state marked", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);

    expect(container.querySelectorAll(".state-strip-node")).toHaveLength(DRONE_STATES.length);
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.getAttribute("data-state")).toBe("HOLD");
    expect(screen.getByText("Flies back above the takeoff point, then holds.")).toBeTruthy();
  });

  it("names the running transition on the TRANSITION node", () => {
    const { container } = render(<StateMachineGraph status={{ ...baseStatus, state: "TRANSITION", active_action: "return_home", can_hold: true }} />);

    expect(container.querySelector('[data-state="TRANSITION"]')?.textContent).toContain("Returning home");
  });

  it("flags an unknown state without marking any node current", () => {
    const { container } = render(<StateMachineGraph status={{ ...baseStatus, state: "MYSTERY" }} />);

    expect(screen.getByText("Gateway reported an unknown state: MYSTERY")).toBeTruthy();
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
  });

  it("renders operator action, state, and event surfaces for connected drones", () => {
    const { container } = render(
      <OperatorCanvas events={[baseEvent]} selectedDroneId="uav_0" status={baseStatus} onCommand={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} />
    );

    expect(screen.getByText("Action Control Center")).toBeTruthy();
    expect(screen.getByText("State Machine")).toBeTruthy();
    expect(screen.getByText("Event Log")).toBeTruthy();
    expect(container.querySelector(".operator-drone-area .drone-info-card")).toBeTruthy();
    expect(container.querySelector(".operator-actions-area .action-control-center")).toBeTruthy();
    expect(container.querySelector(".operator-events-area .event-list")?.textContent).toContain("Takeoff complete");
    expect(container.querySelector(".operator-state-area .state-strip")).toBeTruthy();
  });

  it("gates telemetry-dependent operator surfaces for disconnected drones", () => {
    render(
      <OperatorCanvas
        events={[baseEvent]}
        selectedDroneId="uav_0"
        status={{ ...baseStatus, connected: false }}
        onCommand={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
      />
    );

    expect(screen.queryByText("Action Control Center")).toBeNull();
    expect(screen.queryByText("State Machine")).toBeNull();
    expect(screen.queryByText("Takeoff complete")).toBeNull();
    expect(screen.getByRole("button", { name: "Connect selected drone" }).closest(".drone-info-card")).toBeTruthy();
  });

  it("keeps the operator controls before the navigation canvas in the split view", () => {
    const { container } = render(
      <ControlSplitView events={[baseEvent]} selectedDroneId="uav_0" status={baseStatus} onCommand={vi.fn()} onConnect={vi.fn()} onDisconnect={vi.fn()} />
    );

    const splitChildren = Array.from(container.querySelector(".control-split-view")?.children ?? []);

    expect(splitChildren[0]?.classList.contains("operator-canvas")).toBe(true);
    expect(splitChildren[1]?.classList.contains("navigation-canvas")).toBe(true);
  });

  it("shows local and global position in the overlay", () => {
    render(<NavigationCanvas status={baseStatus} />);

    expect(screen.getByText("Local position valid")).toBeTruthy();
    expect(screen.getByText("Lat 47.397971")).toBeTruthy();
    expect(screen.getByText("Lon 8.546164")).toBeTruthy();
    expect(screen.getByText("-2.0")).toBeTruthy();
  });
});
