import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotificationPill } from "../components/shell/NotificationPill";
import { useDroneStore } from "../features/drones/droneStore";
import { clearNotification, NOTIFICATION_LEVELS, notify, useNotificationStore } from "../features/notifications/notificationStore";
import { watchFleet } from "../features/notifications/watchFleet";
import { baseStatus, readyMission } from "./fixtures";

const raise = (...args: Parameters<typeof notify>) => act(() => notify(...args));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const pillText = () => document.querySelector(".notification-pill")?.textContent ?? null;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useNotificationStore.setState({ items: [] });
  useDroneStore.setState({ drones: {}, events: [], selectedDroneId: null });
});

describe("the notification pill", () => {
  it("is absent with nothing to say, and marks every level with its own dot", () => {
    const { container } = render(<NotificationPill />);
    expect(container.firstChild).toBeNull();

    for (const level of NOTIFICATION_LEVELS) {
      raise({ key: "one", level, message: level });
      expect(container.querySelector(".notification-pill")?.getAttribute("data-level")).toBe(level);
    }
  });

  it("announces urgent as an alert and the rest as a status", () => {
    render(<NotificationPill />);

    raise({ key: "a", level: "warning", message: "Careful" });
    expect(screen.getByRole("status").textContent).toContain("Careful");
    expect(screen.queryByRole("alert")).toBeNull();

    raise({ key: "b", level: "urgent", message: "Now" });
    expect(screen.getByRole("alert").textContent).toContain("Now");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the most severe, the newest within a level, and counts the rest", () => {
    render(<NotificationPill />);

    raise({ key: "a", level: "warning", message: "First" });
    raise({ key: "b", level: "urgent", message: "Worst" });
    raise({ key: "c", level: "positive", message: "Fine" });
    expect(pillText()).toContain("Worst");
    expect(screen.getByLabelText("2 more waiting").textContent).toBe("+2");

    raise({ key: "d", level: "urgent", message: "Newest" });
    expect(pillText()).toContain("Newest");
  });

  it("updates a keyed message in place and takes it down when cleared", () => {
    render(<NotificationPill />);

    raise({ key: "gateway", level: "warning", message: "Slow" });
    raise({ key: "gateway", level: "urgent", message: "Gone" });
    expect(useNotificationStore.getState().items).toHaveLength(1);
    expect(pillText()).toContain("Gone");

    act(() => clearNotification("gateway"));
    expect(pillText()).toBeNull();
  });

  it("leaves the state alone when telemetry repeats a message or clears nothing", () => {
    notify({ key: "gateway", level: "urgent", message: "Gone" });
    const { items } = useNotificationStore.getState();
    const logged = useDroneStore.getState().events.length;

    notify({ key: "gateway", level: "urgent", message: "Gone" });
    clearNotification("nothing-up");

    expect(useNotificationStore.getState().items).toBe(items);
    expect(useDroneStore.getState().events).toHaveLength(logged);
  });

  it("times out an unkeyed message, but neither a keyed nor an urgent one", () => {
    render(<NotificationPill />);

    raise({ level: "positive", message: "Done" });
    wait(4900);
    expect(pillText()).toContain("Done");
    wait(200);
    expect(pillText()).toBeNull();

    raise({ key: "a", level: "warning", message: "Lasting" });
    wait(60000);
    expect(pillText()).toContain("Lasting");
    act(() => clearNotification("a"));

    raise({ level: "urgent", message: "Serious" });
    wait(60000);
    expect(pillText()).toContain("Serious");
  });

  it("holds a message waiting behind an urgent one until it can be seen", () => {
    render(<NotificationPill />);

    raise({ key: "gateway", level: "urgent", message: "Gone" });
    raise({ level: "warning", message: "Rejected" });
    wait(60000);
    expect(pillText()).toContain("+1");

    act(() => clearNotification("gateway"));
    expect(pillText()).toContain("Rejected");
    wait(5100);
    expect(pillText()).toBeNull();
  });

  it("keeps a dismissed urgent message in the event log, unless the gateway logs its cause", () => {
    render(<NotificationPill />);

    raise({ level: "urgent", message: "Live link lost" });
    raise({ level: "urgent", message: "Heartbeat lost: uav_0", unlogged: true });
    raise({ level: "warning", message: "Not logged from here" });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(pillText()).toContain("Live link lost");
    expect(useDroneStore.getState().events.map((event) => [event.drone_id, event.message, event.severity])).toEqual([["", "Live link lost", "error"]]);
  });
});

describe("watching the fleet", () => {
  let stop: () => void;
  const ingest = (status: typeof baseStatus) => useDroneStore.getState().ingestMessage({ type: "drone_status", data: status });
  const remove = () => useDroneStore.getState().ingestMessage({ type: "drone_removed", data: { drone_id: "uav_0", reason: "Heartbeat stale" } });
  const messages = () => useNotificationStore.getState().items.map((item) => item.message);

  beforeEach(() => {
    stop = watchFleet();
  });

  afterEach(() => stop());

  it("raises a lost heartbeat on a connected drone, and clears it when the drone returns", () => {
    ingest(baseStatus);
    expect(messages()).toEqual([]);

    remove();
    expect(messages()).toEqual(["Heartbeat lost: uav_0"]);
    // The gateway logs the loss itself; the pill only raises it.
    expect(useDroneStore.getState().events).toEqual([]);

    ingest(baseStatus);
    expect(messages()).toEqual([]);
  });

  it("raises it too when the drone goes missing from a poll", () => {
    ingest(baseStatus);

    useDroneStore.getState().setInitialDrones([]);

    expect(messages()).toEqual(["Heartbeat lost: uav_0"]);
  });

  it("stays quiet about a drone the operator disconnected", () => {
    ingest({ ...baseStatus, connected: false });

    remove();

    expect(messages()).toEqual([]);
  });

  it("does not raise a dismissed heartbeat again on later telemetry", () => {
    ingest(baseStatus);
    ingest({ ...baseStatus, id: "uav_1" });
    remove();
    useNotificationStore.setState({ items: [] });

    ingest({ ...baseStatus, id: "uav_1", yaw: 1 });

    expect(messages()).toEqual([]);
  });

  it("announces a mission once when it becomes READY, not one already READY on arrival", () => {
    const preparing = { ...baseStatus, missions: [{ ...readyMission, state: "PREPARING" }] };
    const ready = { ...baseStatus, missions: [readyMission] };

    ingest(ready);
    ingest({ ...ready, id: "uav_1" });
    expect(messages()).toEqual([]);

    ingest(preparing);
    ingest(ready);
    ingest(ready);

    expect(messages()).toEqual(["uav_0: mission field-a READY"]);
  });
});
