import { is3d, sameItem, type Draft, type ItemRef } from "../../../features/missions/ergodic/draft";
import { overflyable } from "../../../features/missions/ergodic/gmm";
import { ItemRow } from "./ItemRow";

interface ObstacleListProps {
  draft: Draft;
  readOnly: boolean;
  selected: ItemRef | null;
  onSelect: (item: ItemRef | null) => void;
  onEdit: (draft: Draft) => void;
}

/**
 * The mission's obstacles. Selecting one opens it in the inspector; buildings imported from the map
 * cannot be deleted, only dropped together with the map buildings toggle.
 *
 * @param props.onEdit - Receives the edited mission.
 */
export function ObstacleList({ draft, readOnly, selected, onSelect, onEdit }: ObstacleListProps) {
  const threeD = is3d(draft.settings.commandMode);
  if (draft.obstacles.length === 0) return null;
  return (
    <ul className="mission-items" aria-label="Obstacles">
      {draft.obstacles.map((obstacle, index) => {
        const item: ItemRef = { layer: "obstacle", index };
        const isSelected = sameItem(selected, item);
        return (
          <ItemRow
            key={index}
            selected={isSelected}
            onSelect={() => onSelect(isSelected ? null : item)}
            onDelete={readOnly || obstacle.fromMap ? undefined : () => onEdit({ ...draft, obstacles: draft.obstacles.filter((_, i) => i !== index) })}
            deleteLabel={`Delete obstacle ${index + 1}`}
          >
            <strong>
              {index + 1}. {obstacle.fromMap ? "building" : obstacle.kind}
            </strong>
            <small>
              {obstacle.height.toFixed(1)} m{obstacle.heightOverride ? " (corrected)" : ""}
              {threeD && <em className={overflyable(obstacle, draft) ? "overfly" : "full"}>{overflyable(obstacle, draft) ? " · over-flyable" : " · full height"}</em>}
            </small>
          </ItemRow>
        );
      })}
    </ul>
  );
}
