import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageFromHash, ROUTES } from "../app/routes";
import { AppShell } from "../components/shell/AppShell";
import { useDroneStore } from "../features/drones/droneStore";
import { useBuilderStore } from "../features/missions/builderStore";

// jsdom has no WebGL: the map never loads, so the shell runs without one.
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

class FakeWebSocket {
  close() {}
}

function renderShell() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <AppShell />
    </QueryClientProvider>
  );
}

function goTo(hash: string) {
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

describe("routes", () => {
  it("opens Fly for anything but the builder's hash", () => {
    expect(pageFromHash(ROUTES.plan)).toBe("plan");
    expect(pageFromHash(ROUTES.fly)).toBe("fly");
    expect(pageFromHash("")).toBe("fly");
    expect(pageFromHash("#/nonsense")).toBe("fly");
  });
});

describe("AppShell", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } })));
    vi.stubGlobal("WebSocket", FakeWebSocket);
    window.location.hash = ROUTES.fly;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useDroneStore.setState({ drones: {}, selectedDroneId: null, websocketConnected: false });
    useBuilderStore.setState({ framework: null, droneId: undefined });
  });

  it("keeps one map across pages and swaps only the cards", () => {
    const { container } = renderShell();
    const map = container.querySelector(".drone-map");

    expect(map).toBeTruthy();
    expect(screen.getByRole("region", { name: "Fleet" })).toBeTruthy();

    goTo(ROUTES.plan);
    expect(container.querySelector(".drone-map")).toBe(map);
    expect(container.querySelectorAll(".drone-map")).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "Mission builder" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Fleet" })).toBeNull();
  });

  it("marks the current page in the rail, and offers the log toggle only in Fly", () => {
    renderShell();
    const log = () => screen.getByRole("button", { name: "Event log" }) as HTMLButtonElement;

    expect(screen.getByRole("link", { name: "Fly" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Plan" }).getAttribute("aria-current")).toBeNull();
    expect(log().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(log());
    expect(log().getAttribute("aria-pressed")).toBe("false");

    goTo(ROUTES.plan);
    expect(screen.getByRole("link", { name: "Plan" }).getAttribute("aria-current")).toBe("page");
    expect(log().disabled).toBe(true);
  });

  it("reports the live link and the gateway in the status strip", () => {
    renderShell();

    expect(screen.getByLabelText("Live link offline")).toBeTruthy();
    expect(screen.getByLabelText("Gateway offline")).toBeTruthy();
    act(() => useDroneStore.setState({ websocketConnected: true }));
    expect(screen.getByLabelText("Live link online")).toBeTruthy();
  });

  it("offers the 3D view only while a builder is open", () => {
    renderShell();
    expect(screen.queryByRole("button", { name: "3D view" })).toBeNull();

    goTo(ROUTES.plan);
    expect(screen.queryByRole("button", { name: "3D view" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Offline/ }));
    fireEvent.click(screen.getByRole("button", { name: /MPPI Ergodic Controller/ }));
    expect(screen.getByRole("button", { name: "3D view" })).toBeTruthy();

    goTo(ROUTES.fly);
    expect(screen.queryByRole("button", { name: "3D view" })).toBeNull();
  });

  it("shows the Skymule logo", () => {
    renderShell();

    expect(screen.getByRole("img", { name: "Skymule" })).toBeTruthy();
  });
});
