import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import type { DroneEvent } from "../../features/drones/droneTypes";
import { compactTimestamp } from "../../features/drones/droneUtils";
import { notify } from "../../features/notifications/notificationStore";
import { Card } from "../ui/Card";
import { IconButton } from "../ui/IconButton";
import { ResizeHandle, token } from "../ui/ResizeHandle";
import { useFollowNewest } from "../ui/useFollowNewest";

const MIN_LINES_PX = 60;
const COPIED_SHOWS_MS = 2000;

/** In px, as dragged by the operator; what is missing keeps the size the stylesheet gives it. */
export interface LogSize {
  width?: number;
  height?: number;
}

/** The right column's width, and the bounds shell.css gives it. */
function measureWidth(handle: HTMLElement) {
  const min = token("--side-card-width");
  const stage = handle.closest(".fly")!.getBoundingClientRect().width;
  return { size: handle.closest(".fly-right")!.getBoundingClientRect().width, min, max: Math.max(min, stage - token("--stage-min-width") + min) };
}

/** The height of the lines, down to the end of the column at most. */
function measureHeight(handle: HTMLElement) {
  const lines = handle.parentElement!.querySelector(".event-lines")!.getBoundingClientRect();
  const card = handle.parentElement!.getBoundingClientRect();
  const room = handle.closest(".fly-right")!.getBoundingClientRect().bottom - card.bottom;
  return { size: lines.height, min: MIN_LINES_PX, max: Math.max(MIN_LINES_PX, lines.height + room) };
}

const asText = (event: DroneEvent) => [event.timestamp, event.severity.toUpperCase(), event.drone_id || "fleet", event.source, event.message].join(" ");

/** Copies every event, also those of the drones not selected: a log is copied to be sent to somebody. */
function CopyAll({ events }: { events: DroneEvent[] }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_SHOWS_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(events.map(asText).join("\n"));
      setCopied(true);
    } catch {
      // Browsers give the clipboard only to localhost and https pages.
      notify({ level: "warning", message: "The browser did not allow the copy: open Paddock on localhost or https" });
    }
  }

  return (
    <IconButton label={copied ? "Copied" : "Copy all, every drone"} onClick={copy} disabled={events.length === 0}>
      {copied ? <Check size={16} /> : <Copy size={16} />}
    </IconButton>
  );
}

interface EventLogProps {
  /** Oldest first. */
  events: DroneEvent[];
  selectedDroneId: string | null;
  size: LogSize;
  onResize: (size: LogSize) => void;
}

/**
 * The fleet's event log as terminal lines: time, drone, source, message, newest at the bottom.
 * It follows new lines until the operator scrolls up to read, and again once back at the bottom.
 * With a drone selected it shows that drone's lines and the fleet-wide ones. Its left and bottom edges
 * can be dragged.
 *
 * @param props.events - The log, oldest first.
 * @param props.selectedDroneId - The drone to show, or `null` for every drone.
 */
export function EventLog({ events, selectedDroneId, size, onResize }: EventLogProps) {
  const visibleEvents = selectedDroneId ? events.filter((event) => event.drone_id === selectedDroneId || event.drone_id === "") : events;
  const follow = useFollowNewest<HTMLOListElement>(visibleEvents[visibleEvents.length - 1]?.id);

  return (
    <Card title="Event Log" className="event-log" action={<CopyAll events={events} />}>
      {visibleEvents.length === 0 ? (
        <p className="card-empty">No events yet</p>
      ) : (
        <ol className="event-lines" style={size.height ? { height: size.height, maxHeight: "none" } : undefined} {...follow}>
          {visibleEvents.map((event) => (
            <li className="event-line" data-severity={event.severity} key={event.id}>
              <time dateTime={event.timestamp}>{compactTimestamp(event.timestamp)}</time>
              <b>{event.drone_id || "fleet"}</b>
              <b>{event.source}</b>
              <span>{event.message}</span>
            </li>
          ))}
        </ol>
      )}
      <ResizeHandle label="Resize event log width" grows="left" measure={measureWidth} onResize={(width) => onResize({ ...size, width })} />
      {visibleEvents.length > 0 && <ResizeHandle label="Resize event log height" grows="down" measure={measureHeight} onResize={(height) => onResize({ ...size, height })} />}
    </Card>
  );
}
