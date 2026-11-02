import React from "react";
import ReactDOM from "react-dom/client";
import { setWorkerUrl } from "maplibre-gl";
import "@fontsource-variable/jetbrains-mono";
// maplibre derives its worker URL from its own bundle location, which Vite's bundling breaks;
// hand it a worker Vite built itself instead.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

import { App } from "./App";
import "./styles/index.css";

setWorkerUrl(maplibreWorkerUrl);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

