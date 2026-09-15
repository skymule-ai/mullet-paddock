import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionControlCenter } from "../components/ActionControlCenter";
import { ControlSplitView } from "../components/ControlSplitView";
import { DroneInfoCard } from "../components/DroneInfoCard";
import { DroneList } from "../components/DroneList";
import { MissionBuilder } from "../components/MissionBuilder";
import { NavigationCanvas } from "../components/NavigationCanvas";
import { OperatorCanvas } from "../components/OperatorCanvas";
import { StateMachineGraph } from "../components/StateMachineGraph";
import { useDroneStore } from "../features/drones/droneStore";
import type { DroneEvent } from "../features/drones/droneTypes";
import { DRONE_STATES } from "../features/drones/stateMachine";
import { baseStatus, idleStatus } from "./fixtures";

// The navigation canvas embeds a WebGL map that jsdom cannot run; its behaviour is covered in droneMap.test.tsx.
vi.mock("maplibre-gl", () => ({
  Map: class {
    touchZoomRotate = { disableRotation: () => undefined };
    on() {}
    getSource() {
      return undefined;
    }
    remove() {}
  },
  Marker: class {},
  LngLatBounds: class {}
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

  it("renders the mission builder shell over the map", () => {
    const { container } = render(<MissionBuilder />);

    expect(container.querySelector(".mission-builder .drone-map")).toBeTruthy();
    expect(screen.getByText("No mission frameworks discovered")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deploy" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("#/");
  });

  it("shows the selected drone's frameworks and their preflight checklist", () => {
    useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0" });
    render(<MissionBuilder />);

    expect(screen.getByRole("combobox", { name: "Mission framework" })).toBeTruthy();
    expect(screen.getByText("READY")).toBeTruthy();
    expect(screen.getByText("dry_run: ok (20 s)")).toBeTruthy();
    // Deploy stays off until there is a spec to send.
    expect(isDisabled("Deploy")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Mission spec" }), { target: { value: "{}" } });
    expect(isDisabled("Deploy")).toBe(false);
  });

  it("shows local and global position in the overlay", () => {
    render(<NavigationCanvas status={baseStatus} />);

    expect(screen.getByText("Local position valid")).toBeTruthy();
    expect(screen.getByText("Lat 47.397971")).toBeTruthy();
    expect(screen.getByText("Lon 8.546164")).toBeTruthy();
    expect(screen.getByText("-2.0")).toBeTruthy();
  });
});
