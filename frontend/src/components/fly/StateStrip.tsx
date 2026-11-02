import type { DroneStatus } from "../../features/drones/droneTypes";
import { getActionAvailability } from "../../features/drones/droneUtils";
import { ACTIVE_ACTION_LABELS, DRONE_STATE_NODES, getPossibleNextItems, getStateNode, isKnownDroneState } from "../../features/drones/stateMachine";
import { Card } from "../ui/Card";

interface StateStripProps {
  status: DroneStatus | null;
}

// IDLE -> TRANSITION -> HOLD <-> MISSION fits in one row, so the diagram is a static strip with the
// current state highlighted, what it means, and the operator's next options underneath.
export function StateStrip({ status }: StateStripProps) {
  const current = isKnownDroneState(status?.state) ? status?.state : null;
  const items = getPossibleNextItems(status, getActionAvailability(status));
  const detail = current === "TRANSITION" && status?.active_action ? ACTIVE_ACTION_LABELS[status.active_action] : getStateNode(current)?.description;

  return (
    <Card title="State" label="Drone state machine">
      {status && !current && <p className="state-unknown">Gateway reported an unknown state: {status.state}</p>}

      <ol className="state-strip" aria-label="Drone states">
        {DRONE_STATE_NODES.map((node) => (
          <li key={node.id} data-state={node.id} data-severity={node.severity} aria-current={node.id === current ? "step" : undefined}>
            {node.label}
          </li>
        ))}
      </ol>
      {detail && <p className="state-detail">{detail}</p>}

      <ul className="state-next" aria-label="Possible next">
        {items.map((item) => (
          <li key={item.label} data-kind={item.kind}>
            <strong>{item.label}</strong>
            <span>{item.detail}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
