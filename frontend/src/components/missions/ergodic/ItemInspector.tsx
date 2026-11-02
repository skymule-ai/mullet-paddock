import { X } from "lucide-react";

import {
  blobColor,
  centerOf,
  fromDegrees,
  is3d,
  MAX_SIGMA_M,
  MIN_BLOB_ALTITUDE_M,
  MIN_OBSTACLE_HEIGHT_M,
  MIN_SIGMA_M,
  MIN_SIZE_M,
  moveShapeHandle,
  setBlobWeight,
  toDegrees,
  type Blob,
  type Draft,
  type ItemRef,
  type Obstacle
} from "../../../features/missions/ergodic/draft";
import type { NorthEast } from "../../../features/missions/geo";
import { Card } from "../../ui/Card";
import { NumberField } from "../../ui/NumberField";

const METRE_DECIMALS = 2;
const ANGLE_DECIMALS = 1;
const WEIGHT_DECIMALS = 3;
const ANGLE_STEP_DEG = 1;
const MAX_PITCH_DEG = 90;
const MAX_ROLL_DEG = 180;

const rounded = (value: number, decimals: number) => Number(value.toFixed(decimals));
const wrapDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

interface ItemInspectorProps {
  draft: Draft;
  item: ItemRef;
  readOnly: boolean;
  onEdit: (draft: Draft) => void;
  onClose: () => void;
}

/**
 * Every parameter of the selected obstacle or Gaussian, readable and typeable, for what the map
 * handles cannot set exactly.
 *
 * @param props.item - The selected item; it must exist in the draft.
 * @param props.onEdit - Receives the edited mission, once per committed field.
 * @param props.onClose - Clears the selection.
 */
export function ItemInspector({ draft, item, readOnly, onEdit, onClose }: ItemInspectorProps) {
  const title = item.layer === "blob" ? `Gaussian ${item.index + 1}` : `Obstacle ${item.index + 1}`;

  return (
    <Card label="Inspector" className="mission-inspector">
      <header className="inspector-heading">
        <h2 className="inspector-title">
          {item.layer === "blob" && <span className="blob-swatch" style={{ background: blobColor(item.index) }} aria-hidden="true" />}
          {title}
        </h2>
        <button type="button" className="icon-button" aria-label="Close inspector" title="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </header>
      <fieldset className="mission-form" disabled={readOnly}>
        {item.layer === "blob" ? <BlobFields draft={draft} index={item.index} onEdit={onEdit} /> : <ObstacleFields draft={draft} index={item.index} onEdit={onEdit} />}
      </fieldset>
    </Card>
  );
}

interface FieldsProps {
  draft: Draft;
  index: number;
  onEdit: (draft: Draft) => void;
}

function BlobFields({ draft, index, onEdit }: FieldsProps) {
  const blob = draft.blobs[index];
  const update = (changes: Partial<Blob>) => onEdit({ ...draft, blobs: draft.blobs.map((other, i) => (i === index ? { ...other, ...changes } : other)) });
  const sigma = (label: string, key: "sigmaMajor" | "sigmaMinor" | "sigmaVertical") => (
    <NumberField label={label} value={rounded(blob[key], METRE_DECIMALS)} min={MIN_SIGMA_M} max={MAX_SIGMA_M} onChange={(value) => update({ [key]: value })} />
  );

  return (
    <>
      <NumberField label="North (m)" value={rounded(blob.mean[0], METRE_DECIMALS)} onChange={(north) => update({ mean: [north, blob.mean[1]] })} />
      <NumberField label="East (m)" value={rounded(blob.mean[1], METRE_DECIMALS)} onChange={(east) => update({ mean: [blob.mean[0], east] })} />
      <NumberField label="Altitude (m)" value={rounded(blob.altitude, METRE_DECIMALS)} min={MIN_BLOB_ALTITUDE_M} max={draft.settings.maxAltitudeM} onChange={(altitude) => update({ altitude })} />
      <NumberField
        label="Weight"
        value={rounded(blob.weight, WEIGHT_DECIMALS)}
        min={0.01}
        max={1}
        step={0.01}
        onChange={(weight) => onEdit({ ...draft, blobs: setBlobWeight(draft.blobs, index, weight) })}
      />
      {sigma("σ major (m)", "sigmaMajor")}
      {sigma("σ minor (m)", "sigmaMinor")}
      {sigma("σ vertical (m)", "sigmaVertical")}
      <NumberField
        label="Bearing (°)"
        value={rounded(wrapDegrees(toDegrees(blob.bearing)), ANGLE_DECIMALS)}
        step={ANGLE_STEP_DEG}
        onChange={(degrees) => update({ bearing: fromDegrees(wrapDegrees(degrees)) })}
      />
      <NumberField
        label="Pitch (°)"
        value={rounded(toDegrees(blob.pitch), ANGLE_DECIMALS)}
        min={-MAX_PITCH_DEG}
        max={MAX_PITCH_DEG}
        step={ANGLE_STEP_DEG}
        onChange={(degrees) => update({ pitch: fromDegrees(degrees) })}
      />
      <NumberField
        label="Roll (°)"
        value={rounded(toDegrees(blob.roll), ANGLE_DECIMALS)}
        min={-MAX_ROLL_DEG}
        max={MAX_ROLL_DEG}
        step={ANGLE_STEP_DEG}
        onChange={(degrees) => update({ roll: fromDegrees(degrees) })}
      />
      {!is3d(draft.settings.commandMode) && (
        <p className="mission-hint inspector-note">
          Planar mode ignores altitude. Pitch, roll and σ vertical still shape the footprint the drone flies, though the 2D rings draw only σ major, σ minor and bearing.
        </p>
      )}
    </>
  );
}

function ObstacleFields({ draft, index, onEdit }: FieldsProps) {
  const obstacle = draft.obstacles[index];
  const update = (next: Obstacle) => onEdit({ ...draft, obstacles: draft.obstacles.map((other, i) => (i === index ? next : other)) });
  const moveCenter = (to: NorthEast) => update(moveShapeHandle(obstacle, { kind: "center", index: 0, position: centerOf(obstacle) }, to));
  const center = centerOf(obstacle);

  const height = (
    <NumberField
      label="Height (m)"
      value={rounded(obstacle.height, METRE_DECIMALS)}
      min={MIN_OBSTACLE_HEIGHT_M}
      onChange={(value) => update({ ...obstacle, height: value, ...(obstacle.fromMap ? { heightOverride: true } : {}) })}
    />
  );

  // A building's footprint comes from the map and is replaced when the area changes; only its height sticks.
  if (obstacle.fromMap) {
    return (
      <>
        {height}
        <p className="mission-hint inspector-note">
          Building footprint from the map, {obstacle.kind === "polygon" ? obstacle.points.length : 0} vertices. Correct the height when the map data is wrong.
        </p>
      </>
    );
  }

  return (
    <>
      <NumberField label="North (m)" value={rounded(center[0], METRE_DECIMALS)} onChange={(north) => moveCenter([north, center[1]])} />
      <NumberField label="East (m)" value={rounded(center[1], METRE_DECIMALS)} onChange={(east) => moveCenter([center[0], east])} />
      {height}
      {obstacle.kind === "circle" && (
        <NumberField label="Radius (m)" value={rounded(obstacle.radius, METRE_DECIMALS)} min={MIN_SIZE_M / 2} onChange={(radius) => update({ ...obstacle, radius })} />
      )}
      {obstacle.kind === "rect" && (
        <>
          <NumberField label="Length (m)" value={rounded(obstacle.length, METRE_DECIMALS)} min={MIN_SIZE_M} onChange={(length) => update({ ...obstacle, length })} />
          <NumberField label="Width (m)" value={rounded(obstacle.width, METRE_DECIMALS)} min={MIN_SIZE_M} onChange={(width) => update({ ...obstacle, width })} />
          <NumberField
            label="Rotation (°)"
            value={rounded(wrapDegrees(toDegrees(obstacle.rotation)), ANGLE_DECIMALS)}
            step={ANGLE_STEP_DEG}
            onChange={(degrees) => update({ ...obstacle, rotation: fromDegrees(wrapDegrees(degrees)) })}
          />
        </>
      )}
      {obstacle.kind === "polygon" &&
        obstacle.points.map((point, vertex) => {
          const moveVertex = (to: NorthEast) => update(moveShapeHandle(obstacle, { kind: "vertex", index: vertex, position: point }, to));
          return (
            <div key={vertex} className="inspector-vertex">
              <NumberField label={`Vertex ${vertex + 1} N (m)`} value={rounded(point[0], METRE_DECIMALS)} onChange={(north) => moveVertex([north, point[1]])} />
              <NumberField label={`Vertex ${vertex + 1} E (m)`} value={rounded(point[1], METRE_DECIMALS)} onChange={(east) => moveVertex([point[0], east])} />
            </div>
          );
        })}
    </>
  );
}
