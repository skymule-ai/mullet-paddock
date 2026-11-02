import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

interface ItemRowProps {
  selected: boolean;
  onSelect: () => void;
  /** Leave out for an item that cannot be deleted. */
  onDelete?: () => void;
  deleteLabel?: string;
  /** Name and summary, inside the button that selects the item. */
  children: ReactNode;
}

/**
 * One obstacle or Gaussian in a builder list. Selecting it opens the inspector and highlights it on
 * the map; selecting it on the map brings its row into view.
 */
export function ItemRow({ selected, onSelect, onDelete, deleteLabel, children }: ItemRowProps) {
  const row = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    if (selected) row.current?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  return (
    <li ref={row} className="item-row">
      <button type="button" className="item-row-select" aria-pressed={selected} onClick={onSelect}>
        {children}
      </button>
      {onDelete && (
        <button type="button" className="icon-button" aria-label={deleteLabel} title="Delete" onClick={onDelete}>
          <X size={14} />
        </button>
      )}
    </li>
  );
}
