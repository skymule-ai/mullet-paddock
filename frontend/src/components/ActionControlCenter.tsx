import { Ban, PlaneLanding, PlaneTakeoff, ShieldAlert, WandSparkles } from "lucide-react";

import type { DroneStatus } from "../features/drones/droneTypes";
import { getActionAvailability } from "../features/drones/droneUtils";
import { PressHoldButton } from "./PressHoldButton";

interface ActionControlCenterProps {
  status: DroneStatus | null;
  onTakeoff: () => void;
  onEnableOffboard: () => void;
  onDisableOffboard: () => void;
  onLand: (emergency: boolean) => void;
  onCancel: () => void;
}

export function ActionControlCenter({ status, onTakeoff, onEnableOffboard, onDisableOffboard, onLand, onCancel }: ActionControlCenterProps) {
  const availability = getActionAvailability(status);
  const showLandAction = Boolean(availability.canLand || status?.active_action === "land" || status?.state === "LANDING" || status?.state === "HOVER");
  const showDisableOffboardAction = Boolean(availability.canDisableOffboard || status?.offboard);
  const flightAction = showLandAction
    ? {
        disabled: !availability.canLand,
        icon: <PlaneLanding size={17} />,
        label: "Land",
        onClick: () => onLand(false),
        reason: availability.landReason
      }
    : {
        disabled: !availability.canTakeoff,
        icon: <PlaneTakeoff size={17} />,
        label: "Takeoff",
        onClick: onTakeoff,
        reason: availability.takeoffReason
      };
  const offboardAction = showDisableOffboardAction
    ? {
        disabled: !availability.canDisableOffboard,
        label: "Disable Offboard",
        onClick: onDisableOffboard,
        reason: availability.disableOffboardReason
      }
    : {
        disabled: !availability.canEnableOffboard,
        label: "Enable Offboard",
        onClick: onEnableOffboard,
        reason: availability.enableOffboardReason
      };

  return (
    <section className="panel action-control-center" aria-label="Action control center">
      <div className="panel-heading">
        <ShieldAlert size={18} />
        <h2>Action Control Center</h2>
      </div>

      <div className="action-grid">
        <button
          className="action-button control-action"
          disabled={flightAction.disabled}
          onClick={flightAction.onClick}
          title={flightAction.reason}
          aria-label={flightAction.disabled ? `${flightAction.label} disabled. ${flightAction.reason}` : flightAction.label}
          type="button"
        >
          {flightAction.icon}
          {flightAction.label}
        </button>
        <button
          className="action-button control-action"
          disabled={offboardAction.disabled}
          onClick={offboardAction.onClick}
          title={offboardAction.reason}
          aria-label={offboardAction.disabled ? `${offboardAction.label} disabled. ${offboardAction.reason}` : offboardAction.label}
          type="button"
        >
          <WandSparkles className="action-icon" />
          {offboardAction.label}
        </button>
        <PressHoldButton
          armedAriaLabel="Hold for 2 seconds to send Emergency Land"
          armedChildren={
            <>
              <ShieldAlert size={17} />
              Hold Emergency Land
            </>
          }
          armedTitle="Hold for 2 seconds to send emergency land"
          className="action-button control-action emergency"
          disabled={!availability.canEmergencyLand}
          holdMs={2000}
          onComplete={() => onLand(true)}
          requireArm
          title={availability.emergencyLandReason ?? "Hold for 2 seconds to send emergency land"}
          aria-label={
            availability.canEmergencyLand
              ? "Emergency Land"
              : `Emergency Land disabled. ${availability.emergencyLandReason}`
          }
        >
          <ShieldAlert size={17} />
          Emergency Land
        </PressHoldButton>
        <button
          className="action-button control-action"
          disabled={!availability.canCancel}
          onClick={onCancel}
          title={availability.cancelReason ?? "Cancel the active action"}
          aria-label={availability.canCancel ? "Cancel active action" : `Cancel disabled. ${availability.cancelReason}`}
          type="button"
        >
          <Ban size={17} />
          Cancel
        </button>
      </div>
    </section>
  );
}
