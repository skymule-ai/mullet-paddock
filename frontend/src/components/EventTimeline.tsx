import { ListTree } from "lucide-react";

import type { DroneEvent } from "../features/drones/droneTypes";
import { compactTimestamp } from "../features/drones/droneUtils";

interface EventTimelineProps {
  events: DroneEvent[];
  selectedDroneId: string | null;
}

export function EventTimeline({ events, selectedDroneId }: EventTimelineProps) {
  const visibleEvents = selectedDroneId ? events.filter((event) => event.drone_id === selectedDroneId) : events;

  return (
    <section className="panel min-h-0">
      <div className="panel-heading">
        <ListTree size={18} />
        <h2>Event Log</h2>
      </div>
      <div className="event-list mt-4">
        {visibleEvents.length === 0 && <div className="empty-panel">No events yet</div>}
        {visibleEvents.map((event) => (
          <article className={`event-item event-${event.severity}`} key={event.id}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-900">{event.source}</span>
              <span className="text-xs text-slate-500">{compactTimestamp(event.timestamp)}</span>
            </div>
            <p>{event.message}</p>
            <span className="event-severity">{event.severity}</span>
          </article>
        ))}
      </div>
    </section>
  );
}

