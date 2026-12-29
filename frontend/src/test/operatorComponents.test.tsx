import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandPanel } from "../components/fly/CommandPanel";
import { DroneCard } from "../components/fly/DroneCard";
import { FleetCard } from "../components/fly/FleetCard";
import { FlyPage } from "../components/fly/FlyPage";
import { StateStrip } from "../components/fly/StateStrip";
import { NotificationPill } from "../components/shell/NotificationPill";
import { useDroneStore } from "../features/drones/droneStore";
import { useNotificationStore } from "../features/notifications/notificationStore";
import type { DroneEvent } from "../features/drones/droneTypes";
import { DRONE_STATES } from "../features/drones/stateMachine";
import { baseStatus, idleRecorder, idleStatus } from "./fixtures";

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
    vi.unstubAllGlobals();
    useDroneStore.setState({ drones: {}, selectedDroneId: null, events: [] });
    useNotificationStore.setState({ items: [] });
  });

  it("renders selected drone identity and basic state", () => {
    render(<DroneCard status={baseStatus} />);

    expect(screen.getByText("uav_0")).toBeTruthy();
    expect(screen.queryByText("/uav_0")).toBeNull();
    expect(screen.getByTestId("drone-state").textContent).toBe("Hold");
    expect(screen.getByText("OFFBOARD")).toBeTruthy();
    expect(screen.getByText("ARMED")).toBeTruthy();
    expect(screen.getByLabelText("Heartbeat 25 ms")).toBeTruthy();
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
    render(<DroneCard status={{ ...baseStatus, localization }} />);

    expect(screen.getByLabelText("Localization Outdoor · GPS+compass").getAttribute("data-tone")).toBe("muted");
  });

  it("renders discovery rows with live summary fields", () => {
    render(<FleetCard drones={[baseStatus]} selectedDroneId="uav_0" onSelect={vi.fn()} />);

    const row = screen.getByRole("button", { name: /uav_0/i });
    expect(row.textContent).toContain("25 ms");
    expect(row.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders an empty discovery state with no drones", () => {
    render(<FleetCard drones={[]} selectedDroneId={null} onSelect={vi.fn()} />);

    expect(screen.getByText("No drones discovered")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("selects a drone when its row is clicked", () => {
    const onSelect = vi.fn();
    render(<FleetCard drones={[baseStatus]} selectedDroneId={null} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: /uav_0/i }));

    expect(onSelect).toHaveBeenCalledWith("uav_0");
  });

  it("enables exactly the commands the heartbeat allows in HOLD", () => {
    const onCommand = vi.fn();
    render(<CommandPanel status={baseStatus} onCommand={onCommand} />);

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
    const { rerender } = render(<CommandPanel status={idleStatus} onCommand={onCommand} />);

    fireEvent.click(screen.getByRole("button", { name: "Takeoff" }));
    expect(isDisabled(/^Land disabled/)).toBe(true);

    rerender(<CommandPanel status={{ ...baseStatus, state: "MISSION", can_hold: true, can_start_mission: false }} onCommand={onCommand} />);
    fireEvent.click(screen.getByRole("button", { name: "Hold" }));

    expect(onCommand.mock.calls).toEqual([["takeoff"], ["hold"]]);
  });

  it("offers Record only when the drone runs a recorder, and says why not", () => {
    render(<CommandPanel status={baseStatus} onCommand={vi.fn()} />);
    expect(isDisabled("Record disabled. No flight recorder on this drone")).toBe(true);
  });

  it("records in any flight state: on the ground, holding or in a mission", () => {
    const onCommand = vi.fn();
    for (const status of [idleStatus, baseStatus, { ...baseStatus, state: "MISSION" }]) {
      cleanup();
      render(<CommandPanel status={{ ...status, recorder: idleRecorder }} onCommand={onCommand} />);
      expect(screen.getByText("Recorder ready")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Record" }));
    }
    expect(onCommand.mock.calls).toEqual([["start_recording"], ["start_recording"], ["start_recording"]]);
  });

  it("sends one command per click while the drone has not answered", async () => {
    let answer: () => void = () => undefined;
    const onCommand = vi.fn(() => new Promise<void>((resolve) => (answer = resolve)));
    render(<CommandPanel status={{ ...baseStatus, recorder: idleRecorder }} onCommand={onCommand} />);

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
    const { rerender } = render(<CommandPanel status={{ ...idleStatus, recorder: recording }} onCommand={onCommand} />);

    expect(screen.getByText("REC 20260923-091500 · 30 s · 1520 samples · waiting for a mission")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(onCommand).toHaveBeenCalledWith("stop_recording");
    await act(async () => undefined);  // the gateway answered

    const saved = { ...idleRecorder, run: "20260923-091500", path: "/home/mullet/flights/20260923-091500", detail: "stopped; 1520 samples over 1 mission(s) saved, building viewer" };
    rerender(<CommandPanel status={{ ...idleStatus, recorder: saved }} onCommand={onCommand} />);
    expect(screen.getByText(`${saved.detail} · ${saved.path}`)).toBeTruthy();

    const nothing = { ...idleRecorder, detail: "stopped; no mission commands arrived, nothing saved" };
    rerender(<CommandPanel status={{ ...idleStatus, recorder: nothing }} onCommand={onCommand} />);
    expect(screen.getByText(nothing.detail)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Record" })).toBeTruthy();
  });

  it("renders the four-state strip with the current state marked", () => {
    const { container } = render(<StateStrip status={baseStatus} />);

    expect(within(screen.getByRole("list", { name: "Drone states" })).getAllByRole("listitem")).toHaveLength(DRONE_STATES.length);
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.getAttribute("data-state")).toBe("HOLD");
    expect(screen.getByText("Airborne, holding position.")).toBeTruthy();
  });

  it("names the running transition", () => {
    const { container } = render(<StateStrip status={{ ...baseStatus, state: "TRANSITION", active_action: "return_home", can_hold: true }} />);

    expect(container.querySelector(".state-detail")?.textContent).toBe("Returning home");
  });

  it("flags an unknown state without marking any node current", () => {
    const { container } = render(<StateStrip status={{ ...baseStatus, state: "MYSTERY" }} />);

    expect(screen.getByText("Gateway reported an unknown state: MYSTERY")).toBeTruthy();
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
  });

  it("marks the command that moves the flight forward, and none while the drone is busy", () => {
    const recommended = () => screen.getAllByRole("button").filter((button) => button.getAttribute("aria-description"));
    const { rerender } = render(<CommandPanel status={idleStatus} onCommand={vi.fn()} />);
    expect(recommended().map((button) => button.textContent)).toEqual(["Takeoff"]);

    rerender(<CommandPanel status={baseStatus} onCommand={vi.fn()} />);
    expect(recommended().map((button) => button.textContent)).toEqual(["Start mission"]);

    rerender(<CommandPanel status={{ ...baseStatus, state: "MISSION", can_start_mission: false }} onCommand={vi.fn()} />);
    expect(recommended()).toHaveLength(0);
  });

  it("describes what an enabled command does", () => {
    render(<CommandPanel status={baseStatus} onCommand={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Return home" }).getAttribute("title")).toBe("Flies back above the takeoff point, then holds.");
  });

  it("says in text why a mission cannot start, with the way to fix it", () => {
    render(<CommandPanel status={{ ...baseStatus, missions: [] }} onCommand={vi.fn()} />);

    const notes = within(screen.getByRole("list", { name: "Command status" }));
    expect(notes.getByText("No mission READY: deploy one in Plan.")).toBeTruthy();
    expect(notes.getByRole("link", { name: /Plan a mission/ }).getAttribute("href")).toBe("#/mission-builder");
  });

  it("does not send the operator to Plan when the drone holds a mission it just won't accept yet", () => {
    render(<CommandPanel status={{ ...baseStatus, can_start_mission: false }} onCommand={vi.fn()} />);

    const notes = within(screen.getByRole("list", { name: "Command status" }));
    expect(notes.getByText("The drone is not accepting a mission right now.")).toBeTruthy();
    expect(notes.queryByRole("link")).toBeNull();
  });

  it("keeps a stale command stream warning next to the commands", () => {
    render(<CommandPanel status={{ ...baseStatus, state: "MISSION", command_stream_active: false }} onCommand={vi.fn()} />);

    expect(within(screen.getByRole("list", { name: "Command status" })).getByText("Command stream stale")).toBeTruthy();
  });

  it("writes nothing above the commands when there is no reason to give", () => {
    render(<CommandPanel status={baseStatus} onCommand={vi.fn()} />);

    expect(screen.queryByRole("list", { name: "Command status" })).toBeNull();
  });

  describe("the Fly page", () => {
    const flyWith = (status: typeof baseStatus) => {
      useDroneStore.setState({ drones: { uav_0: status }, selectedDroneId: "uav_0", events: [baseEvent] });
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);
    };

    it("shows commands, state and events for a selected drone", () => {
      flyWith(baseStatus);

      expect(screen.getByRole("region", { name: "Commands" })).toBeTruthy();
      expect(screen.getByRole("region", { name: "Drone state machine" })).toBeTruthy();
      expect(within(screen.getByRole("region", { name: "Event Log" })).getByText("Takeoff complete")).toBeTruthy();
    });

    it("shows no commands or state without a selected drone, but keeps the log", () => {
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: null, events: [baseEvent] });
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);

      expect(screen.queryByRole("region", { name: "Commands" })).toBeNull();
      expect(screen.queryByRole("region", { name: "Drone state machine" })).toBeNull();
      expect(within(screen.getByRole("region", { name: "Event Log" })).getByText("Takeoff complete")).toBeTruthy();
    });

    it("shows the loaded mission and offers no way to Plan while one can fly", () => {
      flyWith(baseStatus);

      const card = within(screen.getByRole("region", { name: "Mission" }));
      expect(card.getByText("READY")).toBeTruthy();
      expect(card.queryByRole("link")).toBeNull();
    });

    it("offers the way to Plan when the drone has nothing to fly", () => {
      flyWith({ ...baseStatus, missions: [] });

      const card = within(screen.getByRole("region", { name: "Mission" }));
      expect(card.getByText("No mission framework running on this drone")).toBeTruthy();
      expect(card.getByRole("link", { name: /Plan a mission/ }).getAttribute("href")).toBe("#/mission-builder");
    });

    it("raises a rejected command on the pill even with the event log hidden", async () => {
      const rejected = { accepted: false, drone_id: "uav_0", action: "land", message: "not airborne", goal_id: null };
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rejected), { headers: { "Content-Type": "application/json" } })));
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0", events: [] });
      render(
        <>
          <FlyPage logOpen={false} logSize={{}} onLogResize={() => undefined} />
          <NotificationPill />
        </>
      );

      fireEvent.click(screen.getByRole("button", { name: /Return home/i }));

      expect((await screen.findByRole("status")).textContent).toContain("uav_0: land rejected: not airborne");
      // The gateway logs the rejection; the page does not log it a second time.
      expect(useDroneStore.getState().events).toEqual([]);
    });

    it("shows fleet-wide events beside the selected drone's, and not another drone's", () => {
      const others = [
        { ...baseEvent, id: "event-2", drone_id: "", message: "Gateway offline" },
        { ...baseEvent, id: "event-3", drone_id: "uav_1", message: "Other drone" }
      ];
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0", events: others });
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);

      const log = within(screen.getByRole("region", { name: "Event Log" }));
      expect(log.getByText("Gateway offline")).toBeTruthy();
      expect(log.queryByText("Other drone")).toBeNull();
    });

    it("writes each event as one line: time, drone, source, message", () => {
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0", events: [{ ...baseEvent, severity: "warning" }] });
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);

      const line = within(screen.getByRole("region", { name: "Event Log" })).getByRole("listitem");
      expect(line.textContent).toBe("10:00:00Zuav_0gatewayTakeoff complete");
      expect(line.dataset.severity).toBe("warning");
    });

    it("copies the whole log, other drones' events too, and says when the browser refuses", async () => {
      const writeText = vi.fn(async (_text: string) => undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      const other = { ...baseEvent, id: "event-2", drone_id: "uav_1", message: "Other drone" };
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0", events: [baseEvent, other] });
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);

      fireEvent.click(screen.getByRole("button", { name: "Copy all, every drone" }));
      expect(await screen.findByRole("button", { name: "Copied" })).toBeTruthy();
      const lines = writeText.mock.calls[0]![0].split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain("uav_1");
      expect(lines[1]).toContain("Other drone");

      cleanup();
      writeText.mockRejectedValueOnce(new Error("denied"));
      render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy all, every drone" }));
      await waitFor(() => expect(useNotificationStore.getState().items[0]?.message).toContain("did not allow the copy"));
    });

    it("hides the event log when it is toggled off", () => {
      useDroneStore.setState({ drones: { uav_0: baseStatus }, selectedDroneId: "uav_0", events: [baseEvent] });
      render(<FlyPage logOpen={false} logSize={{}} onLogResize={() => undefined} />);

      expect(screen.queryByText("Takeoff complete")).toBeNull();
    });
  });

  it("shows where each drone is in its own row, and says why when the position is not good", () => {
    const lost = { ...baseStatus, id: "uav_1", local_position_valid: false };
    const indoor = { ...baseStatus, id: "uav_2", global_position_valid: false, x: null, yaw: null };
    render(<FleetCard drones={[{ ...baseStatus, yaw: -Math.PI / 2, lon: -1.500212 }, lost, indoor]} selectedDroneId={null} onSelect={vi.fn()} />);
    const row = (id: string) => screen.getByRole("button", { name: new RegExp(id) });
    const tone = (id: string) => row(id).querySelector(".fleet-position")!.getAttribute("data-tone");

    expect(row("uav_0").textContent).toContain("x 0.0  y 0.0\nz -2.0  yaw 270°");
    expect(row("uav_0").textContent).toContain("47.39797° N\n1.50021° W");
    expect([tone("uav_0"), tone("uav_1"), tone("uav_2")]).toEqual(["ok", "bad", "warn"]);
    expect(row("uav_1").textContent).toContain("Local position not valid");
    expect(row("uav_2").textContent).toContain("x n/a");
    expect(row("uav_2").textContent).toContain("yaw n/a");
    expect(row("uav_2").textContent).toContain("lat n/a");
    expect(row("uav_2").textContent).toContain("No global position");
    expect(row("uav_0").querySelector(".fleet-problem")).toBeNull();
  });
});
