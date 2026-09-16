import { describe, expect, it } from "vitest";

import { mapStyle } from "../features/missions/mapStyle";

describe("mapStyle", () => {
  it("labels places and streets from the vector tiles with system fonts", () => {
    const style = mapStyle();
    const places = style.layers.find((layer) => layer.id === "places");
    const streets = style.layers.find((layer) => layer.id === "streets");

    expect(style).not.toHaveProperty("glyphs");
    expect(places).toMatchObject({ type: "symbol", source: "vector", "source-layer": "place" });
    expect(streets).toMatchObject({ type: "symbol", source: "vector", "source-layer": "transportation_name" });
  });
});
