// The `ergodic/3` mission spec (see the ergodic framework's README) and the builder's advisory
// checks. The drone validates every spec itself; these checks only catch mistakes while drawing.

import { toLatLon, toLocal, type LatLon, type NorthEast } from "../geo";
import {
  clearance,
  COMMAND_MODES,
  is3d,
  isSimple,
  newDraft,
  normalizeWeights,
  outline,
  type Blob,
  type CommandMode,
  type Draft,
  type Obstacle,
  type VehicleLimits
} from "./draft";
import { blocksAt, gridCells, inflationRadius, MAX_GRID_CELLS, overflyable } from "./gmm";

export const SCHEMA = "ergodic/3";
export const LEGACY_SCHEMA = "ergodic/2";

type SpecObstacle =
  | { type: "circle"; center: LatLon; radius_m: number; height_m: number }
  | { type: "polygon"; points: LatLon[]; height_m: number };

export interface ErgodicSpec {
  schema: typeof SCHEMA;
  mission_id: string;
  command_mode: CommandMode;
  duration_s: number;
  max_altitude_m: number;
  vehicle: VehicleLimits;
  area: LatLon[];
  obstacles: SpecObstacle[];
  density: {
    mean: [lat: number, lon: number, altitude_m: number];
    sigma_major_m: number;
    sigma_minor_m: number;
    sigma_vertical_m: number;
    bearing_deg: number;
    pitch_deg: number;
    roll_deg: number;
    weight: number;
  }[];
}

const DEGREES = 180 / Math.PI;
// About a millimetre: enough to survive the drone's projection, short enough to read.
const round = (value: number, digits: number) => Number(value.toFixed(digits));
const wrapDeg = (radians: number) => round(((radians * DEGREES) % 360 + 360) % 360, 2);
const unwrapDeg = (degrees: number) => {
  const wrapped = ((degrees % 360) + 360) % 360;
  return (wrapped > 180 ? wrapped - 360 : wrapped) / DEGREES;
};

/**
 * Writes the draft as an `ergodic/3` spec in WGS84.
 *
 * @param draft - The mission; it needs an area and at least one blob.
 * @returns The spec document.
 * @throws Error naming what is missing.
 */
export function toSpec(draft: Draft): ErgodicSpec {
  if (!draft.area) throw new Error("Draw the environment first");
  if (draft.blobs.length === 0) throw new Error("Add at least one density blob");
  const latLon = (point: NorthEast): LatLon => {
    const [lat, lon] = toLatLon(point, draft.anchor);
    return [round(lat, 8), round(lon, 8)];
  };
  const { settings } = draft;
  return {
    schema: SCHEMA,
    mission_id: settings.missionId,
    command_mode: settings.commandMode,
    duration_s: settings.durationS,
    max_altitude_m: settings.maxAltitudeM,
    vehicle: { ...settings.vehicle },
    area: outline(draft.area).map(latLon),
    obstacles: draft.obstacles.map((obstacle): SpecObstacle =>
      obstacle.kind === "circle"
        ? { type: "circle", center: latLon(obstacle.center), radius_m: round(obstacle.radius, 3), height_m: obstacle.height }
        : { type: "polygon", points: outline(obstacle).map(latLon), height_m: obstacle.height }
    ),
    density: draft.blobs.map((blob) => ({
      mean: [...latLon(blob.mean), blob.altitude],
      sigma_major_m: round(blob.sigmaMajor, 3),
      sigma_minor_m: round(blob.sigmaMinor, 3),
      sigma_vertical_m: round(blob.sigmaVertical, 3),
      bearing_deg: wrapDeg(blob.bearing),
      pitch_deg: wrapDeg(blob.pitch),
      roll_deg: wrapDeg(blob.roll),
      weight: round(blob.weight, 4)
    }))
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isPair = (value: unknown): value is LatLon => Array.isArray(value) && value.length >= 2 && value.slice(0, 2).every(Number.isFinite);

/**
 * Reads a spec back into an editable draft (rectangles come back as polygons).
 *
 * @param value - A parsed JSON document.
 * @returns The draft, anchored at the first area vertex.
 * @throws Error when the document is not an `ergodic/3` or `ergodic/2` spec.
 */
export function fromSpec(value: unknown): Draft {
  if (!isObject(value) || (value.schema !== SCHEMA && value.schema !== LEGACY_SCHEMA)) throw new Error(`Not an ${SCHEMA} mission spec`);
  const area = value.area;
  if (!Array.isArray(area) || area.length < 3 || !area.every(isPair)) throw new Error("The spec has no valid area");
  const anchor: LatLon = [area[0][0], area[0][1]];
  const local = (point: LatLon) => toLocal(point, anchor);
  const draft = newDraft(anchor);
  const mode = COMMAND_MODES.find((candidate) => candidate === value.command_mode) ?? draft.settings.commandMode;
  const number = (field: unknown, fallback: number) => (Number.isFinite(field) ? (field as number) : fallback);
  const obstacles: Obstacle[] = (Array.isArray(value.obstacles) ? value.obstacles : []).flatMap((item): Obstacle[] => {
    if (!isObject(item)) return [];
    const height = number(item.height_m, draft.settings.maxAltitudeM);
    if (item.type === "circle" && isPair(item.center)) {
      return [{ kind: "circle", center: local(item.center), radius: number(item.radius_m, 1), height }];
    }
    if (item.type === "polygon" && Array.isArray(item.points) && item.points.every(isPair)) {
      return [{ kind: "polygon", points: item.points.map(local), height }];
    }
    return [];
  });
  const blobs: Blob[] = (Array.isArray(value.density) ? value.density : []).flatMap((item): Blob[] => {
    if (!isObject(item) || !isPair(item.mean)) return [];
    const mean = item.mean as number[];
    return [
      {
        mean: local([mean[0], mean[1]]),
        altitude: number(mean[2], 1),
        sigmaMajor: number(item.sigma_major_m, 1),
        sigmaMinor: number(item.sigma_minor_m, 1),
        sigmaVertical: number(item.sigma_vertical_m, 1),
        bearing: unwrapDeg(number(item.bearing_deg, 0)),
        pitch: unwrapDeg(number(item.pitch_deg, 0)),
        roll: unwrapDeg(number(item.roll_deg, 0)),
        weight: number(item.weight, 1)
      }
    ];
  });
  return {
    anchor,
    area: { kind: "polygon", points: area.map(local) },
    obstacles,
    blobs: normalizeWeights(blobs),
    settings: {
      missionId: typeof value.mission_id === "string" && value.mission_id ? value.mission_id : draft.settings.missionId,
      commandMode: mode,
      durationS: number(value.duration_s, draft.settings.durationS),
      maxAltitudeM: number(value.max_altitude_m, draft.settings.maxAltitudeM),
      vehicle: isObject(value.vehicle) ? { ...draft.settings.vehicle, ...(value.vehicle as Partial<VehicleLimits>) } : draft.settings.vehicle
    }
  };
}

export type WarningLevel = "error" | "warning" | "info";

export interface DraftWarning {
  level: WarningLevel;
  message: string;
}

/**
 * Advisory checks while drawing; errors are what the drone would certainly refuse.
 *
 * @param draft - The mission.
 * @param drone - The selected drone's live position in draft metres, when known.
 * @returns Warnings, errors first.
 */
export function draftWarnings(draft: Draft, drone: NorthEast | null = null): DraftWarning[] {
  const warnings: DraftWarning[] = [];
  const { settings } = draft;
  const margin = inflationRadius(settings.vehicle, settings.commandMode);
  const area = draft.area;
  if (!area) return [{ level: "error", message: "Draw the environment" }];
  if (!isSimple(outline(area))) warnings.push({ level: "error", message: "The environment boundary crosses itself" });
  if (draft.blobs.length === 0) warnings.push({ level: "error", message: "Add at least one density blob" });
  const cells = gridCells(draft);
  if (cells > MAX_GRID_CELLS) {
    const unit = is3d(settings.commandMode) ? "voxels" : "cells";
    warnings.push({ level: "error", message: `The environment needs ${(cells / 1e6).toFixed(1)} M grid ${unit}; the drone holds ${MAX_GRID_CELLS / 1e6} M: draw a smaller area` });
  }
  if (is3d(settings.commandMode) && settings.maxAltitudeM <= 2 * margin + 0.5) {
    warnings.push({ level: "error", message: `The ceiling must exceed ${(2 * margin + 0.5).toFixed(2)} m to leave room between the margins` });
  }

  const ring = outline(area);
  draft.obstacles.forEach((obstacle, index) => {
    if (outline(obstacle).every((point) => clearance(point, area) > 0) && ring.every((point) => clearance(point, obstacle) > 0)) {
      warnings.push({ level: "warning", message: `Obstacle ${index + 1} lies outside the environment` });
    }
    if (is3d(settings.commandMode) && !overflyable(obstacle, draft)) {
      warnings.push({ level: "warning", message: `Obstacle ${index + 1} is treated as full height: no room to fly over it under the ceiling` });
    }
  });
  if (!is3d(settings.commandMode) && draft.obstacles.length > 0) {
    warnings.push({ level: "info", message: "Planar mode: every obstacle blocks all altitudes and blob altitudes are ignored" });
  }

  draft.blobs.forEach((blob, index) => {
    if (clearance(blob.mean, area) > -margin) {
      warnings.push({ level: "error", message: `Blob ${index + 1} is outside the environment or within its ${margin.toFixed(2)} m margin` });
    } else if (draft.obstacles.some((obstacle) => blocksAt(obstacle, draft, blob.altitude) && clearance(blob.mean, obstacle) <= margin)) {
      warnings.push({ level: "error", message: `Blob ${index + 1} sits inside an obstacle's ${margin.toFixed(2)} m margin` });
    }
    if (blob.altitude > settings.maxAltitudeM) {
      warnings.push({ level: "error", message: `Blob ${index + 1} is above the ${settings.maxAltitudeM} m ceiling` });
    } else if (is3d(settings.commandMode) && (blob.altitude < margin || blob.altitude > settings.maxAltitudeM - margin)) {
      warnings.push({ level: "error", message: `Blob ${index + 1} is within the ${margin.toFixed(2)} m margin of the ground or the ceiling` });
    }
  });

  if (drone && clearance(drone, area) > -margin) {
    warnings.push({ level: "info", message: "The drone is outside the environment: bring it inside before starting the mission" });
  }
  const order: Record<WarningLevel, number> = { error: 0, warning: 1, info: 2 };
  return warnings.sort((a, b) => order[a.level] - order[b.level]);
}
