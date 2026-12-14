export type Cell = string | number | null;
export type Row = Record<string, Cell>;

export interface Dataset {
  savedCalculation?: import("./lib/kmzRestore").SavedCalculation;
  fileName: string;
  columns: string[];
  rows: Row[];
  /** Excel only — the worksheet this data came from. */
  sheetName?: string;
  /** Excel only — every worksheet available in the workbook. */
  sheetNames?: string[];
  /** Imported GIS (KML/KMZ/SHP/TAB) original geometries & styles for faithful map preview. */
  gisFeatures?: GeoJSON.FeatureCollection;
}

export interface ColumnMapping {
  id: string;
  lat: string;
  lng: string;
  /** Optional sector beam direction (degrees 0-360) for sector calculation. */
  azimuth: string;
  /** Optional sector beam radius (in the chosen distance unit) per site. */
  radius: string;
  /** Optional sector horizontal beamwidth (degrees) per site. */
  beamwidth: string;
}

export type CalcMode = "all" | "pairwise";
export type CalcMethod = "brute" | "voronoi" | "sector";
export type BeamRadiusMode = "auto" | "value" | "column";
export type DistanceUnit = "km" | "m" | "mi" | "ft";
export type DistanceOperator = "<" | "<=" | "=" | ">" | ">=";
export type MatchFilter = "All" | "Match" | "Not Match";
export type SiteTypeFilter = "All" | "Source" | "Neighbor";

export interface IconConfig {
  url: string;
  color: string;
  scale: number;
  opacity: number;
}

export interface Site {
  id: string;
  /** Unique key per source row/sector so multi-sector sites with shared SiteName stay distinct. */
  sectorKey?: string;
  lat: number;
  lng: number;
  originalData?: Row;
  /** Sector beam direction in degrees (0-360), when the source mapped one. */
  azimuth?: number;
  /** Sector beam radius in the chosen distance unit, when the source mapped one. */
  radius?: number;
  /** Sector horizontal beamwidth in degrees, when the source mapped one. */
  beamwidth?: number;
  isSource?: boolean;
  isTarget?: boolean;
  isNeighbor?: boolean;
}

export interface NeighborResult {
  to: string;
  dist: number;
  layer?: number;
}

export interface SiteWithNeighbors extends Site {
  neighbors: NeighborResult[];
}

export interface Connection {
  from: string;
  /** Unique key of the source sector that produced this connection. */
  fromKey?: string;
  to: string;
  distance: number;
}

export interface VoronoiEdge {
  lat1: number;
  lng1: number;
  lat2: number;
  lng2: number;
  siteA: string | null;
  siteB: string | null;
}

export interface CalculatedData {
  sitesWithNeighbors: SiteWithNeighbors[];
  allSites: Site[];
  connections: Connection[];
}

export type MapLayer = "light" | "dark" | "satellite" | "osm" | "terrain";

export const DEFAULT_MAP_LAYER: MapLayer = "satellite";

/**
 * Basemap definitions for MapLibre GL JS raster sources.
 */
export const BASEMAPS = [
  {
    id: "satellite",
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    thumb: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/12/1852/3143",
    tileSize: 256,
    maxZoom: 19,
    bg: "#1a3a2a",
    accent: "#468058",
  },
  {
    id: "light",
    label: "Light",
    url: "https://{a-d}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
    attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
    thumb: "https://a.basemaps.cartocdn.com/light_all/12/3143/1852.png",
    tileSize: 256,
    maxZoom: 20,
    bg: "#f8fafc",
    accent: "#cbd5e1",
  },
  {
    id: "dark",
    label: "Dark",
    url: "https://{a-d}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: "&copy; OpenStreetMap contributors &copy; CARTO",
    thumb: "https://a.basemaps.cartocdn.com/dark_all/12/3143/1852.png",
    tileSize: 256,
    maxZoom: 20,
    bg: "#0f172a",
    accent: "#334155",
  },
  {
    id: "osm",
    label: "OSM",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
    thumb: "https://tile.openstreetmap.org/12/3143/1852.png",
    tileSize: 256,
    maxZoom: 19,
    bg: "#f0eadb",
    accent: "#fff",
  },
  {
    id: "terrain",
    label: "Terrain",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
    thumb: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/12/1852/3143",
    tileSize: 256,
    maxZoom: 19,
    bg: "#e6ebe0",
    accent: "#6b8e6b",
  },
] as const;

export const PALETTE = [
  "#2563eb",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#14b8a6",
  "#84cc16",
  "#a855f7",
  "#f43f5e",
  "#6366f1",
];

export const STYLE_COLORS = [
  "#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#8b5cf6",
  "#ef4444", "#0ea5e9", "#22c55e", "#f43f5e", "#a855f7",
];

export const LAYER_COLORS = [
  "#3b82f6",
  "#eab308",
  "#ef4444",
  "#06b6d4",
  "#a855f7",
  "#ec4899",
  "#f97316",
  "#14b8a6",
  "#6366f1",
  "#a855f7",
];

export const SOURCE_COLOR = "#22c55e";
export const NEIGHBOUR_COLOR = "#ef4444";
