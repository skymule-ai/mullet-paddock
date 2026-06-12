import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionControlCenter } from "../components/ActionControlCenter";
import { ControlSplitView } from "../components/ControlSplitView";
import { DroneInfoCard } from "../components/DroneInfoCard";
import { DroneList } from "../components/DroneList";
import { NavigationCanvas } from "../components/NavigationCanvas";
import { OperatorCanvas } from "../components/OperatorCanvas";
import { StateMachineGraph } from "../components/StateMachineGraph";
import type { DroneEvent, DroneStatus } from "../features/drones/droneTypes";
import { DRONE_STATES } from "../features/drones/stateMachine";

const baseStatus: DroneStatus = {
  id: "uav_0",
  namespace: "/uav_0",
  connected: true,
  state: "HOVER",
  previous_state: "TAKEOFF",
  armed: true,
  offboard: true,
  local_position_valid: true,
  command_stream_active: true,
  active_action: null,
  active_goal_id: null,
  action_phase: null,
  action_feedback: null,
  action_started_at: null,
  can_cancel_action: false,
  takeoff_goal_active: false,
  land_goal_active: false,
  x: 0,
  y: 0,
  z: -2,
  yaw: 0,
  px4_nav_state: "OFFBOARD",
  px4_arming_state: "ARMED",
  last_event: null,
  last_error: null,
  last_heartbeat_age_ms: 25
};

const baseEvent: DroneEvent = {
  id: "event-1",
  drone_id: "uav_0",
  timestamp: "2026-05-28T10:00:00.000Z",
  severity: "info",
  source: "gateway",
  message: "Hover reached"
};

describe("operator UI components", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders selected drone identity and basic state", () => {
    const { container } = render(<DroneInfoCard status={baseStatus} />);

    expect(screen.getByText("uav_0")).toBeTruthy();
    expect(screen.queryByText("/uav_0")).toBeNull();
    expect(screen.getByText("Hover")).toBeTruthy();
    expect(container.querySelector(".drone-name-row")?.textContent).toContain("uav_0");
    expect(container.querySelector(".drone-name-row")?.textContent).toContain("Hover");
    expect(container.querySelector(".drone-state-bubble")?.className).toBe("drone-state-bubble");
    expect(screen.queryByText("CONNECTED")).toBeNull();
    expect(screen.getByText("OFFBOARD")).toBeTruthy();
    expect(screen.getByText("ARMED")).toBeTruthy();
    expect(screen.getByLabelText("Heartbeat 25 ms")).toBeTruthy();
    expect(screen.getByTitle("Heartbeat").textContent).toBe("25 ms");
    expect(container.querySelectorAll(".drone-info-grid .info-bubble-icon")).toHaveLength(3);
    expect(container.querySelector(".info-bubble-purple .info-bubble-icon svg")).toBeTruthy();
    expect(container.querySelector(".info-bubble-amber .info-bubble-icon svg")).toBeTruthy();
    expect(container.querySelector(".info-bubble-heartbeat .info-bubble-icon svg")).toBeTruthy();
  });

  it("renders connected discovery rows with live summary fields", () => {
    const onSelect = vi.fn();
    const { container } = render(<DroneList drones={[baseStatus]} selectedDroneId="uav_0" onSelect={onSelect} />);

    expect(screen.getByRole("button", { name: /uav_0/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /uav_0/i }).textContent).toContain("heartbeat25 ms");
    expect(screen.getByText("CONNECTED")).toBeTruthy();
    expect(container.querySelector(".connection-badge-connected")).toBeTruthy();
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.queryByText("armed")).toBeNull();
    expect(screen.queryByText("offboard")).toBeNull();
    expect(screen.queryByText("HOVER")).toBeNull();
    expect(container.querySelector(".state-dot")).toBeNull();
    expect(container.querySelector(".mini-badge")).toBeNull();
  });

  it("renders an empty discovery state with no drones", () => {
    render(<DroneList drones={[]} selectedDroneId={null} onSelect={vi.fn()} />);

    expect(screen.getByText("No drones discovered")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("masks stale discovery row telemetry while keeping disconnected drones selectable", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <DroneList
        drones={[{ ...baseStatus, connected: false, armed: true, offboard: true, last_heartbeat_age_ms: 2500 }]}
        selectedDroneId={null}
        onSelect={onSelect}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /uav_0/i }));

    expect(onSelect).toHaveBeenCalledWith("uav_0");
    expect(screen.queryByText("Disconnected")).toBeNull();
    expect(screen.getByText("DISCONNECTED")).toBeTruthy();
    expect(container.querySelector(".connection-badge-disconnected")).toBeTruthy();
    expect(screen.getByRole("button", { name: /uav_0/i }).textContent).toContain("heartbeatn/a");
    expect(screen.queryByText("NOT CONNECTED")).toBeNull();
    expect(screen.queryByText("HOVER")).toBeNull();
    expect(screen.queryByText("armed")).toBeNull();
    expect(screen.queryByText("offboard")).toBeNull();
    expect(container.querySelector(".state-dot")).toBeNull();
    expect(container.querySelector(".mini-badge")).toBeNull();
  });

  it("masks telemetry-derived drone info while disconnected", () => {
    const { container } = render(<DroneInfoCard status={{ ...baseStatus, connected: false, offboard: true, armed: true, last_heartbeat_age_ms: 2500 }} />);

    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.queryByText("NOT CONNECTED")).toBeNull();
    expect(screen.queryByText("Hover")).toBeNull();
    expect(screen.queryByText("UNKNOWN")).toBeNull();
    expect(screen.queryByLabelText("Heartbeat n/a")).toBeNull();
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
    expect(screen.queryByText("Start gateway monitoring for this drone.")).toBeNull();

    rerender(<DroneInfoCard connected status={baseStatus} onConnect={onConnect} onDisconnect={onDisconnect} />);
    const armDisconnect = screen.getByRole("button", { name: "Disconnect selected drone" });
    expect(screen.getByText("Disconnect")).toBeTruthy();
    expect(screen.queryByText("Connected. Hold for 10 seconds to disconnect.")).toBeNull();

    fireEvent.pointerDown(armDisconnect);
    fireEvent.pointerUp(armDisconnect);
    expect(onDisconnect).not.toHaveBeenCalled();
    expect(screen.getByText("Hold to Disconnect")).toBeTruthy();

    const disconnect = screen.getByRole("button", { name: "Hold for 10 seconds to disconnect the selected drone" });
    fireEvent.pointerDown(disconnect);
    vi.advanceTimersByTime(9999);
    expect(onDisconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it("renders action availability and calls normal land", () => {
    const onLand = vi.fn();
    render(
      <ActionControlCenter
        status={baseStatus}
        onCancel={vi.fn()}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={onLand}
        onTakeoff={vi.fn()}
      />
    );

    expect((screen.getByRole("button", { name: "Land" }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Disable Offboard disabled. Disable Offboard is only available from OFFBOARD_HOLD" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /Takeoff/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Enable Offboard/ })).toBeNull();
    expect((screen.getByRole("button", { name: "Cancel disabled. No active cancellable action" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("No active takeoff or land action")).toBeNull();
    expect(screen.getByRole("button", { name: /Disable Offboard disabled/ }).querySelector(".action-icon")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Land" }));
    expect(onLand).toHaveBeenCalledWith(false);
  });

  it("labels cancel generically for active offboard actions", () => {
    const onCancel = vi.fn();
    render(
      <ActionControlCenter
        status={{ ...baseStatus, active_action: "enable_offboard", can_cancel_action: true }}
        onCancel={onCancel}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={vi.fn()}
        onTakeoff={vi.fn()}
      />
    );

    const cancel = screen.getByRole("button", { name: "Cancel active action" });
    expect((cancel as HTMLButtonElement).disabled).toBe(false);
    expect(cancel.getAttribute("title")).toBe("Cancel the active action");

    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("requires arming and holding for emergency land", () => {
    vi.useFakeTimers();
    const onLand = vi.fn();
    render(
      <ActionControlCenter
        status={baseStatus}
        onCancel={vi.fn()}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={onLand}
        onTakeoff={vi.fn()}
      />
    );

    const armEmergency = screen.getByRole("button", { name: "Emergency Land" });
    fireEvent.pointerDown(armEmergency);
    fireEvent.pointerUp(armEmergency);
    vi.advanceTimersByTime(2000);

    expect(onLand).not.toHaveBeenCalled();
    expect(screen.getByText("Hold Emergency Land")).toBeTruthy();

    const emergency = screen.getByRole("button", { name: "Hold for 2 seconds to send Emergency Land" });
    fireEvent.pointerDown(emergency);
    vi.advanceTimersByTime(2000);
    expect(onLand).toHaveBeenCalledWith(true);
  });

  it("calls compact takeoff and offboard actions when available", () => {
    const onTakeoff = vi.fn();
    const onEnableOffboard = vi.fn();
    const onDisableOffboard = vi.fn();
    const { rerender } = render(
      <ActionControlCenter
        status={{ ...baseStatus, state: "READY", armed: false, offboard: false, command_stream_active: false }}
        onCancel={vi.fn()}
        onDisableOffboard={onDisableOffboard}
        onEnableOffboard={onEnableOffboard}
        onLand={vi.fn()}
        onTakeoff={onTakeoff}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Takeoff" }));
    expect(onTakeoff).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Land" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Enable Offboard" }));
    expect(onEnableOffboard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Disable Offboard" })).toBeNull();

    rerender(
      <ActionControlCenter
        status={{ ...baseStatus, state: "OFFBOARD_HOLD", armed: false, offboard: true, command_stream_active: true }}
        onCancel={vi.fn()}
        onDisableOffboard={onDisableOffboard}
        onEnableOffboard={onEnableOffboard}
        onLand={vi.fn()}
        onTakeoff={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Disable Offboard" }));
    expect(onDisableOffboard).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Enable Offboard" })).toBeNull();
  });

  it("renders the full compact state-machine graph", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);

    expect(screen.getByText("Stable hover. Land is available.")).toBeTruthy();
    expect(screen.getByRole("region", { name: /directed drone state graph/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom out state graph" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zoom in state graph" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Recenter current state" })).toBeTruthy();
    expect(screen.queryByText("Failure and safety paths")).toBeNull();

    for (const state of ["READY", "OFFBOARD_HOLD", "REQUEST_ARM", "TAKEOFF", "LANDING", "TAKEOFF_FAILED", "LAND_FAILED", "FAILSAFE_HOLD"]) {
      expect(container.querySelectorAll(`.state-graph-node[data-state="${state}"]`)).toHaveLength(1);
    }
    expect(container.querySelectorAll(".state-graph-node")).toHaveLength(DRONE_STATES.length);
  });

  it("marks current and possible state-machine nodes independently", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);

    const currentNodes = container.querySelectorAll('[data-current-state="true"]');
    expect(currentNodes).toHaveLength(1);
    expect(currentNodes[0]?.getAttribute("data-state")).toBe("HOVER");
    expect(container.querySelector('.state-graph-node-current[data-state="HOVER"]')).toBeTruthy();
    expect(container.querySelector('.state-graph-node-command[data-state="LANDING"]')).toBeTruthy();
    expect(container.querySelector('.state-graph-node[data-state="LANDING"]')?.getAttribute("data-current-state")).toBeNull();
    expect(container.querySelector('.state-graph-node[data-state="LANDING"]')?.getAttribute("data-possible-state")).toBe("true");
  });

  it("only highlights possible edges from the current state", () => {
    const readyStatus: DroneStatus = {
      ...baseStatus,
      state: "READY",
      previous_state: "INIT",
      armed: false,
      offboard: false,
      command_stream_active: false,
      px4_nav_state: "POSCTL",
      px4_arming_state: "DISARMED"
    };
    const { container } = render(<StateMachineGraph status={readyStatus} />);

    expect(container.querySelector('[data-edge-from="READY"][data-edge-to="TAKEOFF_REQUESTED"]')?.classList.contains("state-edge-active")).toBe(true);
    expect(container.querySelector('[data-edge-from="OFFBOARD_HOLD"][data-edge-to="TAKEOFF_REQUESTED"]')?.classList.contains("state-edge-active")).toBe(false);
  });

  it("renders unknown current state with all nodes and no current marker", () => {
    const { container } = render(<StateMachineGraph status={{ ...baseStatus, state: "MYSTERY" }} />);

    expect(screen.getByText("Gateway reported an unknown state: MYSTERY. Risky commands stay limited.")).toBeTruthy();
    expect(container.querySelectorAll(".state-graph-node")).toHaveLength(DRONE_STATES.length);
    expect(container.querySelector('[data-current-state="true"]')).toBeNull();
  });

  it("keeps edge labels out of the graph body and expands transition metadata by click", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);

    expect(container.querySelector(".flow-connector")).toBeNull();
    expect(screen.queryByText("Land")).toBeNull();
    expect(container.querySelector('.state-graph-node[data-state="HOVER"] .state-graph-node-id')).toBeNull();
    expect(container.querySelector('.state-graph-node[data-state="HOVER"] .state-graph-node-details')).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Expand Hover state details" }));

    expect(screen.getByText("Drone is holding position.")).toBeTruthy();
    expect(screen.getByText("ID")).toBeTruthy();
    expect(screen.getByText("HOVER")).toBeTruthy();
    expect(screen.getByText(/Severity/)).toBeTruthy();
    expect(screen.getByText(/automatic from TAKEOFF/)).toBeTruthy();
    expect(screen.getByText(/command: Land to LANDING/)).toBeTruthy();
  });

  it("provides a recenter control targeting the current state", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);

    expect(screen.getByRole("button", { name: "Recenter current state" })).toBeTruthy();
    expect(container.querySelector('[data-recenter-target="HOVER"]')).toBeTruthy();
  });

  it("supports bounded state-machine zoom controls", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);
    const zoomOut = screen.getByRole("button", { name: "Zoom out state graph" }) as HTMLButtonElement;
    const zoomIn = screen.getByRole("button", { name: "Zoom in state graph" }) as HTMLButtonElement;
    const resetZoom = screen.getByRole("button", { name: "Reset zoom" }) as HTMLButtonElement;
    const canvas = container.querySelector(".state-graph-canvas") as HTMLElement;

    expect(screen.getByLabelText("State graph zoom 85 percent")).toBeTruthy();
    expect(canvas.style.transform).toContain("scale(0.85)");
    expect(resetZoom.disabled).toBe(true);

    fireEvent.click(zoomIn);
    expect(screen.getByLabelText("State graph zoom 95 percent")).toBeTruthy();
    expect(canvas.style.transform).toContain("scale(0.95)");
    expect(resetZoom.disabled).toBe(false);

    fireEvent.click(resetZoom);
    expect(screen.getByLabelText("State graph zoom 85 percent")).toBeTruthy();

    for (let index = 0; index < 4; index += 1) {
      fireEvent.click(zoomOut);
    }
    expect(screen.getByLabelText("State graph zoom 55 percent")).toBeTruthy();
    expect(zoomOut.disabled).toBe(true);

    for (let index = 0; index < 8; index += 1) {
      fireEvent.click(zoomIn);
    }
    expect(screen.getByLabelText("State graph zoom 125 percent")).toBeTruthy();
    expect(zoomIn.disabled).toBe(true);
  });

  it("renders state-machine edges without arrow markers", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);
    const edge = container.querySelector(".state-edge");

    expect(container.querySelector("marker")).toBeNull();
    expect(edge?.getAttribute("marker-end")).toBeNull();
  });

  it("supports wheel zoom without disabling follow mode", () => {
    const { container } = render(<StateMachineGraph status={baseStatus} />);
    const viewport = screen.getByRole("region", { name: /directed drone state graph/i });
    const canvas = container.querySelector(".state-graph-canvas") as HTMLElement;
    viewport.getBoundingClientRect = vi.fn(() => ({
      bottom: 420,
      height: 400,
      left: 10,
      right: 510,
      top: 20,
      width: 500,
      x: 10,
      y: 20,
      toJSON: () => ({})
    }));

    expect(screen.getByText("Following current")).toBeTruthy();
    const transformBefore = canvas.style.transform;

    fireEvent.wheel(viewport, { clientX: 210, clientY: 140, deltaY: -100 });
    expect(screen.getByLabelText("State graph zoom 95 percent")).toBeTruthy();
    expect(canvas.style.transform).toContain("scale(0.95)");
    expect(canvas.style.transform).toContain("translate(");
    expect(canvas.style.transform).not.toBe(transformBefore);
    expect(screen.getByText("Following current")).toBeTruthy();

    for (let index = 0; index < 5; index += 1) {
      fireEvent.wheel(viewport, { clientX: 210, clientY: 140, deltaY: 100 });
    }
    expect(screen.getByLabelText("State graph zoom 55 percent")).toBeTruthy();
    expect(screen.getByText("Following current")).toBeTruthy();

    for (let index = 0; index < 10; index += 1) {
      fireEvent.wheel(viewport, { clientX: 210, clientY: 140, deltaY: -100 });
    }
    expect(screen.getByLabelText("State graph zoom 125 percent")).toBeTruthy();
    expect(screen.getByText("Following current")).toBeTruthy();
  });

  it("switches between follow and manual view around pan and recenter", () => {
    render(<StateMachineGraph status={baseStatus} />);
    const viewport = screen.getByRole("region", { name: /directed drone state graph/i });

    expect(screen.getByText("Following current")).toBeTruthy();

    fireEvent.pointerDown(viewport, { pointerId: 1, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(viewport, { pointerId: 1, clientX: 70, clientY: 60 });

    expect(screen.getByText("Manual view")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Recenter current state" }));
    expect(screen.getByText("Following current")).toBeTruthy();
  });

  it("renders operator action, state, and event surfaces for connected drones", () => {
    const { container } = render(
      <OperatorCanvas
        events={[baseEvent]}
        selectedDroneId="uav_0"
        status={baseStatus}
        onCancel={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={vi.fn()}
        onTakeoff={vi.fn()}
      />
    );

    expect(screen.getByText("Action Control Center")).toBeTruthy();
    expect(screen.getByText("State Machine")).toBeTruthy();
    expect(screen.getByText("Event Log")).toBeTruthy();
    expect(screen.getByText("Hover reached")).toBeTruthy();
    expect(container.querySelector(".operator-connected-grid")).toBeTruthy();
    expect(container.querySelector(".operator-drone-area .drone-info-card")).toBeTruthy();
    expect(container.querySelector(".operator-actions-area .action-control-center")).toBeTruthy();
    expect(container.querySelector(".operator-connection-area")).toBeNull();
    expect(container.querySelector(".connection-control")).toBeNull();
    expect(container.querySelector(".drone-info-card .disconnect-hold")).toBeTruthy();
    expect(container.querySelector(".operator-events-area .event-list")?.textContent).toContain("Hover reached");
    expect(container.querySelector(".operator-state-area .state-graph-viewport")).toBeTruthy();
  });

  it("gates telemetry-dependent operator surfaces for disconnected drones", () => {
    render(
      <OperatorCanvas
        events={[baseEvent]}
        selectedDroneId="uav_0"
        status={{ ...baseStatus, connected: false }}
        onCancel={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={vi.fn()}
        onTakeoff={vi.fn()}
      />
    );

    expect(screen.queryByText("Action Control Center")).toBeNull();
    expect(screen.queryByText("State Machine")).toBeNull();
    expect(screen.queryByText("Event Log")).toBeNull();
    expect(screen.queryByText("Hover reached")).toBeNull();
    expect(screen.queryByText("Connect to this drone to read state, actions, and events.")).toBeNull();
    expect(screen.queryByLabelText("Disconnected drone readiness gate")).toBeNull();
    expect(screen.getByText("Disconnected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect selected drone" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect selected drone" }).closest(".drone-info-card")).toBeTruthy();
  });

  it("keeps the operator controls before the navigation canvas in the split view", () => {
    const { container } = render(
      <ControlSplitView
        events={[baseEvent]}
        selectedDroneId="uav_0"
        status={baseStatus}
        onCancel={vi.fn()}
        onConnect={vi.fn()}
        onDisconnect={vi.fn()}
        onDisableOffboard={vi.fn()}
        onEnableOffboard={vi.fn()}
        onLand={vi.fn()}
        onTakeoff={vi.fn()}
      />
    );

    const splitChildren = Array.from(container.querySelector(".control-split-view")?.children ?? []);

    expect(splitChildren[0]?.classList.contains("operator-canvas")).toBe(true);
    expect(splitChildren[1]?.classList.contains("navigation-canvas")).toBe(true);
  });

  it("renders navigation placeholder and position overlay fallbacks", () => {
    render(<NavigationCanvas status={baseStatus} />);

    expect(screen.getByText("Navigation Map")).toBeTruthy();
    expect(screen.getByText("Local position valid")).toBeTruthy();
    expect(screen.getByText("Latitude n/a")).toBeTruthy();
    expect(screen.getByText("Longitude n/a")).toBeTruthy();
    expect(screen.getByText("-2.0")).toBeTruthy();
  });
});
