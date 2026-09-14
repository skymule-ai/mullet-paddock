import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // maplibre's worker is an ES module that imports a shared chunk.
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    globals: true
  }
});
