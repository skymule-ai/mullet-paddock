import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CameraCard } from "../components/fly/CameraCard";
import { FlyPage } from "../components/fly/FlyPage";
import { useDroneStore } from "../features/drones/droneStore";
import { baseStatus } from "./fixtures";

const picture = () => screen.getByAltText("Live view from uav_1") as HTMLImageElement;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("the drone camera", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    useDroneStore.setState({ drones: {}, selectedDroneId: null });
  });

  it("shows a picture once it has loaded, then asks for the next", () => {
    render(<CameraCard baseUrl="http://cam" droneId="uav_1" />);
    expect(picture().hidden).toBe(true);
    const first = picture().src;
    expect(first).toContain("http://cam/frames/uav_1.jpg");

    fireEvent.load(picture());
    expect(picture().hidden).toBe(false);
    wait(100);

    expect(picture().src).not.toBe(first);
    expect(picture().hidden).toBe(false);
  });

  it("takes the picture down when the server has none, and tries again", () => {
    render(<CameraCard baseUrl="http://cam" droneId="uav_1" />);
    fireEvent.load(picture());
    wait(100);
    const refused = picture().src;
    fireEvent.error(picture());

    expect(picture().hidden).toBe(true);
    expect(screen.getByText("No video")).toBeTruthy();
    wait(1000);
    expect(picture().src).not.toBe(refused);
  });

  it("takes the picture down when the next one never arrives", () => {
    render(<CameraCard baseUrl="http://cam" droneId="uav_1" />);
    fireEvent.load(picture());
    wait(100);
    expect(picture().hidden).toBe(false);

    wait(3000);

    expect(picture().hidden).toBe(true);
  });

  it("is on the Fly page only when a camera server is configured", () => {
    useDroneStore.setState({ drones: { uav_1: { ...baseStatus, id: "uav_1" } }, selectedDroneId: "uav_1" });
    vi.stubEnv("VITE_CAMERA_URL", "");
    const { rerender } = render(<FlyPage logOpen logSize={{}} onLogResize={() => undefined} />);
    expect(screen.queryByRole("region", { name: "Drone camera" })).toBeNull();

    vi.stubEnv("VITE_CAMERA_URL", "http://cam");
    rerender(<FlyPage logOpen={false} logSize={{}} onLogResize={() => undefined} />);

    expect(screen.getByRole("region", { name: "Drone camera" })).toBeTruthy();
  });
});
