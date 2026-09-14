import { ArrowLeft, CircleCheck, CircleX, Rocket, Route, Upload } from "lucide-react";
import { useState, type ChangeEvent } from "react";

import { gatewayClient } from "../api/client";
import { useDroneStore } from "../features/drones/droneStore";
import type { MissionFramework } from "../features/drones/droneTypes";
import { DroneMap } from "./DroneMap";

// Deploys a mission spec to a framework on the selected drone and follows its preflight. The
// drone is the validator: it reports every check back through MissionStatus. Spec coordinates
// are WGS84 [lat, lon] and sizes are metres; the drone converts them to its own local frame.
export function MissionBuilder() {
  const drone = useDroneStore((state) => (state.selectedDroneId ? state.drones[state.selectedDroneId] ?? null : null));
  const frameworks = drone?.missions ?? [];
  const [frameworkName, setFrameworkName] = useState<string | null>(null);
  const [specText, setSpecText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const framework = frameworks.find((candidate) => candidate.framework === frameworkName) ?? frameworks[0] ?? null;

  const deploy = async () => {
    if (!drone || !framework) return;
    let spec: Record<string, unknown>;
    try {
      spec = JSON.parse(specText);
    } catch {
      setResult({ ok: false, message: "The spec is not valid JSON" });
      return;
    }
    setBusy(true);
    try {
      const response = await gatewayClient.loadMission(drone.id, framework.framework, spec);
      setResult({ ok: response.accepted, message: response.message });
    } catch (error) {
      setResult({ ok: false, message: String(error) });
    } finally {
      setBusy(false);
    }
  };

  const readFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) void file.text().then(setSpecText);
  };

  return (
    <main className="mission-builder">
      <DroneMap />
      <aside className="panel mission-builder-panel" aria-label="Mission builder">
        <a className="mission-builder-back" href="#/">
          <ArrowLeft size={16} />
          Dashboard
        </a>
        <div className="panel-heading">
          <Route size={18} />
          <h2>Mission Builder</h2>
        </div>
        <section className="mission-builder-section">
          <span className="eyebrow">Mission frameworks{drone ? ` on ${drone.id}` : ""}</span>
          {frameworks.length === 0 ? (
            <div className="empty-panel">No mission frameworks discovered</div>
          ) : (
            <select
              aria-label="Mission framework"
              value={framework?.framework}
              onChange={(event) => setFrameworkName(event.target.value)}
            >
              {frameworks.map((candidate) => (
                <option key={candidate.framework} value={candidate.framework}>
                  {candidate.framework} ({candidate.spec_schema})
                </option>
              ))}
            </select>
          )}
        </section>
        {framework && <MissionStatusCard mission={framework} />}
        <section className="mission-builder-section">
          <span className="eyebrow">Mission spec (JSON)</span>
          <textarea
            aria-label="Mission spec"
            className="mission-spec"
            rows={8}
            spellCheck={false}
            placeholder={`{"schema": "${framework?.spec_schema ?? "ergodic/1"}", ...}`}
            value={specText}
            onChange={(event) => setSpecText(event.target.value)}
          />
          <label className="mission-spec-file">
            <Upload size={14} />
            Load file
            <input type="file" accept="application/json,.json" hidden onChange={readFile} />
          </label>
        </section>
        <button
          className="action-button control-action"
          disabled={!framework || !specText.trim() || busy}
          onClick={() => void deploy()}
          title="Validates the spec on the drone and runs its preflight; Start mission flies it once READY"
          type="button"
        >
          <Rocket size={17} />
          Deploy
        </button>
        {result && (
          <p className={`mission-result ${result.ok ? "ok" : "fail"}`} role="status">
            {result.message}
          </p>
        )}
      </aside>
    </main>
  );
}

function MissionStatusCard({ mission }: { mission: MissionFramework }) {
  return (
    <section className="mission-builder-section" aria-label="Mission status">
      <span className="eyebrow">Status</span>
      <strong className="mission-state">{mission.state}</strong>
      {mission.mission_id && (
        <span className="mission-detail">
          {mission.mission_id} · {Math.round(mission.progress * 100)}%
        </span>
      )}
      {mission.detail && <span className="mission-detail">{mission.detail}</span>}
      {mission.device && (
        <span className="mission-detail">
          {mission.device.toUpperCase()} · p99 {mission.step_ms_p99.toFixed(1)} ms
        </span>
      )}
      <ul className="mission-preflight">
        {mission.preflight.map((check) => {
          const ok = !check.includes(": FAIL");
          return (
            <li key={check} className={ok ? "ok" : "fail"}>
              {ok ? <CircleCheck size={14} /> : <CircleX size={14} />}
              {check}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
