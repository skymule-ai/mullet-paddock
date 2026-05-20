import { Ban, Link, PlaneLanding, PlaneTakeoff, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";

interface ActionPanelProps {
  status: DroneStatus | null;
  onConnect: () => void;
  onTakeoff: () => void;
  onLand: (emergency: boolean) => void;
  onCancel: () => void;
}

export function ActionPanel({ status, onConnect, onTakeoff, onLand, onCancel }: ActionPanelProps) {
  const [confirmEmergency, setConfirmEmergency] = useState(false);
  const availability = getActionAvailability(status);

  useEffect(() => {
    if (!confirmEmergency) return;
    const handle = window.setTimeout(() => setConfirmEmergency(false), 3000);
    return () => window.clearTimeout(handle);
  }, [confirmEmergency]);

  const emergencyLabel = confirmEmergency ? "Confirm Emergency Land" : "Emergency Land";

  return (
    <section className="panel">
      <div className="panel-heading">
        <ShieldAlert size={18} />
        <h2>Actions</h2>
      </div>
      <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        <button className="action-button" disabled={!status} onClick={onConnect} type="button">
          <Link size={17} />
          Connect
        </button>
        <button className="action-button" disabled={!availability.canTakeoff} onClick={onTakeoff} type="button">
          <PlaneTakeoff size={17} />
          Takeoff
        </button>
        <button className="action-button" disabled={!availability.canLand} onClick={() => onLand(false)} type="button">
          <PlaneLanding size={17} />
          Land
        </button>
        <button
          className={`action-button emergency ${confirmEmergency ? "armed" : ""}`}
          disabled={!availability.canEmergencyLand}
          onClick={() => {
            if (confirmEmergency) {
              setConfirmEmergency(false);
              onLand(true);
              return;
            }
            setConfirmEmergency(true);
          }}
          type="button"
        >
          <ShieldAlert size={17} />
          {emergencyLabel}
        </button>
        <button className="action-button" disabled={!availability.canCancel} onClick={onCancel} type="button">
          <Ban size={17} />
          Cancel
        </button>
      </div>
      {status?.action_feedback && <p className="mt-3 text-sm text-slate-600">{status.action_feedback}</p>}
    </section>
  );
}

