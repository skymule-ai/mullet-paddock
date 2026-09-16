import { CircleCheck, CircleX } from "lucide-react";

import type { MissionFramework } from "../../features/drones/droneTypes";

/**
 * A framework's live MissionStatus: state, detail, device timing and the preflight checklist.
 *
 * @param props.mission - The framework's status from the drone.
 */
export function MissionStatusCard({ mission }: { mission: MissionFramework }) {
  return (
    <section className="mission-builder-section" aria-label="Mission status">
      <span className="eyebrow">Status</span>
      <strong className="mission-state">{mission.state}</strong>
      {mission.mission_id && (
        <span className="mission-detail">
          {mission.mission_id} · {Math.round(mission.progress * 100)}%
        </span>
      )}
      {mission.detail && <span className="mission-detail">{mission.detail}</span>}
      {mission.device && (
        <span className="mission-detail">
          {mission.device.toUpperCase()} · p99 {mission.step_ms_p99.toFixed(1)} ms
        </span>
      )}
      <ul className="mission-preflight">
        {mission.preflight.map((check) => {
          const ok = !check.includes(": FAIL");
          return (
            <li key={check} className={ok ? "ok" : "fail"}>
              {ok ? <CircleCheck size={14} /> : <CircleX size={14} />}
              {check}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
