import JSZip from "jszip";
import type { Dataset, Row, Cell } from "@/types";

const GDAL_PATH = "https://cdn.jsdelivr.net/npm/gdal3.js@2.8.1/dist/package";
interface GdalDataset { info?: { isRaster?: boolean } }
interface Gdal {
  open(files: File[]): Promise<{ datasets?: GdalDataset[]; errors?: string[] }>;
  ogr2ogr(dataset: GdalDataset, options: string[], name: string): Promise<unknown>;
  getFileBytes(output: unknown): Promise<Uint8Array>;
  close(dataset: GdalDataset): void | Promise<void>;
}
type GdalWindow = Window & { initGdalJs?: (options: { path: string; useWorker: boolean }) => Promise<Gdal> };
let gdalPromise: Promise<Gdal> | undefined;

// Load the conversion engine on demand. User files remain in browser memory.
function loadGdal(): Promise<Gdal> {
  if (!gdalPromise) {
    gdalPromise = new Promise<Gdal>((resolve, reject) => {
      const initialize = () => {
        const init = (window as GdalWindow).initGdalJs;
        if (!init) return reject(new Error("The GIS engine could not start."));
        init({ path: GDAL_PATH, useWorker: false }).then(resolve, reject);
      };
      if ((window as GdalWindow).initGdalJs) return initialize();
      const script = document.createElement("script");
      script.src = `${GDAL_PATH}/gdal3.js`;
      script.integrity = "sha384-yW4c2Jx7lsREjJg58+ZI5U6gAso2bRAPw3LdzPWm7z8+rMJ24R7AS+EFyXDPxgYM";
      script.crossOrigin = "anonymous";
      script.onload = initialize;
      script.onerror = () => {
        script.remove();
        reject(new Error("Could not load the GIS engine. Check your internet connection and try again."));
      };
      document.head.appendChild(script);
    }).catch((error: unknown) => { gdalPromise = undefined; throw error; });
  }
  return gdalPromise;
}

const extension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const stem = (name: string) => name.replace(/\.[^.]+$/, "").toLowerCase();
const companions = new Set(["shp", "shx", "dbf", "prj", "cpg", "tab", "map", "dat", "id", "ind", "txt", "csv"]);
interface Entry { name: string; bytes: Uint8Array }

export async function collectVectorDatasets(files: File[]): Promise<{ kind: "shp" | "tab"; files: File[] }[]> {
  const entries: Entry[] = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      for (const entry of Object.values(zip.files)) {
        if (!entry.dir && !entry.name.startsWith("__MACOSX/") && companions.has(extension(entry.name))) {
          entries.push({ name: entry.name, bytes: await entry.async("uint8array") });
        }
      }
    } else if (companions.has(extension(file.name))) {
      entries.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    } else {
      throw new Error("Select only the GIS dataset and its companion files together.");
    }
  }
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = stem(entry.name);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const datasets: { kind: "shp" | "tab"; files: File[] }[] = [];
  for (const [name, group] of groups) {
    const primary = group.find((entry) => /\.(shp|tab)$/i.test(entry.name));
    if (!primary) continue;
    const kind = extension(primary.name) as "shp" | "tab";
    const required = kind === "shp" ? ["shp", "shx", "dbf"] : ["tab"];
    if (kind === "tab") {
      const text = new TextDecoder().decode(primary.bytes);
      if (/Type\s+NATIVE\b/i.test(text)) required.push("dat", "map");
      const referenced = text.match(/\bFile\s+"([^"]+)"/i)?.[1];
      if (referenced) {
        const folder = primary.name.slice(0, primary.name.lastIndexOf("/") + 1);
        const entry = entries.find((item) => item.name.toLowerCase() === `${folder}${referenced}`.toLowerCase());
        if (!entry) throw new Error(`${primary.name}: missing ${referenced}. Select all companion files together or upload a ZIP.`);
        if (!group.includes(entry)) group.push(entry);
      }
    }
    const missing = required.filter((ext) => !group.some((entry) => extension(entry.name) === ext));
    if (missing.length) throw new Error(`${name}: missing ${missing.map((ext) => `.${ext}`).join(", ")}. Select all companion files together or upload a ZIP.`);
    // Primary file first; GDAL resolves its companion files in the same virtual directory.
    const ordered = [primary, ...group.filter((entry) => entry !== primary)];
    datasets.push({ kind, files: ordered.map((entry) => new File([entry.bytes as BlobPart], entry.name.split("/").pop()!)) });
  }
  if (!datasets.length) throw new Error("No Shapefile (.shp) or MapInfo (.tab) dataset found.");
  return datasets;
}

function firstCoordinate(geometry: GeoJSON.Geometry | null | undefined): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === "GeometryCollection") {
    for (const g of geometry.geometries ?? []) {
      const pt = firstCoordinate(g);
      if (pt) return pt;
    }
    return null;
  }
  let coords: unknown = geometry.coordinates;
  while (Array.isArray(coords) && Array.isArray(coords[0])) coords = coords[0];
  if (Array.isArray(coords) && coords.length >= 2) {
    const lon = Number(coords[0]);
    const lat = Number(coords[1]);
    if (Number.isFinite(lon) && Number.isFinite(lat)) return [lon, lat];
  }
  return null;
}

const validCoordinates = (lon: number, lat: number) =>
  Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
const normKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, "");

export function vectorRows(geojson: GeoJSON.FeatureCollection, prefix = "GIS"): Row[] {
  const rows: Row[] = [];
  for (let index = 0; index < (geojson.features?.length ?? 0); index++) {
    const feature = geojson.features[index];
    const props: Record<string, Cell> = {};
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (["__proto__", "constructor", "prototype"].includes(key)) continue;
      props[key] = value == null ? "" : typeof value === "object" ? JSON.stringify(value) : (value as Cell);
    }
    const get = (...names: string[]) =>
      Object.entries(props).find(
        ([k, v]) => names.includes(normKey(k)) && v !== null && v !== undefined && String(v).trim() !== "",
      )?.[1];

    const coord = firstCoordinate(feature.geometry);
    const attrLat = get("latitude", "lat");
    const attrLon = get("longitude", "long", "lon", "lng");
    const hasAttrCoords =
      attrLat !== undefined &&
      attrLon !== undefined &&
      validCoordinates(Number(attrLon), Number(attrLat));
    const [lon, lat] = hasAttrCoords
      ? [Number(attrLon), Number(attrLat)]
      : coord ?? [NaN, NaN];
    if (!validCoordinates(lon, lat)) continue;

    const site = get("sitename", "siteid", "site", "enodeb", "bts", "name") ?? `${prefix}-${index + 1}`;
    const cell = get("cellname", "cellid", "sectorname", "sectorid", "cell", "sector") ?? site;
    const { SiteName: _s, CellName: _c, Latitude: rawLat, Longitude: rawLon, ...other } = props;

    const row: Row = {
      SiteName: String(site),
      CellName: String(cell),
      Latitude: lat,
      Longitude: lon,
      ...other,
    };
    if (rawLat !== undefined && !hasAttrCoords) row["Source Latitude"] = rawLat;
    if (rawLon !== undefined && !hasAttrCoords) row["Source Longitude"] = rawLon;
    rows.push(row);
  }
  return rows;
}

// GDAL shares a virtual filesystem; serialize conversions to avoid import collisions.
let importQueue: Promise<unknown> = Promise.resolve();
export function parseVectorFiles(files: File[]): Promise<Dataset> {
  const run = async () => {
    const groups = await collectVectorDatasets(files);
    const gdal = await loadGdal();
    const rows: Row[] = [];
    const gisFeatures: GeoJSON.Feature[] = [];
    for (const [index, group] of groups.entries()) {
      const basename = group.files[0].name.replace(/\.[^.]+$/, "");
      const opened = await gdal.open(group.files);
      const dataset = opened.datasets?.find((item) => item.info?.isRaster !== true);
      if (!dataset) throw new Error(`Could not read ${group.files[0].name}: ${opened.errors?.join("; ") || "invalid GIS dataset"}`);
      try {
        const options = ["-f", "GeoJSON", "-t_srs", "EPSG:4326"];
        if (group.kind === "shp" && !group.files.some((file) => /\.prj$/i.test(file.name))) options.push("-s_srs", "EPSG:4326");
        const output = await gdal.ogr2ogr(dataset, options, `sites-${Date.now()}-${index}`);
        const json = JSON.parse(new TextDecoder().decode(await gdal.getFileBytes(output))) as GeoJSON.FeatureCollection;
        const parsedRows = vectorRows(json, basename);
        const startIdx = rows.length;
        rows.push(...parsedRows);

        for (let fi = 0; fi < (json.features?.length ?? 0); fi++) {
          const f = json.features[fi];
          if (!f.geometry) continue;
          const isPoint = f.geometry.type === "Point" || f.geometry.type === "MultiPoint";
          const isPoly = f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon";
          const name = String(parsedRows[fi]?.CellName ?? parsedRows[fi]?.SiteName ?? `${basename}-${fi + 1}`);
          gisFeatures.push({
            type: "Feature",
            geometry: f.geometry,
            properties: {
              fillColor: "#0ea5e9",
              fillOpacity: 0.5,
              lineColor: "#ffffff",
              lineOpacity: 1,
              lineWidth: 1.2,
              outline: true,
              markerColor: "#6366f1",
              markerOpacity: 1,
              markerScale: 1,
              labelColor: "#ffffff",
              labelOpacity: 1,
              labelScale: 1,
              name,
              siteName: String(parsedRows[fi]?.SiteName ?? name),
              rowIndex: startIdx + fi,
              kind: isPoint ? "Site" : isPoly ? "Sector" : "Feature",
              label: isPoint ? name : "",
            },
          });
        }
      } finally {
        for (const item of opened.datasets ?? []) await gdal.close(item);
      }
    }
    if (!rows.length) throw new Error("No valid coordinates found. Include a .prj file if coordinates are projected.");
    return {
      fileName: files.length === 1 ? files[0].name : groups.map((group) => group.files[0].name).join(", "),
      columns: [...new Set(rows.flatMap(Object.keys))],
      rows,
      gisFeatures: {
        type: "FeatureCollection" as const,
        features: gisFeatures,
      },
    };
  };
  const next = importQueue.then(run, run);
  importQueue = next.then(() => {}, () => {});
  return next;
}
