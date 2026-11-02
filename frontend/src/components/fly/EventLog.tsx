import { useLayoutEffect, useRef } from "react";

import type { DroneEvent } from "../../features/drones/droneTypes";
import { compactTimestamp } from "../../features/drones/droneUtils";
import { Card } from "../ui/Card";

// How close to the bottom, in pixels, still counts as following the newest line.
const FOLLOW_SLACK_PX = 8;

interface EventLogProps {
  /** Oldest first. */
  events: DroneEvent[];
  selectedDroneId: string | null;
}

/**
 * The fleet's event log as terminal lines: time, drone, source, message, newest at the bottom.
 * It follows new lines until the operator scrolls up to read, and again once back at the bottom.
 * With a drone selected it shows that drone's lines and the fleet-wide ones.
 *
 * @param props.events - The log, oldest first.
 * @param props.selectedDroneId - The drone to show, or `null` for every drone.
 */
export function EventLog({ events, selectedDroneId }: EventLogProps) {
  const visibleEvents = selectedDroneId ? events.filter((event) => event.drone_id === selectedDroneId || event.drone_id === "") : events;
  const listRef = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const newestId = visibleEvents[visibleEvents.length - 1]?.id;

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list && following.current) list.scrollTop = list.scrollHeight;
  }, [newestId]);

  function onScroll() {
    const list = listRef.current;
    if (list) following.current = list.scrollHeight - list.scrollTop - list.clientHeight <= FOLLOW_SLACK_PX;
  }

  return (
    <Card title="Event Log" className="event-log">
      {visibleEvents.length === 0 ? (
        <p className="card-empty">No events yet</p>
      ) : (
        <ol className="event-lines" ref={listRef} onScroll={onScroll}>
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
    </Card>
  );
}
