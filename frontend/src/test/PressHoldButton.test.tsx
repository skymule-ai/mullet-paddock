import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PressHoldButton } from "../components/fly/PressHoldButton";

describe("PressHoldButton", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("completes after the hold duration", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<PressHoldButton onComplete={onComplete}>Emergency Land</PressHoldButton>);

    fireEvent.pointerDown(screen.getByRole("button", { name: /Emergency Land/ }));
    vi.advanceTimersByTime(1999);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("cancels when released, pointer-cancelled, blurred, or escaped", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<PressHoldButton onComplete={onComplete}>Emergency Land</PressHoldButton>);
    const button = screen.getByRole("button", { name: /Emergency Land/ });

    fireEvent.pointerDown(button);
    fireEvent.pointerUp(button);
    vi.advanceTimersByTime(2000);

    fireEvent.pointerDown(button);
    fireEvent.pointerCancel(button);
    vi.advanceTimersByTime(2000);

    fireEvent.pointerDown(button);
    fireEvent.blur(button);
    vi.advanceTimersByTime(2000);

    fireEvent.pointerDown(button);
    fireEvent.keyDown(button, { key: "Escape" });
    vi.advanceTimersByTime(2000);

    expect(onComplete).not.toHaveBeenCalled();
  });

  it("does not reset a pointer hold when the pointer leaves the button", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<PressHoldButton onComplete={onComplete}>Emergency Land</PressHoldButton>);
    const button = screen.getByRole("button", { name: /Emergency Land/ });

    fireEvent.pointerDown(button);
    vi.advanceTimersByTime(1000);
    fireEvent.pointerLeave(button);
    vi.advanceTimersByTime(999);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("supports keyboard hold and fires once", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<PressHoldButton onComplete={onComplete}>Emergency Land</PressHoldButton>);
    const button = screen.getByRole("button", { name: /Emergency Land/ });

    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyDown(button, { key: " " });
    vi.advanceTimersByTime(2000);
    fireEvent.keyUp(button, { key: " " });

    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("does not reset a keyboard hold when pointer events happen during the hold", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<PressHoldButton onComplete={onComplete}>Emergency Land</PressHoldButton>);
    const button = screen.getByRole("button", { name: /Emergency Land/ });

    fireEvent.keyDown(button, { key: " " });
    vi.advanceTimersByTime(1000);
    fireEvent.pointerLeave(button);
    fireEvent.pointerEnter(button);
    fireEvent.pointerUp(button);
    vi.advanceTimersByTime(999);
    expect(onComplete).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    fireEvent.keyUp(button, { key: " " });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("requires arming before a configured hold can start", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(
      <PressHoldButton armedChildren="Hold to Disconnect" holdMs={1000} onComplete={onComplete} requireArm>
        Disconnect
      </PressHoldButton>
    );
    const button = screen.getByRole("button", { name: /Disconnect/ });

    expect(screen.getByText("Disconnect")).toBeTruthy();
    fireEvent.pointerDown(button);
    fireEvent.pointerUp(button);
    vi.advanceTimersByTime(1000);

    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText("Hold to Disconnect")).toBeTruthy();
  });

  it("does not start an armed keyboard hold from the initial key repeat", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(
      <PressHoldButton armedChildren="Hold to Disconnect" holdMs={1000} onComplete={onComplete} requireArm>
        Disconnect
      </PressHoldButton>
    );
    const button = screen.getByRole("button", { name: /Disconnect/ });

    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyDown(button, { key: " ", repeat: true });
    vi.advanceTimersByTime(1000);
    fireEvent.keyUp(button, { key: " " });

    expect(onComplete).not.toHaveBeenCalled();
    expect(screen.getByText("Hold to Disconnect")).toBeTruthy();
  });

  it("completes an armed hold by pointer or keyboard", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(
      <PressHoldButton armedChildren="Hold to Disconnect" holdMs={1000} onComplete={onComplete} requireArm>
        Disconnect
      </PressHoldButton>
    );

    let button = screen.getByRole("button", { name: /Disconnect/ });
    fireEvent.pointerDown(button);
    fireEvent.pointerUp(button);
    fireEvent.pointerDown(button);
    vi.advanceTimersByTime(1000);
    expect(onComplete).toHaveBeenCalledTimes(1);

    cleanup();
    vi.useFakeTimers();
    const onKeyboardComplete = vi.fn();
    render(
      <PressHoldButton armedChildren="Hold to Disconnect" holdMs={1000} onComplete={onKeyboardComplete} requireArm>
        Disconnect
      </PressHoldButton>
    );
    button = screen.getByRole("button", { name: /Disconnect/ });
    fireEvent.keyDown(button, { key: " " });
    fireEvent.keyUp(button, { key: " " });
    fireEvent.keyDown(button, { key: " " });
    vi.advanceTimersByTime(1000);
    fireEvent.keyUp(button, { key: " " });

    expect(onKeyboardComplete).toHaveBeenCalledTimes(1);
  });

  it("does not fire when disabled", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(
      <PressHoldButton disabled onComplete={onComplete}>
        Emergency Land
      </PressHoldButton>
    );
    const button = screen.getByRole("button", { name: /Emergency Land/ });

    fireEvent.pointerDown(button);
    fireEvent.keyDown(button, { key: "Enter" });
    vi.advanceTimersByTime(2000);

    expect(onComplete).not.toHaveBeenCalled();
  });
});
