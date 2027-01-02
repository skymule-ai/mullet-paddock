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
const LOOK: Extract<ChatItem, { kind: "tool" }> = { kind: "tool", id: "t1", name: "look", args: '{"drone": "uav_1"}' };
const LOOK_2: Extract<ChatItem, { kind: "tool" }> = { ...LOOK, id: "t2", args: '{"drone": "uav_2"}' };

const MUSE = { name: "muse15", label: "Muse Glimmer 1.5", detail: "30B · Q4_K_XL", provider: "meta", ready: true, loadable: true, outside: null };
const QWEN = { name: "qwen4", label: "Qwen4", detail: "35B A3B · IQ4_XS", provider: "qwen", ready: false, loadable: true, outside: null };
const LAPTOP = { name: "laptop", label: "Qwen3.5", detail: "4B", provider: "qwen", ready: false, loadable: false, outside: null };
const GEMINI = { name: "gemini", label: "Gemini", detail: "Google", provider: "google", ready: true, loadable: false, outside: "api.example" };
const picker = () => document.querySelector(".chat-picker-button") as HTMLButtonElement;
const entries = () => within(screen.getByRole("group", { name: "Models" })).getAllByRole("button") as HTMLButtonElement[];
const box = () => message().closest("form")!;
const line = () => document.querySelector(".chat-fold > summary") as HTMLElement;
const fold = () => line().parentElement as HTMLDetailsElement;
const folded = (text: string) => screen.getAllByText(text)[0].closest(".chat-fold") !== null;
const done = (item: Extract<ChatItem, { kind: "tool" }>, images: string[] = [], ok = true): ChatItem => ({ ...item, result: { ok, summary: `result of ${item.id}`, images } });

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
    expect(within(fold()).getAllByText("Look · uav_1", { selector: ".chat-tool-title" })).toHaveLength(2); // the line and the row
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

  it("folds a finished turn into one line that counts its steps and pictures", () => {
    show([{ kind: "user", text: "look" }, done(LOOK)]);
    expect(line().textContent).toBe("Worked: 1 step");

    show([{ kind: "user", text: "look" }, done(LOOK, ["data:,a", "data:,b"]), done(LOOK_2, [], false)]);
    expect(line().textContent).toBe("Worked: 2 steps, 2 pictures");
    expect(fold().open).toBe(false);
    expect(screen.getAllByRole("button", { name: "Picture: Look · uav_1" }).every((each) => !fold().contains(each))).toBe(true);
  });

  it("keeps the three newest pictures at hand and the older ones in the fold", () => {
    const images = ["a", "b", "c", "d", "e"].map((name) => `data:,${name}`);
    show([{ kind: "user", text: "look" }, done(LOOK, images)]);
    const inFold = (inside: boolean) =>
      screen
        .getAllByRole("button", { name: "Picture: Look · uav_1" })
        .filter((each) => fold().contains(each) === inside)
        .map((each) => within(each).getByRole("img").getAttribute("src"));
    expect(inFold(false)).toEqual(images.slice(-3));
    expect(inFold(true)).toEqual(images.slice(0, 2));
    expect(line().textContent).toBe("Worked: 1 step, 5 pictures");
  });

  it("says what is happening while the last turn runs", () => {
    const before: ChatItem[] = [{ kind: "user", text: "one" }, done(LOOK), { kind: "user", text: "two" }];
    const lines = () => Array.from(document.querySelectorAll(".chat-fold > summary"), (each) => each.textContent);

    show([...before, LOOK_2], true);
    expect(lines()).toEqual(["Worked: 1 step", "Look · uav_2"]);
    show([...before, done(LOOK_2)], true);
    expect(lines()).toEqual(["Worked: 1 step", "Working..."]);
    show([...before, done(LOOK_2)]);
    expect(lines()).toEqual(["Worked: 1 step", "Worked: 1 step"]);
  });

  it("does not say a call is happening while it waits for the operator", () => {
    show([LOOK, APPROVAL], true);
    expect(line().textContent).toBe("Paused");
    show([LOOK, { ...APPROVAL, approved: true }], true);
    expect(line().textContent).toBe("Look · uav_1");
  });

  it("never folds a failed call, a waiting approval, a stop or the answer", () => {
    const turn: ChatItem[] = [
      { kind: "user", text: "fly" },
      { kind: "text", text: "I will look first" },
      done(LOOK),
      done(LOOK_2, [], false),
      APPROVAL,
      { kind: "stopped", text: "all drones hold" },
      { kind: "error", text: "no model" },
      { kind: "text", text: "Here is what I saw" }
    ];
    show(turn);

    expect(folded("I will look first")).toBe(true);
    expect(folded("result of t1")).toBe(true);
    expect(folded("result of t2")).toBe(false);
    expect(folded("Approve this flight?")).toBe(false);
    expect(folded("Here is what I saw")).toBe(false);
    expect(screen.getByText(/all drones hold/).closest(".chat-fold")).toBeNull();
    expect(folded("no model")).toBe(false);

    show(turn.map((item) => (item === APPROVAL ? { ...APPROVAL, approved: true } : item)));
    expect(folded("Flight approved")).toBe(true);
  });

  it("opens the line on the rows in order, and keeps it open as more arrives", () => {
    const start: ChatItem[] = [{ kind: "user", text: "look" }, { kind: "text", text: "Looking" }, LOOK];
    show(start, true);
    fireEvent.click(line());
    expect(fold().open).toBe(true);

    show([...start.slice(0, 2), done(LOOK), { kind: "text", text: "And the other" }, done(LOOK_2), { kind: "text", text: "Both are clear" }]);
    expect(fold().open).toBe(true);
    expect(fold().textContent).toMatch(/Looking.*result of t1.*And the other.*result of t2/);
    expect(folded("Both are clear")).toBe(false);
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

  it("lists each model, and says which are not loaded", () => {
    act(() => useChatStore.setState({ models: [QWEN, MUSE, LAPTOP] }));
    expect(picker().textContent).toBe("Muse Glimmer 1.530B · Q4_K_XL");
    expect(entries().map((entry) => [entry.textContent, entry.disabled, entry.getAttribute("aria-pressed")])).toEqual([
      ["Qwen435B A3B · IQ4_XSNot loaded: choose it to load it", false, "false"],
      ["Muse Glimmer 1.530B · Q4_K_XL", false, "true"],
      ["Qwen3.54BNot available now", true, "false"]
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

  it("asks before it loads a model in place of the present one", () => {
    fireEvent.click(entries()[0]);
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByText(/Muse Glimmer 1.5 is unloaded first/)).toBeTruthy();
    fireEvent.click(button("Cancel"));
    expect(screen.queryByRole("button", { name: "Load" })).toBeNull();

    fireEvent.click(entries()[0]);
    show([], true); // a turn: the server would refuse
    expect(screen.queryByRole("button", { name: "Load" })).toBeNull();
    show([]);
    fireEvent.click(button("Load"));
    expect(send.mock.calls).toEqual([[{ type: "load", name: "qwen4" }]]);
    expect(screen.queryByRole("button", { name: "Load" })).toBeNull();
  });

  it("warns before switching with a conversation and replays the change outside folded tools", () => {
    act(() => useChatStore.setState({ models: [{ ...QWEN, ready: true }, MUSE] }));
    show([{ kind: "user", text: "Look" }, done(LOOK)]);
    fireEvent.click(entries()[0]);
    expect(screen.getByText(/long chat may exceed/)).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(button("Switch"));
    expect(send.mock.calls).toEqual([[{ type: "model", name: "qwen4" }]]);
    const change = { type: "model_changed", previous: MUSE.label, current: QWEN.label } as const;
    act(() => useChatStore.getState().ingest(change));
    expect(folded("Muse Glimmer 1.5 → Qwen4")).toBe(false);
    act(() => useChatStore.getState().ingest({ type: "history", events: [change] }));
    expect(screen.getByText("Muse Glimmer 1.5 → Qwen4")).toBeTruthy();
  });

  it("says that a model is loading, and sends nothing meanwhile", () => {
    fireEvent.change(message(), { target: { value: "decolla" } });
    act(() => useChatStore.setState({ loading: "qwen4" }));
    expect(screen.getByRole("status").textContent).toContain("Loading Qwen4");
    expect([picker().disabled, button("Send").disabled]).toEqual([true, true]);
    fireEvent.keyDown(message(), { key: "Enter" });
    expect(send).not.toHaveBeenCalled();
  });

  it("says where the chat goes before it takes up an outside model, even with none loaded", () => {
    for (const ready of [true, false]) {
      act(() => useChatStore.setState({ models: [{ ...MUSE, ready }, GEMINI] }));
      fireEvent.click(entries()[1]);
      expect(send).not.toHaveBeenCalled();
      expect(screen.getByText(/All messages so far.*recent drone pictures.*go to api.example/)).toBeTruthy();
      fireEvent.click(button("Cancel"));
      expect(send).not.toHaveBeenCalled();
    }
    fireEvent.click(entries()[1]);
    fireEvent.click(within(screen.getByRole("region", { name: "Send the chat to Gemini?" })).getByRole("button", { name: "Send" }));
    expect(send.mock.calls).toEqual([[{ type: "model", name: "gemini", consent: true }]]);
  });

  it("keeps saying that the chat goes outside, and that a key is missing", () => {
    act(() => useChatStore.setState({ models: [MUSE, GEMINI], model: "gemini" }));
    expect(screen.getByRole("status").textContent).toBe("This chat goes to api.example.");
    act(() => useChatStore.setState({ models: [MUSE, { ...GEMINI, ready: false }], model: "muse15" }));
    expect([entries()[1].textContent, entries()[1].disabled]).toEqual(["GeminiGoogleOutside our networkNeeds a key that works", true]);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("loads at once when no model is there, the last one too", () => {
    act(() => useChatStore.setState({ models: [QWEN, { ...MUSE, ready: false }] }));
    expect(screen.getByRole("status").textContent).toContain("No model is loaded");
    fireEvent.click(entries()[1]);
    expect(send.mock.calls).toEqual([[{ type: "load", name: "muse15" }]]);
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

  it("asks for the mode the operator picks, and shows the one the server says", () => {
    const select = () => screen.getByRole("combobox", { name: "Approval mode" }) as HTMLSelectElement;
    expect(select().value).toBe("ask");

    fireEvent.change(select(), { target: { value: "plan" } });
    expect(send.mock.calls).toEqual([[{ type: "mode", name: "plan" }]]);
    expect(select().value).toBe("ask");

    act(() => useChatStore.setState({ mode: "risky", busy: true }));
    expect(select().value).toBe("risky");
    expect(select().disabled).toBe(true);
  });

  it("asks for a plan as such, and says why a flight is asked", () => {
    show([{ ...APPROVAL, plan: true }], true);
    expect(screen.getByText("Approve this plan?")).toBeTruthy();

    show([{ ...APPROVAL, why: "uav_1 lands away from home\nuav_2 passes close to uav_3" }], true);
    expect(screen.getByText("Approve this flight?")).toBeTruthy();
    expect(screen.getByText("Asked because: uav_1 lands away from home; uav_2 passes close to uav_3")).toBeTruthy();
  });

  it("keeps what flew without asking with the steps, and draws no line for calls that all failed", () => {
    show([done(LOOK), { kind: "auto", calls: ["uav_1 takes off and hovers at 4 m"], by: "plan" }]);
    expect(folded("Flying as approved in the plan:")).toBe(true);
    expect(folded("uav_1 takes off and hovers at 4 m")).toBe(true);

    show([done(LOOK, [], false)]);
    expect(document.querySelector(".chat-fold")).toBeNull();
    expect(screen.getByText("failed")).toBeTruthy();
  });
});
