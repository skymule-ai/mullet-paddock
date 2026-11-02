import { X } from "lucide-react";
import { useState } from "react";

import { blobColor, is3d, removeBlob, setBlobWeight, type Draft } from "../../../features/missions/ergodic/draft";
import { useErgodicDraft } from "../../../features/missions/ergodic/draftStore";
import { randomBlobs, type RandomBlobOptions } from "../../../features/missions/ergodic/gmm";
import { NumberField } from "../../ui/NumberField";

/**
 * The density step: a random mixture generator and the list of Gaussians.
 *
 * @param props.onEdit - Receives the edited mission.
 * @param props.onError - Receives the reason a mixture could not be generated.
 */
export function DensityPanel({ draft, readOnly, onEdit, onError }: { draft: Draft; readOnly: boolean; onEdit: (draft: Draft) => void; onError: (message: string) => void }) {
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
  const update = (index: number, changes: Partial<Draft["blobs"][number]>) =>
    onEdit({ ...draft, blobs: draft.blobs.map((blob, i) => (i === index ? { ...blob, ...changes } : blob)) });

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
          {draft.blobs.map((blob, index) => (
            <li key={index}>
              <span className="blob-swatch" style={{ background: blobColor(index) }} aria-label={`Blob ${index + 1}`}>
                {index + 1}
              </span>
              <NumberField
                label="Weight"
                value={Number(blob.weight.toFixed(3))}
                min={0.01}
                max={1}
                step={0.01}
                disabled={readOnly}
                onChange={(weight) => onEdit({ ...draft, blobs: setBlobWeight(draft.blobs, index, weight) })}
              />
              <NumberField label="Alt (m)" value={blob.altitude} min={0.1} max={draft.settings.maxAltitudeM} disabled={readOnly} onChange={(altitude) => update(index, { altitude })} />
              <NumberField label="σ vert (m)" value={blob.sigmaVertical} min={0.2} disabled={readOnly} onChange={(sigmaVertical) => update(index, { sigmaVertical })} />
              {!readOnly && (
                <button type="button" className="icon-button" aria-label={`Delete blob ${index + 1}`} title="Delete" onClick={() => onEdit({ ...draft, blobs: removeBlob(draft.blobs, index) })}>
                  <X size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
