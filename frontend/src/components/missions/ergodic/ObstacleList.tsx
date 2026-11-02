import { X } from "lucide-react";

import { is3d, type Draft } from "../../../features/missions/ergodic/draft";
import { overflyable } from "../../../features/missions/ergodic/gmm";
import { NumberField } from "../../ui/NumberField";

/**
 * The mission's obstacles, with each one's height. Buildings imported from the map stay read-only.
 *
 * @param props.onEdit - Receives the edited mission.
 */
export function ObstacleList({ draft, readOnly, onEdit }: { draft: Draft; readOnly: boolean; onEdit: (draft: Draft) => void }) {
  const threeD = is3d(draft.settings.commandMode);
  if (draft.obstacles.length === 0) return null;
  return (
    <ul className="mission-items" aria-label="Obstacles">
      {draft.obstacles.map((obstacle, index) => (
        <li key={index}>
          <span>
            {index + 1}. {obstacle.fromMap ? "building" : obstacle.kind}
            {threeD && <em className={overflyable(obstacle, draft) ? "overfly" : "full"}>{overflyable(obstacle, draft) ? "over-flyable" : "full height"}</em>}
          </span>
          <NumberField
            label="Height (m)"
            value={obstacle.height}
            min={0.1}
            disabled={readOnly || Boolean(obstacle.fromMap)}
            onChange={(height) => onEdit({ ...draft, obstacles: draft.obstacles.map((item, i) => (i === index ? { ...item, height } : item)) })}
          />
          {!readOnly && !obstacle.fromMap && (
            <button type="button" className="icon-button" aria-label={`Delete obstacle ${index + 1}`} title="Delete" onClick={() => onEdit({ ...draft, obstacles: draft.obstacles.filter((_, i) => i !== index) })}>
              <X size={14} />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
