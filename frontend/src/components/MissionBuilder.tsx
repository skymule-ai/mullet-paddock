import { ArrowLeft, Rocket, Route } from "lucide-react";

import { DroneMap } from "./DroneMap";

// Shell for building missions on top of the live fleet map. Each mission framework deployed on
// the drones (e.g. ergodic control) will contribute its own editor to this panel; until one
// exists, the framework list is empty and Deploy does nothing.
export function MissionBuilder() {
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
          <span className="eyebrow">Mission frameworks</span>
          <div className="empty-panel">No mission frameworks discovered</div>
        </section>
        <button className="action-button control-action" title="Deploys the built mission to the drones; not wired yet" type="button">
          <Rocket size={17} />
          Deploy
        </button>
      </aside>
    </main>
  );
}
