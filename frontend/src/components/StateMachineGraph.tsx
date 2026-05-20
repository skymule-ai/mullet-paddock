import { GitBranch } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { getStateTone } from "../features/drones/droneUtils";

const STATES = [
  "INIT",
  "READY",
  "TAKEOFF_REQUESTED",
  "WARMUP_SETPOINTS",
  "REQUEST_OFFBOARD",
  "REQUEST_ARM",
  "TAKEOFF",
  "HOVER",
  "LANDING",
  "DISARMED",
  "FAILSAFE_HOLD",
  "TAKEOFF_FAILED",
  "LAND_FAILED"
];

interface StateMachineGraphProps {
  status: DroneStatus | null;
}

export function StateMachineGraph({ status }: StateMachineGraphProps) {
  const currentState = status?.state ?? "INIT";
  return (
    <section className="panel">
      <div className="panel-heading">
        <GitBranch size={18} />
        <h2>State Machine</h2>
      </div>
      <div className="state-grid mt-4">
        {STATES.map((state) => (
          <div
            key={state}
            className={`state-node state-node-${getStateTone(state)} ${currentState === state ? "state-node-current" : ""}`}
          >
            {state}
          </div>
        ))}
      </div>
    </section>
  );
}

