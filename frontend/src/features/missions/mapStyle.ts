import type { StyleSpecification } from "maplibre-gl";

import { gatewayUrl } from "../../api/client";

// One map style for the dashboard and the mission builder, from free sources:
// - OpenFreeMap vector tiles (OpenMapTiles schema, building heights included) and AWS Terrain
//   Tiles (Terrarium DEM), both through the gateway's disk cache so a downloaded site works
//   offline (gateway routes/tiles.py);
// - Esri World Imagery as an optional satellite layer, online only: its terms forbid caching.
// Place and street names come from those vector tiles. There is no glyphs URL: MapLibre 6
// draws the text with system fonts, so labels still work offline with no extra downloads.

export const TERRAIN_SOURCE = "terrain";
export const SATELLITE_LAYER = "satellite";
export const BUILDINGS_LAYER = "buildings";

/**
 * The basemap style.
 *
 * @returns A MapLibre style with vector basemap, 3D buildings, terrain source and satellite layer.
 */
export function mapStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      vector: {
        type: "vector",
        tiles: [`${gatewayUrl}/api/tiles/vector/{z}/{x}/{y}`],
        maxzoom: 14,
        attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
      },
      [TERRAIN_SOURCE]: {
        type: "raster-dem",
        tiles: [`${gatewayUrl}/api/tiles/terrain/{z}/{x}/{y}`],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 15,
        attribution: "Terrain: Mapzen, AWS Terrain Tiles"
      },
      satellite: {
        type: "raster",
        tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Imagery © Esri, Maxar, Earthstar Geographics"
      }
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#f1f5f0" } },
      { id: "landcover", type: "fill", source: "vector", "source-layer": "landcover", paint: { "fill-color": "#dbe8d2", "fill-opacity": 0.8 } },
      { id: "park", type: "fill", source: "vector", "source-layer": "park", paint: { "fill-color": "#cfe3c4", "fill-opacity": 0.8 } },
      { id: "water", type: "fill", source: "vector", "source-layer": "water", paint: { "fill-color": "#b6d4ea" } },
      { id: "waterway", type: "line", source: "vector", "source-layer": "waterway", paint: { "line-color": "#9ec4e2", "line-width": 1.5 } },
      {
        id: "roads",
        type: "line",
        source: "vector",
        "source-layer": "transportation",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": ["interpolate", ["exponential", 1.6], ["zoom"], 12, 1, 19, 14] }
      },
      { id: SATELLITE_LAYER, type: "raster", source: "satellite", layout: { visibility: "none" } },
      {
        id: BUILDINGS_LAYER,
        type: "fill-extrusion",
        source: "vector",
        "source-layer": "building",
        minzoom: 14,
        paint: {
          "fill-extrusion-color": "#cbd5e1",
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 0],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.75
        }
      },
      {
        id: "places",
        type: "symbol",
        source: "vector",
        "source-layer": "place",
        filter: ["in", ["get", "class"], ["literal", ["country", "city", "town", "village"]]],
        layout: {
          "text-field": ["coalesce", ["get", "name"], ["get", "name:latin"]],
          "text-font": ["sans-serif"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 3, 11, 12, 16]
        },
        paint: { "text-color": "#1e293b", "text-halo-color": "#ffffff", "text-halo-width": 1.4 }
      },
      {
        id: "streets",
        type: "symbol",
        source: "vector",
        "source-layer": "transportation_name",
        minzoom: 13,
        filter: ["!", ["in", ["get", "class"], ["literal", ["path", "track"]]]],
        layout: {
          "symbol-placement": "line",
          "text-field": ["coalesce", ["get", "name"], ["get", "name:latin"]],
          "text-font": ["sans-serif"],
          "text-size": 12
        },
        paint: { "text-color": "#1e293b", "text-halo-color": "#ffffff", "text-halo-width": 1.4 }
      }
    ]
  };
}
