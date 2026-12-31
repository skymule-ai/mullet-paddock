import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatEvent } from "../api/duetto";
import { useChatStore } from "../features/chat/chatStore";
import { useChatLink } from "../features/chat/useChatLink";

const EMPTY = useChatStore.getState();
const items = () => useChatStore.getState().items;

const FLIGHT: ChatEvent[] = [
  { type: "user", text: "decolla" },
  { type: "tool_call", id: "t1", name: "takeoff", args: '{"drones": ["uav_1"]}' },
  { type: "approval", id: "a1", calls: ["takeoff(drones=['uav_1'])"] },
  { type: "approval_closed", id: "a1", approved: true },
  { type: "tool_result", id: "t1", ok: true, summary: "uav_1: hovering", images: [] },
  { type: "text", text: "in volo" }
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useChatStore.setState(EMPTY, true);
});

describe("chat store", () => {
  it("joins a call with its result and a request with its answer", () => {
    FLIGHT.forEach((event) => useChatStore.getState().ingest(event));

    expect(items()).toEqual([
      { kind: "user", text: "decolla" },
      { kind: "tool", id: "t1", name: "takeoff", args: '{"drones": ["uav_1"]}', result: { ok: true, summary: "uav_1: hovering", images: [] } },
      { kind: "approval", id: "a1", calls: ["takeoff(drones=['uav_1'])"], approved: true },
      { kind: "text", text: "in volo" }
    ]);
  });

  it("leaves a request open until the server closes it", () => {
    FLIGHT.slice(0, 3).forEach((event) => useChatStore.getState().ingest(event));

    expect(items()[2]).toEqual({ kind: "approval", id: "a1", calls: ["takeoff(drones=['uav_1'])"] });
  });

  it("takes the server's history in place of its own, and an empty one after a reset", () => {
    useChatStore.getState().ingest({ type: "text", text: "old" });

    useChatStore.getState().ingest({ type: "history", events: FLIGHT });
    expect(items()).toHaveLength(4);

    useChatStore.getState().ingest({ type: "history", events: [] });
    expect(items()).toEqual([]);
  });

  it("keeps errors and stops in the conversation, and the state out of it", () => {
    useChatStore.getState().ingest({ type: "error", message: "down" });
    useChatStore.getState().ingest({ type: "stopped", ok: true, summary: "uav_1: hold sent" });
    useChatStore.getState().ingest({ type: "stopped", ok: false, summary: "uav_2: no answer" });
    useChatStore.getState().ingest({ type: "state", models: [{ name: "qwen4", label: "Qwen4", detail: "35B A3B · IQ4_XS", provider: "qwen", ready: true, loadable: true, outside: null }], model: "qwen4", mode: "plan", busy: true, loading: "muse15" });

    expect(items().map((item) => item.kind)).toEqual(["error", "stopped", "error"]);
    expect(useChatStore.getState()).toMatchObject({ model: "qwen4", mode: "plan", busy: true, loading: "muse15" });
  });
});

describe("chat link", () => {
  class FakeWebSocket {
    static last: FakeWebSocket | undefined;
    onopen?: () => void;
    onclose?: (event: { reason: string }) => void;
    onmessage?: (event: { data: string }) => void;
    sent: string[] = [];
    constructor(readonly url: string) {
      FakeWebSocket.last = this;
    }
    send(data: string) {
      this.sent.push(data);
    }
    close() {}
  }

  it("feeds the store, sends commands and says why it is offline", () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { result } = renderHook(() => useChatLink("ws://agent"));
    const socket = FakeWebSocket.last!;
    expect(socket.url).toBe("ws://agent");

    act(() => socket.onopen?.());
    expect(useChatStore.getState().connected).toBe(true);
    act(() => socket.onmessage?.({ data: '{"type": "text", "text": "ciao"}' }));
    act(() => socket.onmessage?.({ data: "nonsense" }));
    expect(items().map((item) => item.kind)).toEqual(["text", "error"]);
    result.current({ type: "stop" });
    expect(socket.sent).toEqual(['{"type":"stop"}']);

    act(() => socket.onclose?.({ reason: "the chat is open in another window" }));
    expect(useChatStore.getState()).toMatchObject({ connected: false, offlineReason: "the chat is open in another window" });
  });

  it("opens nothing without a server", () => {
    FakeWebSocket.last = undefined;
    vi.stubGlobal("WebSocket", FakeWebSocket);

    renderHook(() => useChatLink(undefined));

    expect(FakeWebSocket.last).toBeUndefined();
  });
});
