import { GitBranch } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";
import { ACTIVE_ACTION_LABELS, DRONE_STATE_NODES, getPossibleNextItems, isKnownDroneState } from "../features/drones/stateMachine";

interface StateMachineGraphProps {
  status: DroneStatus | null;
}

// IDLE -> TRANSITION -> HOLD <-> MISSION fits in one row, so the diagram is a static strip with the
// current state highlighted and the operator's next options listed underneath.
export function StateMachineGraph({ status }: StateMachineGraphProps) {
  const current = isKnownDroneState(status?.state) ? status?.state : null;
  const items = getPossibleNextItems(status, getActionAvailability(status));

  return (
    <section className="panel state-machine-panel" aria-label="Drone state machine">
      <div className="panel-heading">
        <GitBranch size={18} />
        <h2>State Machine</h2>
      </div>

      {status && !current && <p className="state-unknown-banner">Gateway reported an unknown state: {status.state}</p>}

      <ol className="state-strip">
        {DRONE_STATE_NODES.map((node) => {
          const isCurrent = node.id === current;
          const detail =
            isCurrent && node.id === "TRANSITION" && status?.active_action ? ACTIVE_ACTION_LABELS[status.active_action] : node.description;
          return (
            <li
              key={node.id}
              className={`state-strip-node state-strip-${node.severity}${isCurrent ? " state-strip-current" : ""}`}
              data-state={node.id}
              aria-current={isCurrent ? "step" : undefined}
            >
              <strong>{node.label}</strong>
              <span>{detail}</span>
            </li>
          );
        })}
      </ol>

      <ul className="state-next-list" aria-label="Possible next">
        {items.map((item) => (
          <li key={item.label} className={`state-next-item state-next-${item.kind}`}>
            <strong>{item.label}</strong>
            <span>{item.detail}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
