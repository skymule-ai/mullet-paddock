import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AgentMessage, ChatEvent } from "../api/duetto";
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
  onmessage: ((event: { data: string }) => void) | null = null;
  sent: string[] = [];
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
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

/** The shell with a chat server that has connected; `say` sends the page one of its messages. */
function renderWithAgent() {
  vi.stubEnv("VITE_AGENT_URL", "ws://agent");
  renderShell();
  const socket = FakeWebSocket.instances.find(({ url }) => url === "ws://agent")!;
  act(() => socket.onopen?.());
  return { socket, say: (message: AgentMessage) => act(() => socket.onmessage?.({ data: JSON.stringify(message) })) };
}

/** The chat's messages on the notification store, whichever one the pill shows. */
const notices = () => useNotificationStore.getState().items.map(({ level, message }) => [level, message]);
const chatButton = () => screen.getByRole("button", { name: "Chat" }) as HTMLButtonElement;

// jsdom loads no CSS, so the tokens ChatResizer reads are set here.
const TOKENS = { "--chat-width": "360px", "--rail-width": "52px", "--stage-min-width": "860px" };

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
  const EMPTY_CHAT = useChatStore.getState();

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
    useChatStore.setState(EMPTY_CHAT, true);
    document.documentElement.removeAttribute("style");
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

  it("keeps Stop on every page while the agent is connected, chat closed", () => {
    const { socket } = renderWithAgent();
    const stop = () => screen.queryByRole("button", { name: "Stop all drones" });

    expect(screen.queryByRole("complementary", { name: "Chat" })).toBeNull();
    goTo(ROUTES.plan);
    fireEvent.click(stop()!);
    expect(socket.sent).toEqual(['{"type":"stop"}']);

    act(() => socket.onclose?.());
    expect(stop()).toBeNull();
  });

  it("has no Stop pill without an agent", () => {
    vi.stubEnv("VITE_AGENT_URL", "");
    useChatStore.setState({ connected: true });
    renderShell();

    expect(screen.queryByRole("button", { name: "Stop all drones" })).toBeNull();
  });

  it("says how a stop went when the chat is closed, and a failed one even when it is open", () => {
    const { say } = renderWithAgent();

    say({ type: "history", events: [{ type: "stopped", ok: false, summary: "old" }] });
    expect(notices()).toEqual([]);

    say({ type: "stopped", ok: true, summary: "uav_1: hold sent\nuav_2: hold sent" });
    say({ type: "stopped", ok: false, summary: "uav_1: no answer" });
    expect(notices()).toEqual([
      ["neutral", "Stopped: uav_1: hold sent; uav_2: hold sent"],
      ["urgent", "Stop failed: uav_1: no answer"]
    ]);

    useNotificationStore.setState({ items: [] });
    fireEvent.click(chatButton());
    say({ type: "stopped", ok: true, summary: "uav_1: hold sent" });
    expect(notices()).toEqual([]);
    say({ type: "stopped", ok: false, summary: "uav_1: no answer" });
    expect(notices()).toEqual([["urgent", "Stop failed: uav_1: no answer"]]);
  });

  it("raises a flight waiting for approval while the chat is closed", () => {
    const { socket, say } = renderWithAgent();
    const waiting = [["warning", "The chat waits for your approval"]];
    const request: ChatEvent = { type: "approval", id: "a1", calls: ["takeoff"] };

    say({ type: "history", events: [request] });
    expect(notices()).toEqual(waiting);
    fireEvent.click(chatButton());
    expect(notices()).toEqual([]);
    fireEvent.click(chatButton());
    expect(notices()).toEqual(waiting);

    say({ type: "approval_closed", id: "a1", approved: true });
    expect(notices()).toEqual([]);

    say({ ...request, id: "a2" });
    act(() => socket.onclose?.());
    expect(notices()).toEqual([]);
  });

  it("resizes the chat by keys and by dragging, within its bounds, and keeps the width", () => {
    Object.entries(TOKENS).forEach(([name, value]) => document.documentElement.style.setProperty(name, value));
    vi.stubGlobal("innerWidth", 1366);
    renderWithAgent();
    fireEvent.click(chatButton());
    const shell = document.querySelector<HTMLElement>(".shell")!;
    const handle = () => screen.getByRole("separator", { name: "Resize chat" });
    const requested = () => shell.style.getPropertyValue("--chat-requested");
    // No layout in jsdom: the chat is as wide as was asked, as CSS would make it.
    const layOut = () => {
      screen.getByRole("complementary", { name: "Chat" }).getBoundingClientRect = () => ({ width: parseFloat(requested()) || 360 }) as DOMRect;
    };
    layOut();
    handle().setPointerCapture = () => undefined;
    const press = (key: string) => fireEvent.keyDown(handle(), { key });

    expect([handle().getAttribute("aria-valuemin"), handle().getAttribute("aria-valuemax")]).toEqual(["360", "454"]);
    press("ArrowRight");
    expect(requested()).toBe("360px");
    press("ArrowLeft");
    expect(requested()).toBe("380px");

    // jsdom has no PointerEvent, so fireEvent.pointer* would drop the button and position.
    const pointer = (type: string, clientX: number) => fireEvent(handle(), new MouseEvent(type, { bubbles: true, button: 0, clientX }));

    pointer("pointerdown", 900);
    pointer("pointermove", 100);
    expect(requested()).toBe("454px");
    pointer("pointermove", 910);
    expect(requested()).toBe("370px");
    pointer("pointermove", 2000);
    expect(requested()).toBe("360px");
    fireEvent.lostPointerCapture(handle());
    pointer("pointermove", 100);
    expect(requested()).toBe("360px");

    press("ArrowLeft");
    fireEvent.click(chatButton());
    fireEvent.click(chatButton());
    expect(requested()).toBe("380px");
  });

  it("widens the event log's column and lengthens its lines, within bounds, and keeps them across pages", () => {
    Object.entries({ ...TOKENS, "--side-card-width": "280px" }).forEach(([name, value]) => document.documentElement.style.setProperty(name, value));
    renderShell();
    act(() =>
      useDroneStore.setState({ events: [{ id: "e", drone_id: "", timestamp: "2026-05-28T10:00:00.000Z", severity: "info", source: "x", message: "y" }] })
    );
    const box = (rect: Partial<DOMRect>) => () => rect as DOMRect;
    const place = (selector: string, rect: Partial<DOMRect>) => (document.querySelector(selector)!.getBoundingClientRect = box(rect));
    const press = (name: string, key: string) => fireEvent.keyDown(screen.getByRole("separator", { name }), { key });
    const width = () => document.querySelector<HTMLElement>(".stage")!.style.getPropertyValue("--side-requested");
    const height = () => document.querySelector<HTMLElement>(".event-lines")!.style.height;
    place(".fly", { width: 1314 });
    place(".fly-right", { width: 725, bottom: 700 });
    place(".event-log", { bottom: 600 });
    place(".event-lines", { height: 90 });

    press("Resize event log width", "ArrowLeft");
    expect(width()).toBe("734px");
    press("Resize event log width", "ArrowRight");
    expect(width()).toBe("705px");
    press("Resize event log height", "ArrowDown");
    expect(height()).toBe("110px");
    place(".event-lines", { height: 180 });
    place(".event-log", { bottom: 695 });
    press("Resize event log height", "ArrowDown");
    expect(height()).toBe("185px");

    goTo(ROUTES.plan);
    goTo(ROUTES.fly);
    expect([width(), height()]).toEqual(["705px", "185px"]);
  });

  it("shows the Skymule logo", () => {
    renderShell();

    expect(screen.getByRole("img", { name: "Skymule" })).toBeTruthy();
  });
});
