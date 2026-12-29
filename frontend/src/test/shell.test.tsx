import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pageFromHash, ROUTES } from "../app/routes";
import { AppShell } from "../components/shell/AppShell";
import { useChatStore } from "../features/chat/chatStore";
import { useDroneStore } from "../features/drones/droneStore";
import { useBuilderStore } from "../features/missions/builderStore";
import { useNotificationStore } from "../features/notifications/notificationStore";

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
  static instances: FakeWebSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() {
    FakeWebSocket.instances.push(this);
  }
  close() {
    this.onclose?.();
  }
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
    FakeWebSocket.instances = [];
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    useDroneStore.setState({ drones: {}, selectedDroneId: null, websocketConnected: false, events: [] });
    useNotificationStore.setState({ items: [] });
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

  it("reports the live link and the gateway at the bottom of the rail", () => {
    renderShell();
    const rail = within(screen.getByRole("navigation", { name: "Main" }));

    expect(rail.getByLabelText("Live link offline")).toBeTruthy();
    expect(rail.getByLabelText("Gateway offline")).toBeTruthy();
    act(() => useDroneStore.setState({ websocketConnected: true }));
    expect(rail.getByLabelText("Live link online")).toBeTruthy();
    expect(document.querySelector("header, time")).toBeNull();
  });

  it("stays quiet until the gateway answers or fails", () => {
    renderShell();

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("raises an offline gateway once the health check fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("refused"))));
    renderShell();

    expect((await screen.findByRole("alert")).textContent).toContain("Gateway offline");
  });

  it("raises a lost live link once per outage, so a dismissal lasts until it returns", () => {
    vi.useFakeTimers();
    renderShell();
    const [first] = FakeWebSocket.instances;
    act(() => first.onopen?.());
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => first.onclose?.());
    expect(screen.getByRole("alert").textContent).toContain("Live link lost");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();

    // A failed reconnect closes again.
    act(() => {
      vi.advanceTimersByTime(600);
    });
    act(() => FakeWebSocket.instances[1].onclose?.());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useDroneStore.getState().events.filter((event) => event.message === "Live link lost")).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1100);
    });
    act(() => FakeWebSocket.instances[2].onopen?.());
    expect(useDroneStore.getState().websocketConnected).toBe(true);
    act(() => FakeWebSocket.instances[2].onclose?.());
    expect(screen.getByRole("alert").textContent).toContain("Live link lost");
  });

  it("raises nothing when the shell closes its own socket", () => {
    const { unmount } = renderShell();
    act(() => FakeWebSocket.instances[0].onopen?.());

    unmount();

    expect(useNotificationStore.getState().items).toEqual([]);
    expect(useDroneStore.getState().events).toEqual([]);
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

  it("has no chat unless a server is configured", () => {
    vi.stubEnv("VITE_AGENT_URL", "");
    renderShell();

    expect(screen.queryByRole("button", { name: "Chat" })).toBeNull();
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("opens the chat only while the agent is online, and can close it after", () => {
    vi.stubEnv("VITE_AGENT_URL", "ws://agent");
    renderShell();
    const chat = () => screen.getByRole("button", { name: "Chat" }) as HTMLButtonElement;
    expect(chat().disabled).toBe(true);

    act(() => useChatStore.setState({ connected: true }));
    fireEvent.click(chat());
    expect(screen.getByRole("complementary", { name: "Chat" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Fleet" })).toBeTruthy();

    act(() => useChatStore.setState({ connected: false }));
    fireEvent.click(chat());
    expect(screen.queryByRole("complementary", { name: "Chat" })).toBeNull();
    expect(chat().disabled).toBe(true);
  });

  it("shows the Skymule logo", () => {
    renderShell();

    expect(screen.getByRole("img", { name: "Skymule" })).toBeTruthy();
  });
});
