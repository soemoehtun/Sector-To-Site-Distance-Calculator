import JSZip from "jszip";
import { restoreLegacyCalculation, restoredDataset, validateSavedCalculation } from "./kmzRestore";
import type { Cell, Dataset, Row } from "@/types";

export interface GisFeatureStyle {
  fillColor: string;
  fillOpacity: number;
  lineColor: string;
  lineOpacity: number;
  lineWidth: number;
  outline: boolean;
  markerColor: string;
  markerOpacity: number;
  markerScale: number;
  labelColor: string;
  labelOpacity: number;
  labelScale: number;
}

const DEFAULT_STYLE: GisFeatureStyle = {
  fillColor: "#0ea5e9",
  fillOpacity: 0.55,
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
};

const children = (node: Element | null | undefined, name: string): Element[] =>
  Array.from(node?.children || []).filter((c) => c.localName === name);
const child = (node: Element | null | undefined, name: string): Element | undefined =>
  children(node, name)[0];
const childText = (node: Element | null | undefined, name: string): string =>
  child(node, name)?.textContent?.trim() ?? "";
const elements = (node: Document | Element, name: string): Element[] =>
  Array.from(node.getElementsByTagNameNS("*", name));
const firstText = (node: Document | Element, name: string): string =>
  elements(node, name)[0]?.textContent?.trim() ?? "";
const num = (str: string, fallback: number): number =>
  str !== "" && Number.isFinite(Number(str)) ? Number(str) : fallback;
const clamp = (n: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, n));
const validPosition = (lat: number, lon: number): boolean =>
  Number.isFinite(lat) &&
  Number.isFinite(lon) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lon) <= 180;

function kmlColor(
  raw: string,
  fallback = "#0ea5e9",
  opacity = 1,
): { color: string; opacity: number } {
  const hex = String(raw || "").trim();
  if (!/^[0-9a-f]{8}$/i.test(hex)) return { color: fallback, opacity };
  return {
    color: `#${hex.slice(6, 8)}${hex.slice(4, 6)}${hex.slice(2, 4)}`,
    opacity: parseInt(hex.slice(0, 2), 16) / 255,
  };
}

function parseCoordTuples(node: Element | undefined): [number, number][] {
  if (!node) return [];
  const raw = childText(node, "coordinates");
  if (!raw) return [];
  const out: [number, number][] = [];
  for (const tuple of raw.split(/\s+/)) {
    const parts = tuple.split(",");
    if (parts.length < 2 || !parts[0] || !parts[1]) continue;
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (validPosition(lat, lon)) out.push([lon, lat]);
  }
  return out;
}

function parseRing(node: Element | undefined): [number, number][] | null {
  const pts = parseCoordTuples(child(node, "LinearRing"));
  if (pts.length < 3) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) pts.push(first);
  return pts.length >= 4 ? pts : null;
}

function extractGeometries(node: Element | undefined): GeoJSON.Geometry[] {
  if (!node) return [];
  if (node.localName === "Point") {
    const pts = parseCoordTuples(node);
    return pts.length ? [{ type: "Point", coordinates: pts[0] }] : [];
  }
  if (node.localName === "LineString") {
    const pts = parseCoordTuples(node);
    return pts.length >= 2 ? [{ type: "LineString", coordinates: pts }] : [];
  }
  if (node.localName === "Polygon") {
    const outer = parseRing(child(node, "outerBoundaryIs"));
    if (!outer) return [];
    const inners = children(node, "innerBoundaryIs")
      .map(parseRing)
      .filter((r): r is [number, number][] => Boolean(r));
    return [{ type: "Polygon", coordinates: [outer, ...inners] }];
  }
  const out: GeoJSON.Geometry[] = [];
  for (const item of Array.from(node.children || [])) {
    if (["Point", "LineString", "Polygon", "MultiGeometry"].includes(item.localName)) {
      out.push(...extractGeometries(item));
    }
  }
  return out;
}

function decodeStyle(style: Element | undefined): Partial<GisFeatureStyle> {
  if (!style) return {};
  const out: Partial<GisFeatureStyle> = {};
  const line = child(style, "LineStyle");
  const poly = child(style, "PolyStyle");
  const icon = child(style, "IconStyle");
  const label = child(style, "LabelStyle");
  if (line) {
    const c = kmlColor(childText(line, "color"), "#ffffff");
    out.lineColor = c.color;
    out.lineOpacity = c.opacity;
    out.lineWidth = clamp(num(childText(line, "width"), 1.2), 0, 20);
  }
  if (poly) {
    const c = kmlColor(childText(poly, "color"), "#0ea5e9", 0.55);
    out.fillColor = c.color;
    out.fillOpacity = childText(poly, "fill") === "0" ? 0 : c.opacity;
    out.outline = childText(poly, "outline") !== "0";
  }
  if (icon) {
    const c = kmlColor(childText(icon, "color"), "#6366f1");
    out.markerColor = c.color;
    out.markerOpacity = c.opacity;
    out.markerScale = clamp(num(childText(icon, "scale"), 1), 0, 8);
  }
  if (label) {
    const c = kmlColor(childText(label, "color"), "#ffffff");
    out.labelColor = c.color;
    out.labelOpacity = c.opacity;
    out.labelScale = clamp(num(childText(label, "scale"), 1), 0, 8);
  }
  return out;
}

function buildKmlStyles(doc: Document): Map<string, Partial<GisFeatureStyle>> {
  const styles = new Map<string, Partial<GisFeatureStyle>>();
  for (const style of elements(doc, "Style")) {
    const id = style.getAttribute("id");
    if (id) styles.set(id, decodeStyle(style));
  }
  for (const sm of elements(doc, "StyleMap")) {
    const id = sm.getAttribute("id");
    if (!id) continue;
    const pair =
      children(sm, "Pair").find((p) => childText(p, "key") === "normal") ??
      child(sm, "Pair");
    const ref = childText(pair, "styleUrl");
    const resolved = ref.startsWith("#") ? styles.get(ref.slice(1)) : undefined;
    styles.set(id, { ...resolved, ...decodeStyle(child(pair, "Style")) });
  }
  return styles;
}

const normalizeField = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

function indexFields(fields: Record<string, string>): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [name, value] of Object.entries(fields)) {
    const key = normalizeField(name);
    if (!entries.has(key) && value != null && String(value).trim() !== "") {
      entries.set(key, value);
    }
  }
  return entries;
}

function getField(entries: Map<string, string>, aliases: string[]): string | undefined {
  for (const alias of aliases) {
    if (entries.has(alias)) return entries.get(alias);
  }
  return undefined;
}

function parseDescriptionLines(text: string): [string, string][] {
  const out: [string, string][] = [];
  for (const line of String(text).split(/\r?\n/)) {
    const value = line.trim();
    const match = value.match(/^([^=:]{1,120}?)\s*[=:]\s*(.*)$/);
    if (!match || !/[\p{L}\p{N}]/u.test(match[1]) || /^https?$/i.test(match[1].trim())) continue;
    out.push([match[1].trim(), match[2].trim()]);
  }
  return out;
}

const BLOCK_TAGS = new Set(["BR", "DIV", "P", "LI", "TR", "H1", "H2", "H3", "H4", "PRE", "SECTION"]);
function textWithLineBreaks(node: Node): string {
  if (node.nodeType === 3 || node.nodeType === 4) return node.textContent || "";
  if (node.nodeType !== 1 && node.nodeType !== 11) return "";
  if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(node.nodeName)) return "";
  const text = Array.from(node.childNodes).map(textWithLineBreaks).join("");
  return BLOCK_TAGS.has(node.nodeName) ? `\n${text}\n` : text;
}

export interface GisSectorGroup {
  title: string;
  neighbors: { rank: string; name: string; dist: string }[];
}

function readDescription(
  pm: Element,
  addField: (key: string, value: string, allowEmpty?: boolean) => void,
  template: HTMLTemplateElement,
  sectorGroups: GisSectorGroup[],
) {
  const desc = elements(pm, "description")[0];
  if (!desc) return;
  const serializer = new XMLSerializer();
  const markup = Array.from(desc.childNodes)
    .map((node) => (node.nodeType === 1 ? serializer.serializeToString(node) : node.textContent || ""))
    .join("");
  if (!markup.trim()) return;
  if (!/[<&]/.test(markup)) {
    const lines = parseDescriptionLines(markup);
    for (const [k, v] of lines) addField(k, v, true);
    if (!lines.length) addField("Description", markup.trim(), true);
    return;
  }
  template.innerHTML = markup;

  // Extract grouped sector neighbor sections (e.g. "TEST_0086_A1/A2/A3 · 101° (3)" + neighbor table)
  for (const table of Array.from(template.content.querySelectorAll("table"))) {
    const trs = Array.from(table.querySelectorAll("tr"));
    if (!trs.length) continue;
    const parsedNeighbors: { rank: string; name: string; dist: string }[] = [];
    for (const tr of trs) {
      const txt = (tr.textContent || "").trim();
      const m = txt.match(/^(\d+)\.\s+(.+?)\s*[=:]\s*(.+)$/);
      if (m) parsedNeighbors.push({ rank: m[1], name: m[2].trim(), dist: m[3].trim() });
    }
    if (parsedNeighbors.length === trs.length && parsedNeighbors.length > 0) {
      const prevEl = table.previousElementSibling;
      const heading = (prevEl?.textContent || "").trim();
      if (heading && !/^nearest sites in\b/i.test(heading)) {
        sectorGroups.push({ title: heading, neighbors: parsedNeighbors });
        prevEl?.remove();
        table.remove();
      }
    }
  }

  let count = 0;
  const add = (k: string, v: string) => {
    addField(k, v, true);
    count++;
  };
  for (const line of template.content.querySelectorAll("[data-kmz-field]")) {
    const valNode = line.querySelector("[data-kmz-value]");
    if (valNode) add(line.getAttribute("data-kmz-field") || "", valNode.textContent?.trim() || "");
    line.remove();
  }
  const tableHeaders = new Map<Element | null, string[]>();
  for (const tr of template.content.querySelectorAll("tr")) {
    const cells = Array.from(tr.children).filter((c) => c.tagName === "TD" || c.tagName === "TH");
    const table = tr.closest("table");
    if (cells.length > 1 && cells.every((c) => c.tagName === "TH")) {
      const names = cells.map((c) => c.textContent?.trim() || "");
      if (names.length > 2 || !/^(field|name|attribute|parameter|property)$/i.test(names[0])) {
        tableHeaders.set(table, names);
      }
      tr.remove();
      continue;
    }
    const hdrs = tableHeaders.get(table);
    if (hdrs && hdrs.length === cells.length) {
      cells.forEach((c, i) => add(hdrs[i], c.textContent?.trim() || ""));
      tr.remove();
      continue;
    }
    if (cells.length >= 2) {
      add(
        (cells[0].textContent?.trim() || "").replace(/\s*[:=]\s*$/, ""),
        cells[cells.length - 1].textContent?.trim() || "",
      );
      tr.remove();
    }
  }
  const plain = textWithLineBreaks(template.content).replace(/\u00a0/g, " ");
  for (const [k, v] of parseDescriptionLines(plain)) add(k, v);
  if (!count && !sectorGroups.length && plain.trim()) addField("Description", plain.trim(), true);
}

interface ParsedRecord {
  name: string;
  siteName?: string;
  cellName?: string;
  latitude?: string;
  longitude?: string;
  point: boolean;
  polygon: boolean;
  fields: Record<string, string>;
  ownEntries: [string, string][];
  sectorGroups: GisSectorGroup[];
  lat: number | "";
  lon: number | "";
  key: string | null;
  geometries: GeoJSON.Geometry[];
  style: GisFeatureStyle;
}

const isDerivedNeighborKey = (key: string) => /^\d+\.\s+/.test(key.trim());

function parseKmlText(text: string): { rows: Row[]; features: GeoJSON.Feature[] } {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (elements(doc, "parsererror").length) {
    throw new Error("Invalid KML document.");
  }
  const styles = buildKmlStyles(doc);
  const template = document.createElement("template");
  const placemarks = elements(doc, "Placemark");
  const records: ParsedRecord[] = [];

  for (let index = 0; index < placemarks.length; index++) {
    const pm = placemarks[index];
    const point = elements(pm, "Point")[0];
    const polygon = elements(pm, "Polygon")[0];
    const geometryEl = polygon || point || pm;
    const coord = firstText(geometryEl, "coordinates").split(/\s+/)[0]?.split(",") ?? [];
    const lon = Number(coord[0]);
    const lat = Number(coord[1]);
    const hasGeometryPosition = Boolean(coord[0] && coord[1] && validPosition(lat, lon));
    const name = firstText(pm, "name") || `KML-${index + 1}`;

    const fields: Record<string, string> = Object.create(null);
    const ownEntries: [string, string][] = [];
    const ownSeen = new Set<string>();
    const addField = (k: string, v: string, allowEmpty = false) => {
      const key = k.trim();
      if (key && !["__proto__", "prototype", "constructor"].includes(key) && (allowEmpty || v !== "")) {
        fields[key] = v;
        const sig = `${key}\0${v}`;
        if (!ownSeen.has(sig)) {
          ownSeen.add(sig);
          ownEntries.push([key, v]);
        }
      }
    };

    const sectorGroups: GisSectorGroup[] = [];
    readDescription(pm, addField, template, sectorGroups);
    for (const data of elements(pm, "Data")) {
      addField(data.getAttribute("name") || "", firstText(data, "value"), true);
    }
    for (const data of elements(pm, "SimpleData")) {
      addField(data.getAttribute("name") || "", data.textContent?.trim() || "", true);
    }
    for (const data of elements(pm, "SimpleArrayData")) {
      addField(
        data.getAttribute("name") || "",
        elements(data, "value")
          .map((v) => v.textContent?.trim() || "")
          .join("; "),
        true,
      );
    }

    const indexed = indexFields(fields);
    const siteName = getField(indexed, [
      "sitename",
      "siteid",
      "site",
      "btsname",
      "enodebname",
      "gnbname",
      "enodeb",
      "bts",
    ]);
    const cellName = getField(indexed, [
      "cellname",
      "sectorname",
      "cellid",
      "sectorid",
      "cell",
      "sector",
    ]);
    const latitude = getField(indexed, ["latitude", "lat"]);
    const longitude = getField(indexed, ["longitude", "long", "lon", "lng"]);

    const ref = childText(pm, "styleUrl");
    const mergedStyle: GisFeatureStyle = {
      ...DEFAULT_STYLE,
      ...(ref.startsWith("#") ? styles.get(ref.slice(1)) : {}),
      ...decodeStyle(child(pm, "Style")),
    };

    records.push({
      name,
      siteName,
      cellName,
      latitude,
      longitude,
      point: Boolean(point) && !polygon,
      polygon: Boolean(polygon),
      fields,
      ownEntries,
      sectorGroups,
      lat: hasGeometryPosition ? lat : "",
      lon: hasGeometryPosition ? lon : "",
      key: hasGeometryPosition ? `${lat.toFixed(6)},${lon.toFixed(6)}` : null,
      geometries: extractGeometries(pm),
      style: mergedStyle,
    });
  }

  const sitesByPosition = new Map<string, ParsedRecord[]>();
  for (const r of records) {
    if (r.point && r.key) {
      const list = sitesByPosition.get(r.key) ?? [];
      list.push(r);
      sitesByPosition.set(r.key, list);
    }
  }
  const matched = new Map<ParsedRecord, ParsedRecord>();
  for (const r of records) {
    if (r.polygon && r.key) {
      const candidates = sitesByPosition.get(r.key) ?? [];
      const site = r.siteName
        ? candidates.find((c) => (c.siteName || c.name) === r.siteName)
        : candidates.length === 1
          ? candidates[0]
          : undefined;
      if (site) matched.set(r, site);
    }
  }

  const rows: Row[] = [];
  const features: GeoJSON.Feature[] = [];

  for (let rowIndex = 0; rowIndex < records.length; rowIndex++) {
    const r = records[rowIndex];
    const site = matched.get(r);
    // Keep only non-derived attributes from the site point when the polygon lacks its own fields.
    const siteAttrs: Record<string, string> = {};
    if (site && Object.keys(r.fields).length === 0) {
      for (const [k, v] of Object.entries(site.fields)) {
        if (!isDerivedNeighborKey(k)) siteAttrs[k] = v;
      }
    }
    const merged = { ...siteAttrs, ...r.fields };
    const {
      SiteName: rawSite,
      CellName: _rawCell,
      Latitude: rawLat,
      Longitude: rawLon,
      ...restFields
    } = merged;
    const fromAttrs =
      r.latitude !== undefined &&
      r.longitude !== undefined &&
      validPosition(Number(r.latitude), Number(r.longitude));
    const lat: Cell = fromAttrs ? Number(r.latitude) : r.lat;
    const lon: Cell = fromAttrs ? Number(r.longitude) : r.lon;
    const finalSiteName = r.siteName || rawSite || site?.siteName || site?.name || r.name;
    const finalCellName = r.cellName || r.name;

    const row: Row = {
      SiteName: finalSiteName,
      CellName: finalCellName,
      Latitude: lat,
      Longitude: lon,
    };
    for (const [k, v] of Object.entries(restFields)) {
      if (
        k !== "SiteName" &&
        k !== "CellName" &&
        k !== "Latitude" &&
        k !== "Longitude" &&
        !isDerivedNeighborKey(k)
      ) {
        row[k] = v;
      }
    }
    if (rawLat !== undefined && !fromAttrs) row["Source Latitude"] = rawLat;
    if (rawLon !== undefined && !fromAttrs) row["Source Longitude"] = rawLon;
    if (r.name !== finalCellName) row.PlacemarkName = r.name;

    rows.push(row);

    const ownEntriesJson = r.ownEntries.length > 0 ? JSON.stringify(r.ownEntries) : "";
    const sectorGroupsJson = r.sectorGroups.length > 0 ? JSON.stringify(r.sectorGroups) : "";

    for (const geom of r.geometries) {
      const isPoint = geom.type === "Point" || geom.type === "MultiPoint";
      const isPoly = geom.type === "Polygon" || geom.type === "MultiPolygon";
      const label = (isPoint || r.style.labelScale > 0) && r.style.labelScale > 0 ? r.name : "";
      features.push({
        type: "Feature",
        geometry: geom,
        properties: {
          ...r.style,
          name: r.name,
          siteName: finalSiteName,
          rowIndex,
          kind: isPoint ? "Site" : isPoly ? "Sector" : "Feature",
          label: isPoint ? label : "",
          lineOpacity: isPoly && !r.style.outline ? 0 : r.style.lineOpacity,
          ownEntriesJson,
          sectorGroupsJson,
        },
      });
    }
  }

  return { rows, features };
}

export async function parseKmlOrKmzFile(file: File): Promise<Dataset> {
  const kmlTexts: string[] = [];
  if (/\.kmz$/i.test(file.name)) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const saved = zip.file("files/calculation.json");
    if (saved) return restoredDataset(validateSavedCalculation(JSON.parse(await saved.async("string"))), file.name);
    const entries = Object.values(zip.files).filter(
      (entry) => !entry.dir && /\.kml$/i.test(entry.name) && !entry.name.startsWith("__MACOSX/"),
    );
    if (!entries.length) throw new Error("KMZ archive contains no KML document.");
    entries.sort((a, b) => Number(/^doc\.kml$/i.test(b.name)) - Number(/^doc\.kml$/i.test(a.name)));
    for (const entry of entries) {
      kmlTexts.push(await entry.async("string"));
    }
  } else {
    kmlTexts.push(await file.text());
  }

  const allRows: Row[] = [];
  const allFeatures: GeoJSON.Feature[] = [];
  for (const text of kmlTexts) {
    const restored = restoreLegacyCalculation(text);
    if (restored) return restoredDataset(restored, file.name);
    const { rows, features } = parseKmlText(text);
    const offset = allRows.length;
    for (const f of features) {
      if (f.properties) f.properties.rowIndex = Number(f.properties.rowIndex ?? 0) + offset;
      allFeatures.push(f);
    }
    allRows.push(...rows);
  }

  if (!allRows.length) {
    throw new Error("No placemarks found in the KML/KMZ file.");
  }

  const colSet = new Set<string>();
  for (const row of allRows) {
    for (const k of Object.keys(row)) colSet.add(k);
  }

  return {
    fileName: file.name,
    columns: Array.from(colSet),
    rows: allRows,
    gisFeatures: {
      type: "FeatureCollection",
      features: allFeatures,
    },
  };
}
