import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatPanel } from "../components/chat/ChatPanel";
import { useChatStore, type ChatItem } from "../features/chat/chatStore";

// jsdom has the dialog element but cannot open it.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
};

const EMPTY = useChatStore.getState();
const send = vi.fn();
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const message = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const show = (items: ChatItem[], busy = false) => act(() => useChatStore.setState({ items, busy }));

const APPROVAL: ChatItem = { kind: "approval", id: "a1", calls: ["uav_1 flies to east 10.0, north -8.0, 4.0 m up"] };
const LOOK: ChatItem = { kind: "tool", id: "t1", name: "look", args: '{"drone": "uav_1"}' };

const MUSE = { name: "muse15", label: "Muse Glimmer 1.5", detail: "30B · Q4_K_XL", provider: "meta", ready: true };
const QWEN = { name: "qwen4", label: "Qwen4", detail: "35B A3B · IQ4_XS", provider: "qwen", ready: false };
const picker = () => document.querySelector(".chat-picker-button") as HTMLButtonElement;
const entries = () => within(screen.getByRole("group", { name: "Models" })).getAllByRole("button") as HTMLButtonElement[];
const box = () => message().closest("form")!;

describe("ChatPanel", () => {
  beforeEach(() => {
    useChatStore.setState({
      connected: true,
      models: [QWEN, MUSE],
      model: "muse15"
    });
    render(<ChatPanel send={send} onClose={() => undefined} />);
  });

  afterEach(() => {
    cleanup();
    send.mockReset();
    useChatStore.setState(EMPTY, true);
  });

  it("sends with Enter, but not with Shift+Enter or while a turn runs", () => {
    fireEvent.change(message(), { target: { value: " decolla " } });
    fireEvent.keyDown(message(), { key: "Enter", shiftKey: true });
    show([], true);
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
    expect(message().value).toBe(" decolla ");

    show([]);
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(send.mock.calls).toEqual([[{ type: "user", text: "decolla" }]]);
    expect(message().value).toBe("");
  });

  it("shows exactly what would fly, and takes one answer with that request's id", () => {
    show([APPROVAL], true);
    expect(screen.getByText(/east 10.0, north -8.0, 4.0 m up/)).toBeTruthy();

    fireEvent.click(button("Approve"));
    fireEvent.click(button("Approve"));
    fireEvent.click(button("Reject"));

    expect(send.mock.calls).toEqual([[{ type: "approve", id: "a1" }]]);
  });

  it("rejects, and leaves no buttons on a request already closed", () => {
    show([APPROVAL], true);
    fireEvent.click(button("Reject"));
    expect(send.mock.calls).toEqual([[{ type: "reject", id: "a1" }]]);

    show([{ ...APPROVAL, approved: false }], true);
    expect(screen.getByText("Flight not approved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("names the outcome of each call and shows its pictures", () => {
    show([LOOK], true);
    expect(screen.getByText("Look · uav_1")).toBeTruthy();
    expect(screen.getByText('look {"drone": "uav_1"}')).toBeTruthy();
    expect(screen.getByText("running")).toBeTruthy();
    show([LOOK, APPROVAL], true);
    expect(screen.getByText("waiting")).toBeTruthy();
    show([{ ...LOOK, result: { ok: false, summary: "error: no frame", images: [] } }]);
    expect(screen.getByText("failed")).toBeTruthy();
    show([{ ...LOOK, result: { ok: true, summary: "Picture from uav_1", images: ["data:image/jpeg;base64,AA"] } }]);
    expect(screen.getByText("ok")).toBeTruthy();
    expect(within(button("Picture: Look · uav_1")).getByRole("img").getAttribute("src")).toBe("data:image/jpeg;base64,AA");
  });

  it("opens a thumbnail at full size, and closes it on the button or the backdrop", () => {
    show([{ ...LOOK, result: { ok: true, summary: "Picture from uav_1", images: ["data:image/jpeg;base64,AA"] } }]);
    const viewer = document.querySelector("dialog")!;
    expect(viewer.open).toBe(false);

    fireEvent.click(button("Picture: Look · uav_1"));
    expect(viewer.open).toBe(true);
    expect(within(viewer).getByRole("img").getAttribute("src")).toBe("data:image/jpeg;base64,AA");
    fireEvent.click(within(viewer).getByRole("img"));
    expect(viewer.open).toBe(true);
    fireEvent.click(within(viewer).getByRole("button", { name: "Close picture" }));
    expect(viewer.open).toBe(false);

    fireEvent.click(button("Picture: Look · uav_1"));
    fireEvent.click(viewer);
    expect(viewer.open).toBe(false);
  });

  it("shows the model's bold and code, and leaves the operator's text alone", () => {
    show([
      { kind: "text", text: "**uav_1**: found `pickup-1`, 2 * 3 ** 4" },
      { kind: "text", text: "**left open" },
      { kind: "user", text: "**as typed**" }
    ]);

    expect(screen.getByText("uav_1").tagName).toBe("STRONG");
    expect(screen.getByText("pickup-1").tagName).toBe("CODE");
    expect(screen.getByText(/2 \* 3 \*\* 4/)).toBeTruthy();
    expect(screen.getByText("**left open")).toBeTruthy();
    expect(screen.getByText("**as typed**")).toBeTruthy();
  });

  it("lists each model, and says how to load one that is not", () => {
    expect(picker().textContent).toBe("Muse Glimmer 1.530B · Q4_K_XL");
    expect(entries().map((entry) => [entry.textContent, entry.disabled, entry.getAttribute("aria-pressed")])).toEqual([
      ["Qwen435B A3B · IQ4_XSNot loaded: make vlm MODEL=qwen4", true, "false"],
      ["Muse Glimmer 1.530B · Q4_K_XL", false, "true"]
    ]);
  });

  it("asks for the model chosen, and none while a turn runs", () => {
    act(() => useChatStore.setState({ models: [{ ...QWEN, ready: true }, MUSE] }));
    fireEvent.click(entries()[0]);
    expect(send.mock.calls).toEqual([[{ type: "model", name: "qwen4" }]]);

    show([], true);
    expect(picker().disabled).toBe(true);
    act(() => useChatStore.setState({ models: [], model: "", busy: false }));
    expect(picker().textContent).toBe("No model");
  });

  it("lights the box only while the model works and no flight waits", () => {
    expect(box().hasAttribute("data-working")).toBe(false);
    show([], true);
    expect(box().hasAttribute("data-working")).toBe(true);
    show([APPROVAL], true);
    expect(box().hasAttribute("data-working")).toBe(false);
    show([{ ...APPROVAL, approved: true }], true);
    expect(box().hasAttribute("data-working")).toBe(true);
  });

  it("can neither send nor approve while offline, and says what to do", () => {
    show([APPROVAL], true);
    act(() => useChatStore.setState({ connected: false, offlineReason: "the chat is open in another window" }));

    expect([button("Send"), button("Approve"), button("Reject"), picker()].every((each) => each.disabled)).toBe(true);
    expect(screen.getByRole("status").textContent).toContain("open in another window. To stop a drone use Hold");
  });
});
