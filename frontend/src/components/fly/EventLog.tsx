import type { DroneEvent } from "../../features/drones/droneTypes";
import { compactTimestamp } from "../../features/drones/droneUtils";
import { Card } from "../ui/Card";

interface EventLogProps {
  events: DroneEvent[];
  selectedDroneId: string | null;
}

export function EventLog({ events, selectedDroneId }: EventLogProps) {
  const visibleEvents = selectedDroneId ? events.filter((event) => event.drone_id === selectedDroneId || event.drone_id === "") : events;

  return (
    <Card title="Event Log" className="event-log">
      <div className="event-list">
        {visibleEvents.length === 0 && <p className="card-empty">No events yet</p>}
        {visibleEvents.map((event) => (
          <article className="event-item" data-severity={event.severity} key={event.id}>
            <header>
              <span>{event.source}</span>
              <time>{compactTimestamp(event.timestamp)}</time>
            </header>
            <p>{event.message}</p>
          </article>
        ))}
      </div>
    </Card>
  );
}
