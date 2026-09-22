import {
  ArrowLeft,
  Box,
  Circle,
  CloudDownload,
  Copy,
  Download,
  FolderOpen,
  Map as MapIcon,
  MousePointer2,
  Pentagon,
  Redo2,
  Rocket,
  Satellite,
  Shuffle,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  X
} from "lucide-react";
import { NavigationControl, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";

import { gatewayClient } from "../../../api/client";
import { useDroneStore } from "../../../features/drones/droneStore";
import type { DroneStatus } from "../../../features/drones/droneTypes";
import { toLatLon, toLocal, type NorthEast } from "../../../features/missions/geo";
import {
  blobColor,
  COMMAND_MODES,
  is3d,
  outline,
  removeBlob,
  setBlobWeight,
  type CommandMode,
  type Draft,
  type VehicleLimits
} from "../../../features/missions/ergodic/draft";
import { STEPS, useErgodicDraft, type Step, type Tool } from "../../../features/missions/ergodic/draftStore";
import { inflationRadius, overflyable, randomBlobs, type RandomBlobOptions } from "../../../features/missions/ergodic/gmm";
import { withMapBuildings, withoutMapBuildings } from "../../../features/missions/ergodic/buildings";
import { draftWarnings, fromSpec, SCHEMA, toSpec } from "../../../features/missions/ergodic/spec";
import { frameworkAvailability, FRAMEWORKS } from "../../../features/missions/frameworks";
import { SATELLITE_LAYER, TERRAIN_SOURCE } from "../../../features/missions/mapStyle";
import { MissionStatusCard } from "../MissionStatusCard";
import { readBuildingFootprints } from "./ergodicLayers";
import { useHeightHandles } from "./useHeightHandles";
import { useMapEditor } from "./useMapEditor";

const FRAMEWORK = FRAMEWORKS[0];
// Offline downloads cover the drawn area plus this much around it, for context while flying.
const OFFLINE_PADDING_M = 200;
const VIEW_PITCH_DEG = 60;
// MapLibre stops at 60 degrees by default; a CAD-like orbit wants to look closer to the horizon.
const MAX_PITCH_DEG = 80;
const VIEW_EASE_MS = 500;
const STEP_LABELS: Record<Step, string> = { environment: "Environment", obstacles: "Obstacles", density: "Density", mission: "Mission" };
const TOOL_ICONS: Record<Tool, ReactNode> = {
  select: <MousePointer2 size={15} />,
  rect: <Square size={15} />,
  polygon: <Pentagon size={15} />,
  circle: <Circle size={15} />,
  blob: <Sparkles size={15} />
};
const TOOL_LABELS: Record<Tool, string> = { select: "Edit", rect: "Rectangle", polygon: "Polygon", circle: "Circle", blob: "Place blob" };
const STEP_TOOLS: Record<Step, Tool[]> = {
  environment: ["select", "rect", "polygon"],
  obstacles: ["select", "rect", "circle", "polygon"],
  density: ["select", "blob"],
  mission: []
};
const STEP_HINTS: Record<Step, string> = {
  environment: "Drag a rectangle or click polygon points (click the first point or press Enter to close). Drag corners to resize, the orange knob to rotate, an edge midpoint to add a vertex; double-click a vertex to remove it.",
  obstacles: "Draw rectangles, circles or polygons inside the environment and set each height (in the 3D view, drag the knob on top up or down). Drag the centre to move; double-click it to delete. Map buildings are immutable obstacles from the tiles on screen: keep the environment in view at street zoom.",
  density: "Click to place a Gaussian on the ground, drag its handles to stretch and turn it, or generate a random mixture. In the 3D view click a blob's centre dot or outline to select it: drag the N/E/Up arrows to move it, a ring to rotate it around that fixed axis, a white tip to stretch that sigma. Click the empty map or press Escape to deselect. Weights always sum to 1.",
  mission: "Name the mission, set its limits, then deploy it to the drone or download it."
};
const VEHICLE_LABELS: Record<keyof VehicleLimits, string> = {
  radius_m: "Radius (m)",
  clearance_m: "Clearance (m)",
  tracking_allowance_m: "Tracking allowance (m)",
  max_speed_mps: "Max speed (m/s)",
  max_accel_mps2: "Max accel (m/s²)",
  brake_accel_mps2: "Brake accel (m/s²)",
  reaction_time_s: "Reaction time (s)",
  max_vertical_speed_mps: "Max vertical speed, 3D (m/s)"
};

interface ErgodicBuilderProps {
  map: MapLibreMap | null;
  /** The target drone, or `null` when building offline. */
  drone: DroneStatus | null;
  onBack: () => void;
}

/**
 * The single-robot `ergodic/3` mission builder: environment, obstacles, density and mission
 * settings in four steps over the map, with undo/redo, 2D/3D view, file open/download,
 * offline tiles and deploy.
 */
export function ErgodicBuilder({ map, drone, onBack }: ErgodicBuilderProps) {
  useMapEditor(map);
  useHeightHandles(map);
  const { draft, step, tool, view, readOnly, mapBuildings, past, future, edit, reset, undo, redo, clear, setStep, setTool, setView, setMapBuildings } =
    useErgodicDraft();
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  // Drones with a GPS fix: clicks next to one snap to it (useMapEditor), so they work as landmarks.
  const landmarks = useDroneStore((state) =>
    Object.values(state.drones)
      .filter((candidate) => candidate.global_position_valid && candidate.lat !== null && candidate.lon !== null)
      .map((candidate) => candidate.id)
      .sort()
      .join(", ")
  );
  const [satellite, setSatellite] = useState(false);
  const [busy, setBusy] = useState(false);

  const dronePosition: NorthEast | null =
    drone?.global_position_valid && drone.lat !== null && drone.lon !== null ? toLocal([drone.lat, drone.lon], draft.anchor) : null;
  const warnings = useMemo(() => draftWarnings(draft, dronePosition), [draft, dronePosition?.[0], dronePosition?.[1]]);
  const framework = drone?.missions?.find((mission) => mission.framework === FRAMEWORK.framework);
  const deployable = drone !== null && frameworkAvailability(FRAMEWORK, drone).available;

  // The 3D view: terrain, free rotation and pitch; 2D goes back to the north-up plan view.
  // Switching terrain moves the camera: MapLibre re-elevates the centre as DEM tiles arrive and
  // rescales the zoom to keep the camera where it was. So the view keeps its centre and zoom
  // across the switch, and only tilts once the terrain has loaded.
  useEffect(() => {
    if (!map) return;
    const camera = { center: map.getCenter(), zoom: map.getZoom() };
    let current = true;
    if (view === "3d") {
      map.setMaxPitch(MAX_PITCH_DEG);
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: 1 });
      map.once("idle", () => {
        if (!current) return;
        map.jumpTo(camera);
        map.easeTo({ pitch: VIEW_PITCH_DEG, duration: VIEW_EASE_MS });
      });
    } else {
      map.setTerrain(null);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.jumpTo({ ...camera, pitch: 0, bearing: 0 });
    }
    return () => {
      current = false;
    };
  }, [map, view]);

  // A navigator in the corner while in 3D: zoom, and a compass that resets north on click and
  // turns and tilts the view on drag (it draws the current pitch).
  useEffect(() => {
    if (!map || view !== "3d") return;
    const navigator = new NavigationControl({ visualizePitch: true });
    map.addControl(navigator, "top-right");
    return () => {
      map.removeControl(navigator);
    };
  }, [map, view]);
  // Leaving the builder hands the dashboard map back north-up and flat.
  useEffect(
    () => () => {
      useErgodicDraft.getState().setView("2d");
      if (!map) return;
      map.setTerrain(null);
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.jumpTo({ pitch: 0, bearing: 0 });
      map.setMaxPitch(60);
    },
    [map]
  );

  useEffect(() => {
    if (map?.getLayer(SATELLITE_LAYER)) map.setLayoutProperty(SATELLITE_LAYER, "visibility", satellite ? "visible" : "none");
  }, [map, satellite]);

  // A new or opened mission: frame its environment.
  useEffect(() => {
    const { draft: current } = useErgodicDraft.getState();
    if (!map || !current.area) return;
    const corners = outline(current.area).map((point) => toLatLon(point, current.anchor));
    const lats = corners.map(([lat]) => lat);
    const lons = corners.map(([, lon]) => lon);
    map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 120, maxZoom: 20, duration: 0 });
  }, [map, draft.anchor]);

  const settings = (changes: Partial<Draft["settings"]>) => edit({ ...draft, settings: { ...draft.settings, ...changes } });

  const run = async (action: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true);
    try {
      setNotice(await action());
    } catch (error) {
      setNotice({ ok: false, message: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const deploy = () =>
    run(async () => {
      if (!drone) return { ok: false, message: "Select a drone to deploy" };
      const response = await gatewayClient.loadMission(drone.id, FRAMEWORK.framework, toSpec(draft) as unknown as Record<string, unknown>);
      return { ok: response.accepted, message: response.message };
    });

  const download = () =>
    run(async () => {
      const spec = toSpec(draft);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" }));
      link.download = `${spec.mission_id}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
      return { ok: true, message: `Saved ${spec.mission_id}.json` };
    });

  const open = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void run(async () => {
      reset(fromSpec(JSON.parse(await file.text())));
      return { ok: true, message: `Opened ${file.name}` };
    });
  };

  const downloadOffline = () =>
    run(async () => {
      let corners: [number, number][];
      if (draft.area) {
        const ring = outline(draft.area);
        const pad = OFFLINE_PADDING_M;
        const north = Math.max(...ring.map((p) => p[0])) + pad;
        const south = Math.min(...ring.map((p) => p[0])) - pad;
        const east = Math.max(...ring.map((p) => p[1])) + pad;
        const west = Math.min(...ring.map((p) => p[1])) - pad;
        corners = [toLatLon([south, west], draft.anchor), toLatLon([north, east], draft.anchor)];
      } else if (map) {
        const bounds = map.getBounds();
        corners = [[bounds.getSouth(), bounds.getWest()], [bounds.getNorth(), bounds.getEast()]];
      } else {
        return { ok: false, message: "Nothing to download yet" };
      }
      const result = await gatewayClient.prefetchTiles({ south: corners[0][0], west: corners[0][1], north: corners[1][0], east: corners[1][1] });
      return {
        ok: result.failed === 0,
        message: result.failed === 0 ? `${result.tiles} map and terrain tiles stored for offline use` : `${result.failed} of ${result.tiles} tiles failed to download`
      };
    });

  return (
    <div className="ergodic-builder">
      <div className="mission-builder-titlebar">
        <button type="button" className="icon-button" aria-label="Back to frameworks" title="Back to frameworks" onClick={onBack}>
          <ArrowLeft size={16} />
        </button>
        <div>
          <strong>{FRAMEWORK.label}</strong>
          <small>
            {SCHEMA} · {drone ? drone.id : "offline"}
          </small>
        </div>
      </div>

      <div className="mission-toolbar" role="toolbar" aria-label="Mission tools">
        <IconButton label="Undo" onClick={undo} disabled={readOnly || past.length === 0}>
          <Undo2 size={15} />
        </IconButton>
        <IconButton label="Redo" onClick={redo} disabled={readOnly || future.length === 0}>
          <Redo2 size={15} />
        </IconButton>
        <IconButton label="Erase all" onClick={clear} disabled={readOnly || (!draft.area && draft.blobs.length === 0)}>
          <Trash2 size={15} />
        </IconButton>
        <IconButton label={view === "3d" ? "2D view" : "3D view"} onClick={() => setView(view === "3d" ? "2d" : "3d")} pressed={view === "3d"}>
          {view === "3d" ? <MapIcon size={15} /> : <Box size={15} />}
        </IconButton>
        <IconButton label="Satellite imagery (online only)" onClick={() => setSatellite(!satellite)} pressed={satellite}>
          <Satellite size={15} />
        </IconButton>
        <label className="icon-button" title="Open a mission file" aria-label="Open a mission file">
          <FolderOpen size={15} />
          <input type="file" accept="application/json,.json" hidden onChange={open} />
        </label>
        <IconButton label="Download mission file" onClick={download} disabled={!draft.area || draft.blobs.length === 0}>
          <Download size={15} />
        </IconButton>
        <IconButton label="Download this area for offline use" onClick={downloadOffline} disabled={busy}>
          <CloudDownload size={15} />
        </IconButton>
      </div>

      {readOnly && (
        <div className="mission-readonly">
          <span>Inspecting a stored mission</span>
          <button
            type="button"
            className="action-button"
            onClick={() => reset({ ...draft, settings: { ...draft.settings, missionId: `${draft.settings.missionId}-copy` } })}
          >
            <Copy size={14} />
            Edit a copy
          </button>
        </div>
      )}

      <nav className="mission-steps" aria-label="Builder steps">
        {STEPS.map((candidate, index) => (
          <button key={candidate} type="button" className={candidate === step ? "active" : ""} aria-current={candidate === step ? "step" : undefined} onClick={() => setStep(candidate)}>
            <span>{index + 1}</span>
            {STEP_LABELS[candidate]}
          </button>
        ))}
      </nav>

      {!readOnly && STEP_TOOLS[step].length > 0 && (
        <div className="mission-tools" role="radiogroup" aria-label="Drawing tool">
          {STEP_TOOLS[step].map((candidate) => (
            <button key={candidate} type="button" role="radio" aria-checked={tool === candidate} className={tool === candidate ? "active" : ""} onClick={() => setTool(candidate)}>
              {TOOL_ICONS[candidate]}
              {TOOL_LABELS[candidate]}
            </button>
          ))}
        </div>
      )}
      <p className="mission-hint">{STEP_HINTS[step]}</p>
      {landmarks && !readOnly && <p className="mission-hint">GPS landmarks: {landmarks}. A click or drag next to a drone snaps to its position.</p>}

      {step === "obstacles" && (
        <>
          <label className="mission-toggle">
            <input
              type="checkbox"
              checked={mapBuildings}
              disabled={readOnly}
              onChange={(event) => {
                setMapBuildings(event.target.checked);
                edit(event.target.checked ? withMapBuildings(draft, map ? readBuildingFootprints(map) : []) : withoutMapBuildings(draft));
              }}
            />
            Map buildings as obstacles
          </label>
          <ObstacleList draft={draft} readOnly={readOnly} onEdit={edit} />
        </>
      )}
      {step === "density" && <DensityPanel draft={draft} readOnly={readOnly} onEdit={edit} onError={(message) => setNotice({ ok: false, message })} />}
      {step === "mission" && (
        <>
          <fieldset className="mission-form" disabled={readOnly}>
            <label>
              Mission id
              <input value={draft.settings.missionId} onChange={(event) => settings({ missionId: event.target.value })} />
            </label>
            <label>
              Command mode
              <select value={draft.settings.commandMode} onChange={(event) => settings({ commandMode: event.target.value as CommandMode })}>
                {COMMAND_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </label>
            <NumberField label="Duration (s)" value={draft.settings.durationS} min={1} onChange={(durationS) => settings({ durationS })} />
            <NumberField label="Ceiling (m above takeoff)" value={draft.settings.maxAltitudeM} min={0.5} onChange={(maxAltitudeM) => settings({ maxAltitudeM })} />
            {(Object.keys(VEHICLE_LABELS) as (keyof VehicleLimits)[]).map((key) => (
              <NumberField
                key={key}
                label={VEHICLE_LABELS[key]}
                value={draft.settings.vehicle[key]}
                min={0}
                step={0.05}
                onChange={(value) => settings({ vehicle: { ...draft.settings.vehicle, [key]: value } })}
              />
            ))}
          </fieldset>
          <p className="mission-hint">
            Safety margin {inflationRadius(draft.settings.vehicle, draft.settings.commandMode).toFixed(2)} m around every obstacle and boundary.
          </p>
          <button
            className="action-button control-action"
            type="button"
            disabled={!deployable || busy || warnings.some((warning) => warning.level === "error")}
            title={drone ? "Validates the mission on the drone and runs its preflight; Start mission flies it once READY" : "Select a drone to deploy"}
            onClick={() => void deploy()}
          >
            <Rocket size={17} />
            Deploy
          </button>
          {framework && <MissionStatusCard mission={framework} />}
        </>
      )}

      {notice && (
        <p className={`mission-result ${notice.ok ? "ok" : "fail"}`} role="status">
          {notice.message}
        </p>
      )}
      {warnings.length > 0 && (
        <ul className="mission-warnings" aria-label="Mission checks">
          {warnings.map((warning) => (
            <li key={warning.message} className={warning.level}>
              {warning.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IconButton({ label, onClick, disabled, pressed, children }: { label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; children: ReactNode }) {
  return (
    <button type="button" className={`icon-button ${pressed ? "active" : ""}`} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 0.1,
  disabled
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.valueAsNumber;
          if (Number.isFinite(next) && (min === undefined || next >= min) && (max === undefined || next <= max)) onChange(next);
        }}
      />
    </label>
  );
}

function ObstacleList({ draft, readOnly, onEdit }: { draft: Draft; readOnly: boolean; onEdit: (draft: Draft) => void }) {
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

function DensityPanel({ draft, readOnly, onEdit, onError }: { draft: Draft; readOnly: boolean; onEdit: (draft: Draft) => void; onError: (message: string) => void }) {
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
          <button type="button" className="action-button" disabled={!draft.area} onClick={generate}>
            <Shuffle size={15} />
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
