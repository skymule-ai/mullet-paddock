import { ArrowLeft, Circle, Copy, Crosshair, MousePointer2, Pentagon, Square } from "lucide-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMemo, useState, type ChangeEvent, type ReactNode } from "react";

import { gatewayClient } from "../../../api/client";
import { ROUTES } from "../../../app/routes";
import { useDroneStore } from "../../../features/drones/droneStore";
import type { DroneStatus } from "../../../features/drones/droneTypes";
import { hasStartableMission } from "../../../features/drones/droneUtils";
import { toLatLon, toLocal, type NorthEast } from "../../../features/missions/geo";
import { outline } from "../../../features/missions/ergodic/draft";
import { STEPS, useErgodicDraft, type Step, type Tool } from "../../../features/missions/ergodic/draftStore";
import { withMapBuildings, withoutMapBuildings } from "../../../features/missions/ergodic/buildings";
import { draftWarnings, fromSpec, SCHEMA, toSpec } from "../../../features/missions/ergodic/spec";
import { frameworkAvailability, FRAMEWORKS } from "../../../features/missions/frameworks";
import { MissionStatusCard } from "../MissionStatusCard";
import { BuilderToolbar } from "./BuilderToolbar";
import { DensityPanel } from "./DensityPanel";
import { readBuildingFootprints } from "./ergodicLayers";
import { ItemInspector } from "./ItemInspector";
import { MissionSettings } from "./MissionSettings";
import { ObstacleList } from "./ObstacleList";
import { useBuilderCamera } from "./useBuilderCamera";
import { useHeightHandles } from "./useHeightHandles";
import { useMapEditor } from "./useMapEditor";

const FRAMEWORK = FRAMEWORKS[0];
// Offline downloads cover the drawn area plus this much around it, for context while flying.
const OFFLINE_PADDING_M = 200;
const STEP_LABELS: Record<Step, string> = { environment: "Environment", obstacles: "Obstacles", density: "Density", mission: "Mission" };
const TOOL_ICONS: Record<Tool, ReactNode> = {
  select: <MousePointer2 size={15} />,
  rect: <Square size={15} />,
  polygon: <Pentagon size={15} />,
  circle: <Circle size={15} />,
  blob: <Crosshair size={15} />
};
const TOOL_LABELS: Record<Tool, string> = { select: "Edit", rect: "Rectangle", polygon: "Polygon", circle: "Circle", blob: "Place blob" };
const STEP_TOOLS: Record<Step, Tool[]> = {
  environment: ["select", "rect", "polygon"],
  obstacles: ["select", "rect", "circle", "polygon"],
  density: ["select", "blob"],
  mission: []
};
const STEP_HINTS: Record<Step, string> = {
  environment: "Draw the area the drone may fly in.",
  obstacles: "Draw obstacles, or select one to type its size and height.",
  density: "Place Gaussians where the drone should spend its time, or select one to type its parameters.",
  mission: "Name the mission, set its limits, then deploy it to the drone or download it."
};
const STEP_HELP: Partial<Record<Step, string>> = {
  environment: "Drag a rectangle or click polygon points (click the first point or press Enter to close). Drag corners to resize, the orange knob to rotate, an edge midpoint to add a vertex; double-click a vertex to remove it.",
  obstacles: "Draw rectangles, circles or polygons inside the environment. Select one to type its size, position and height (in the 3D view, or drag the knob on top up or down). Drag the centre to move; double-click it to delete. Map buildings come from the tiles on screen, so keep the environment in view at street zoom: their footprint is fixed, but select one to correct its height.",
  density: "Click to place a Gaussian on the ground, drag its handles to stretch and turn it, or generate a random mixture. Select one to type every parameter. In the 3D view click a blob's centre dot or outline to select it: drag the N/E/Up arrows to move it, a ring to rotate it around that fixed axis, a white tip to stretch that sigma. Click the empty map or press Escape to deselect. Weights always sum to 1."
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
  const { draft, step, tool, view, readOnly, mapBuildings, selected, edit, reset, select, setStep, setTool, setMapBuildings } = useErgodicDraft();
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  // Drones with a GPS fix: clicks next to one snap to it (useMapEditor), so they work as landmarks.
  const landmarks = useDroneStore((state) =>
    Object.values(state.drones)
      .filter((candidate) => candidate.global_position_valid && candidate.lat !== null && candidate.lon !== null)
      .map((candidate) => candidate.id)
      .sort()
      .join(", ")
  );
  const [busy, setBusy] = useState(false);

  useBuilderCamera(map, view, draft.anchor);

  const dronePosition: NorthEast | null =
    drone?.global_position_valid && drone.lat !== null && drone.lon !== null ? toLocal([drone.lat, drone.lon], draft.anchor) : null;
  const warnings = useMemo(() => draftWarnings(draft, dronePosition), [draft, dronePosition?.[0], dronePosition?.[1]]);
  const framework = drone?.missions?.find((mission) => mission.framework === FRAMEWORK.framework);
  const deployable = drone !== null && frameworkAvailability(FRAMEWORK, drone).available;
  const startable = hasStartableMission(drone);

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
    <>
      <aside className="card mission-builder-panel" aria-label="Mission builder">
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

          <BuilderToolbar
            onOpen={open}
            onDownload={() => void download()}
            onDownloadOffline={() => void downloadOffline()}
            busy={busy}
          />

          {readOnly && (
            <div className="mission-readonly">
              <span>Inspecting a stored mission</span>
              <button
                type="button"
                className="btn"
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
          {STEP_HELP[step] && (
            <details className="mission-more">
              <summary>How to draw</summary>
              <p className="mission-hint">{STEP_HELP[step]}</p>
              {landmarks && !readOnly && <p className="mission-hint">GPS landmarks: {landmarks}. A click or drag next to a drone snaps to its position.</p>}
            </details>
          )}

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
              <ObstacleList draft={draft} readOnly={readOnly} selected={selected} onSelect={select} onEdit={edit} />
            </>
          )}
          {step === "density" && (
            <DensityPanel draft={draft} readOnly={readOnly} selected={selected} onSelect={select} onEdit={edit} onError={(message) => setNotice({ ok: false, message })} />
          )}
          {step === "mission" && (
            <>
              <MissionSettings draft={draft} readOnly={readOnly} onEdit={edit} />
              <button
                className={`btn btn-command ${startable ? "" : "btn-primary"}`}
                type="button"
                disabled={!deployable || busy || warnings.some((warning) => warning.level === "error")}
                title={drone ? "Validates the mission on the drone and runs its preflight; Start mission flies it once READY" : "Select a drone to deploy"}
                onClick={() => void deploy()}
              >
                Deploy
              </button>
              {drone && startable && (
                <a className="btn btn-primary btn-command" href={ROUTES.fly} onClick={() => useDroneStore.getState().selectDrone(drone.id)}>
                  Fly this mission →
                </a>
              )}
              {framework && <MissionStatusCard mission={framework} />}
            </>
          )}

          {notice && (
            <p className={`mission-result ${notice.ok ? "ok" : "fail"}`} role="status">
              {notice.message}
            </p>
          )}
          {warnings.length > 0 && (
            <section className="mission-builder-section" aria-label="Mission checks">
              <span className="eyebrow">
                Checks <span className="count-chip" data-level={warnings[0].level}>{warnings.length}</span>
              </span>
              <ul className="mission-warnings">
                {warnings.map((warning) => (
                  <li key={warning.message} className={warning.level}>
                    {warning.message}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </aside>
      {selected && <ItemInspector draft={draft} item={selected} readOnly={readOnly} onEdit={edit} onClose={() => select(null)} />}
    </>
  );
}
