import { useState } from "react";

import { blobColor, is3d, removeBlob, sameItem, type Draft, type ItemRef } from "../../../features/missions/ergodic/draft";
import { useErgodicDraft } from "../../../features/missions/ergodic/draftStore";
import { randomBlobs, type RandomBlobOptions } from "../../../features/missions/ergodic/gmm";
import { NumberField } from "../../ui/NumberField";
import { ItemRow } from "./ItemRow";

interface DensityPanelProps {
  draft: Draft;
  readOnly: boolean;
  selected: ItemRef | null;
  onSelect: (item: ItemRef | null) => void;
  onEdit: (draft: Draft) => void;
  onError: (message: string) => void;
}

/**
 * The density step: a random mixture generator and the list of Gaussians. Selecting a Gaussian opens
 * it in the inspector.
 *
 * @param props.onEdit - Receives the edited mission.
 * @param props.onError - Receives the reason a mixture could not be generated.
 */
export function DensityPanel({ draft, readOnly, selected, onSelect, onEdit, onError }: DensityPanelProps) {
  const threeD = is3d(draft.settings.commandMode);
  const [options, setOptions] = useState<RandomBlobOptions>({ count: 4, sigmaMin: 2, sigmaMax: 8, altitudeMin: 2, altitudeMax: draft.settings.maxAltitudeM });
  const option = (key: keyof RandomBlobOptions) => (value: number) => setOptions({ ...options, [key]: value });
  const generate = () => {
    try {
      onEdit({ ...draft, blobs: randomBlobs(draft, options) });
      useErgodicDraft.getState().setTool("select");
    } catch (error) {
      onError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <>
      {!readOnly && (
        <fieldset className="mission-form mission-random">
          <legend>Random mixture</legend>
          <NumberField label="Gaussians" value={options.count} min={1} step={1} onChange={(count) => option("count")(Math.min(10, Math.round(count)))} />
          <NumberField label="σ min (m)" value={options.sigmaMin} min={0.2} onChange={option("sigmaMin")} />
          <NumberField label="σ max (m)" value={options.sigmaMax} min={options.sigmaMin} onChange={option("sigmaMax")} />
          <NumberField label="Altitude min (m)" value={options.altitudeMin} min={0} disabled={!threeD} onChange={option("altitudeMin")} />
          <NumberField label="Altitude max (m)" value={options.altitudeMax} min={options.altitudeMin} disabled={!threeD} onChange={option("altitudeMax")} />
          <button type="button" className="btn" disabled={!draft.area} onClick={generate}>
            {draft.blobs.length ? "Regenerate" : "Generate"}
          </button>
        </fieldset>
      )}
      {draft.blobs.length > 0 && (
        <ul className="mission-items" aria-label="Density blobs">
          {draft.blobs.map((blob, index) => {
            const item: ItemRef = { layer: "blob", index };
            const isSelected = sameItem(selected, item);
            return (
              <ItemRow
                key={index}
                selected={isSelected}
                onSelect={() => onSelect(isSelected ? null : item)}
                onDelete={readOnly ? undefined : () => onEdit({ ...draft, blobs: removeBlob(draft.blobs, index) })}
                deleteLabel={`Delete blob ${index + 1}`}
              >
                <strong className="item-row-title">
                  <span className="blob-swatch" style={{ background: blobColor(index) }} aria-hidden="true">
                    {index + 1}
                  </span>
                  Gaussian {index + 1}
                </strong>
                <small>
                  weight {blob.weight.toFixed(2)} · {blob.altitude.toFixed(1)} m
                </small>
              </ItemRow>
            );
          })}
        </ul>
      )}
    </>
  );
}
