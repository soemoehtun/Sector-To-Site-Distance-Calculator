import JSZip from "jszip";
import { saveAs } from "file-saver";
import * as XLSX from "xlsx";
import type {
  CalcMethod,
  Connection,
  DistanceUnit,
  IconConfig,
  Site,
  SiteWithNeighbors,
} from "@/types";

import { LAYER_COLORS } from "@/types";
import { VECTOR_CIRCLE } from "./kmlIcons";
import { computeAllVoronoiPolygons, type VoronoiCellPolygonFeature } from "./voronoi";

import type { BeamFeature } from "./beam";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** #rrggbb + alpha (0..1) → KML aabbggrr */
export function hexToKmlColor(hex: string, opacity = 1): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const rgb = m ? m[1] : "ff0000";
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${a}${rgb.slice(4, 6)}${rgb.slice(2, 4)}${rgb.slice(0, 2)}`.toLowerCase();
}

/** Flat circle PNG generated locally so a vector-circle export needs no network. */
function circlePng(color = "#ffffff", ringColor?: string): string {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 30, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
  if (ringColor) {
    g.strokeStyle = ringColor;
    g.lineWidth = 6;
    g.stroke();
    g.beginPath();
    g.arc(32, 32, 23, 0, Math.PI * 2);
    g.strokeStyle = "#ffffff";
    g.lineWidth = 4;
    g.stroke();
  }
  return c.toDataURL("image/png").split(",")[1];
}

/* ---------------------------------------------------------------- GeoJSON Export */

export function buildGeoJSON(
  allSites: Site[],
  connections: Connection[],
): GeoJSON.FeatureCollection {
  const pointFeatures: GeoJSON.Feature[] = allSites.map((s) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [s.lng, s.lat] },
    properties: { id: s.id, ...(s.originalData || {}) },
  }));

  const lineFeatures: GeoJSON.Feature[] = connections
    .map((c) => {
      const p1 = allSites.find((s) => s.id === c.from);
      const p2 = allSites.find((s) => s.id === c.to);
      if (!p1 || !p2) return null;
      return {
        type: "Feature",
        geometry: {
          type: "LineString",
          coordinates: [
            [p1.lng, p1.lat],
            [p2.lng, p2.lat],
          ],
        },
        properties: { from: c.from, to: c.to, distance: c.distance },
      } as GeoJSON.Feature;
    })
    .filter(Boolean) as GeoJSON.Feature[];

  return {
    type: "FeatureCollection",
    features: [...pointFeatures, ...lineFeatures],
  };
}

export function exportGeoJSONFile(
  allSites: Site[],
  connections: Connection[],
  filename = "distances.geojson",
): void {
  const geojson = buildGeoJSON(allSites, connections);
  const jsonStr = JSON.stringify(geojson, null, 2);
  const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
  saveAs(blob, filename);
}

/* ---------------------------------------------------------------- Excel Export */

export async function exportExcelFile(
  sitesWithNeighbors: SiteWithNeighbors[],
  distanceUnit: DistanceUnit,
  calcMethod: CalcMethod,
  filename = "distances.xlsx",
): Promise<void> {
  const wb = XLSX.utils.book_new();

  // Sector Beam, Nearest Neighbors, or Voronoi modes
  const detailedRows: Record<string, unknown>[] = [];

  sitesWithNeighbors.forEach((s) => {
    let currentLayer = -1;
    let layerRank = 0;
    const neighborsForExcel = s.neighbors ? [...s.neighbors] : [];

    if (calcMethod === "voronoi") {
      neighborsForExcel.sort((a, b) => {
        const layerDiff = (a.layer || 1) - (b.layer || 1);
        if (layerDiff !== 0) return layerDiff;
        return a.dist - b.dist;
      });
    }

    if (neighborsForExcel.length > 0) {
      neighborsForExcel.forEach((n, idx) => {
        let rank = idx + 1;
        if (calcMethod === "voronoi") {
          const l = n.layer || 1;
          if (l !== currentLayer) {
            currentLayer = l;
            layerRank = 1;
          } else {
            layerRank++;
          }
          rank = layerRank;
        }

        const row: Record<string, unknown> = {
          "Source Site": s.id,
          "Source Azimuth (°)": s.azimuth !== undefined && isFinite(s.azimuth) ? s.azimuth : "",
          "Neighbor Site": n.to,
          [`Distance (${distanceUnit})`]: Number(n.dist.toFixed(3)),
          Rank: rank,
          "Criteria Met": "YES",
          "Status / Reason":
            calcMethod === "sector" ? "Matched in-beam neighbor" : "Neighbor within criteria",
        };

        if (calcMethod === "voronoi") {
          row["Voronoi Layer"] = n.layer || 1;
        }

        detailedRows.push(row);
      });
    } else {
      // Sector / Site that did NOT meet criteria (e.g. no in-beam neighbor found)
      const row: Record<string, unknown> = {
        "Source Site": s.id,
        "Source Azimuth (°)": s.azimuth !== undefined && isFinite(s.azimuth) ? s.azimuth : "",
        "Neighbor Site": "(None)",
        [`Distance (${distanceUnit})`]: "",
        Rank: "-",
        "Criteria Met": "NO",
        "Status / Reason":
          calcMethod === "sector"
            ? s.azimuth === undefined || isNaN(s.azimuth)
              ? "No azimuth mapped / treated as omni with no candidates in range"
              : "No candidate site located inside sector beamwidth or within distance limit"
            : "No candidate site located within distance limit",
      };

      if (calcMethod === "voronoi") {
        row["Voronoi Layer"] = "-";
      }

      detailedRows.push(row);
    }
  });

  const wsDetailed = XLSX.utils.json_to_sheet(detailedRows);
  XLSX.utils.book_append_sheet(wb, wsDetailed, "Detailed_Distances");

  const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([wbout], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  saveAs(blob, filename);
}

/* ---------------------------------------------------------------- KMZ Export */

export interface KmzExportOptions {
  filename?: string;
  sourceIcon: IconConfig;
  neighborIcon: IconConfig;
  allSites: Site[];
  sitesWithNeighbors: SiteWithNeighbors[];
  connections: Connection[];
  lineColor: string;
  lineThickness: number;
  lineOpacity: number;
  showVoronoi: boolean;
  distanceUnit: DistanceUnit;
  calcMethod: CalcMethod;
  voronoiLayers: number;
  nNeighbors: number;
  popupColumns: Set<string>;
  popupColumnsTarget: Set<string>;
  hasTarget: boolean;
  /** Sector beam fan polygons to include in the KMZ */
  beams?: BeamFeature[];
  /** Voronoi cell polygons to include in the KMZ (voronoi method only). */
  voronoiPolygons?: VoronoiCellPolygonFeature[];
}


function kmlSectorDisplayName(sector: SiteWithNeighbors, fallback: string): string {
  const data = sector.originalData;
  if (data) {
    for (const [k, v] of Object.entries(data)) {
      if (/^(cell|sector)(\s*|_)?(name|id|code)?$/i.test(k.trim()) && v !== null && v !== undefined) {
        const str = String(v).trim();
        if (str) return str;
      }
    }
  }
  return fallback;
}

const EARTH_BALLOON_STYLE =
  "<BalloonStyle><bgColor>ffffffff</bgColor><textColor>ff000000</textColor><text><![CDATA[$[description]]]></text></BalloonStyle>";
const EARTH_EMPTY_SNIPPET = '<Snippet maxLines="0"></Snippet>';

function buildKmlAttrTable(originalData: Record<string, unknown> | undefined, cols: Set<string>): string {
  if (!originalData || cols.size === 0) return "";
  let rows = "";
  cols.forEach((col) => {
    const val = originalData[col];
    if (val !== undefined && val !== null && val !== "") {
      const label = col === "SiteName" ? "Site Name" : col === "CellName" ? "Cell Name" : col;
      rows += `<tr data-kmz-field="${escapeXml(col)}"><td>${escapeXml(label)} = <span data-kmz-value="true">${escapeXml(String(val))}</span></td></tr>`;
    }
  });
  if (!rows) return "";
  return `<table class="kmz-attributes" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;color:#000000;background-color:#ffffff;font-size:12px;line-height:1.35;">${rows}</table>`;
}

function buildKmlNeighborTable(
  neighbors: { to: string; dist: number }[],
  distanceUnit: DistanceUnit,
): string {
  if (!neighbors.length) {
    return `<div style="font-size:12px;color:#555555;">No sites in beam.</div>`;
  }
  const rows = neighbors
    .map(
      (n, idx) => `<tr><td>${idx + 1}. ${escapeXml(n.to)} = ${(n.dist || 0).toFixed(3)} ${distanceUnit}</td></tr>`,
    )
    .join("");
  return `<table class="kmz-attributes" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;color:#000000;background-color:#ffffff;font-size:12px;line-height:1.35;">${rows}</table>`;
}

function wrapEarthBalloon(title: string, bodyHtml: string): string {
  return `<style>.kmz-attributes td{padding:0;text-align:left;vertical-align:top;overflow-wrap:break-word;word-wrap:break-word}</style><div style="width:560px;max-width:100%;margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.35;color:#000000;background-color:#ffffff;"><div style="margin:0 0 14px;font-size:14px;font-weight:bold;word-wrap:break-word;">${escapeXml(title)}</div>${bodyHtml || "<div>No additional information.</div>"}</div>`;
}

export async function exportKmzFile(opts: KmzExportOptions): Promise<void> {
  const {
    filename = "distances.kmz",
    sourceIcon,
    neighborIcon,
    allSites,
    sitesWithNeighbors,
    lineColor,
    lineThickness,
    lineOpacity,
    distanceUnit,
    calcMethod,
    popupColumns,
    popupColumnsTarget,
    hasTarget,
    beams,
    voronoiPolygons,
  } = opts;

  const zip = new JSZip();

  const getKmlIconHref = (iconUrl: string) => {
    if (!iconUrl || iconUrl === VECTOR_CIRCLE) {
      return "files/circle.png";
    }
    if (iconUrl.startsWith("http")) return iconUrl;
    return "http://maps.google.com/mapfiles/kml/" + iconUrl;
  };

  const sourceVector = !sourceIcon.url || sourceIcon.url === VECTOR_CIRCLE;
  const neighborVector = !neighborIcon.url || neighborIcon.url === VECTOR_CIRCLE;
  const sourceAsset = `files/source-${sourceIcon.color.replace(/[^a-f0-9]/gi, "").toLowerCase()}.png`;
  const neighborAsset = `files/neighbour-${neighborIcon.color.replace(/[^a-f0-9]/gi, "").toLowerCase()}.png`;
  const srcIconHref = sourceVector ? sourceAsset : getKmlIconHref(sourceIcon.url);
  const nbrIconHref = neighborVector ? neighborAsset : getKmlIconHref(neighborIcon.url);
  const srcIconColor = hexToKmlColor(sourceVector ? "#ffffff" : sourceIcon.color, sourceIcon.opacity);
  const nbrIconColor = hexToKmlColor(neighborVector ? "#ffffff" : neighborIcon.color, neighborIcon.opacity);
  const srcIconScale = Math.max(0.25, Math.min((sourceIcon.scale || 0.4) * 0.65, 2.5));
  const nbrIconScale = Math.max(0.25, Math.min((neighborIcon.scale || 0.4) * 0.65, 2.5));
  const kmlLineColor = hexToKmlColor(lineColor, lineOpacity / 100);

  // Collect unique beam colors so Google Earth matches the exact colors configured in the tool.
  const beamStyleIdByHex = new Map<string, string>();
  let beamStylesXml = "";
  if (beams && beams.length > 0) {
    for (let i = 0; i < beams.length; i++) {
      const hex = (beams[i].properties.color || sourceIcon.color || "#6366f1").trim().toLowerCase();
      if (beamStyleIdByHex.has(hex)) continue;
      const styleId = `beamStyle_${hex.replace(/[^a-f0-9]/g, "") || i}`;
      beamStyleIdByHex.set(hex, styleId);
      beamStylesXml += `  <Style id="${styleId}">
    <LineStyle>
      <color>${hexToKmlColor(hex, 1.0)}</color>
      <width>1.5</width>
    </LineStyle>
    <PolyStyle>
      <color>${hexToKmlColor(hex, 0.92)}</color>
      <fill>1</fill>
      <outline>1</outline>
    </PolyStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
`;
    }
  }

  let kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>Sector To Site Distance Export</name>
  <open>1</open>
  <Style id="sourceStyle">
    <IconStyle>
      <color>${srcIconColor}</color>
      <scale>${srcIconScale}</scale>
      <Icon>
        <href>${srcIconHref}</href>
      </Icon>
      <hotSpot x="0.5" y="0.5" xunits="fraction" yunits="fraction"/>
    </IconStyle>
    <LabelStyle>
      <color>ffffffff</color>
      <scale>0.75</scale>
    </LabelStyle>
    <LineStyle><color>${hexToKmlColor(sourceIcon.color)}</color><width>2</width></LineStyle><PolyStyle><color>${hexToKmlColor(sourceIcon.color, 0.15)}</color></PolyStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
  <Style id="neighborStyle">
    <IconStyle>
      <color>${nbrIconColor}</color>
      <scale>${nbrIconScale}</scale>
      <Icon>
        <href>${nbrIconHref}</href>
      </Icon>
      <hotSpot x="0.5" y="0.5" xunits="fraction" yunits="fraction"/>
    </IconStyle>
    <LabelStyle>
      <color>ffffffff</color>
      <scale>0.75</scale>
    </LabelStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
  <Style id="neighborBeamStyle">
    <LineStyle><color>${hexToKmlColor(neighborIcon.color)}</color><width>1.5</width></LineStyle>
    <PolyStyle><color>${hexToKmlColor(neighborIcon.color, 0.92)}</color><fill>1</fill><outline>1</outline></PolyStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
  <Style id="lineStyle">
    <LineStyle>
      <color>${kmlLineColor}</color>
      <width>${lineThickness}</width>
    </LineStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
${beamStylesXml}  <Style id="voronoiPolyStyle">
    <LineStyle>
      <color>${hexToKmlColor("#8b5cf6", 0.9)}</color>
      <width>1.5</width>
    </LineStyle>
    <PolyStyle>
      <color>${hexToKmlColor("#8b5cf6", 0.15)}</color>
      <fill>1</fill>
      <outline>1</outline>
    </PolyStyle>
    ${EARTH_BALLOON_STYLE}
  </Style>
`;

  // Shared styles and indexed geometry keep each source network independent.
  const layerColors = LAYER_COLORS;
  const layers = [...new Set(sitesWithNeighbors.flatMap(s => s.neighbors.map(n => n.layer || 1)))].sort((a, b) => a - b);
  for (const layer of layers) {
    const color = layerColors[(layer - 1) % layerColors.length];
    if (neighborVector) zip.file(`files/layer-${layer}.png`, circlePng(color, "#f59e0b"), { base64: true });
    kml += `<Style id="layer${layer}"><IconStyle><color>${hexToKmlColor(neighborVector ? "#ffffff" : color)}</color><scale>${nbrIconScale}</scale><Icon><href>${neighborVector ? `files/layer-${layer}.png` : nbrIconHref}</href></Icon><hotSpot x="0.5" y="0.5" xunits="fraction" yunits="fraction"/></IconStyle><LabelStyle><scale>0.75</scale></LabelStyle><LineStyle><color>${hexToKmlColor(color)}</color><width>2</width></LineStyle><PolyStyle><color>${hexToKmlColor(color, 0.15)}</color></PolyStyle>${EARTH_BALLOON_STYLE}</Style>`;
  }
  const sites = new Map(allSites.map(s => [s.id, s]));
  const groups = new Map<string, SiteWithNeighbors[]>();
  for (const sector of sitesWithNeighbors) {
    const group = groups.get(sector.id) ?? [];
    group.push(sector);
    groups.set(sector.id, group);
  }
  const beamsByKey = new Map<string, BeamFeature[]>();
  const beamsBySite = new Map<string, BeamFeature[]>();
  for (const beam of beams ?? []) {
    const key = beam.properties.sectorKey || beam.properties.siteId;
    const group = beamsByKey.get(key) ?? [];
    group.push(beam);
    beamsByKey.set(key, group);
    const siteBeams = beamsBySite.get(beam.properties.siteId) ?? [];
    siteBeams.push(beam);
    beamsBySite.set(beam.properties.siteId, siteBeams);
  }
  const polygons = calcMethod === "voronoi"
    ? voronoiPolygons ?? computeAllVoronoiPolygons(allSites)
    : [];
  const cells = new Map(polygons.map(p => [p.properties.siteId, p]));
  const folder = (name: string, body: string, visible = true) => `<Folder><name>${escapeXml(name)}</name><visibility>${visible ? 1 : 0}</visibility><open>0</open>${body}</Folder>`;
  const placemark = (name: string, geometry: string, style: string, body = "") =>
    `<Placemark><name>${escapeXml(name)}</name>${EARTH_EMPTY_SNIPPET}<description><![CDATA[${wrapEarthBalloon(name, body).replace(/\]\]>/g, "]]]]><![CDATA[>")}]]></description><styleUrl>#${style}</styleUrl>${geometry}</Placemark>`;
  // Source points sit above neighbour and overview points in Google Earth.
  // The same coordinate can appear in all three contexts; an overview marker
  // must never cover the selected source's green icon.
  const point = (site: Site, style: string, body?: string, name = site.id, altitude = style === "sourceStyle" ? 12 : 8) => placemark(name,
    `<Point><altitudeMode>relativeToGround</altitudeMode><coordinates>${site.lng},${site.lat},${altitude}</coordinates></Point>`, style,
    body ?? buildKmlAttrTable(site.originalData, hasTarget && site.isTarget && !site.isSource ? popupColumnsTarget : popupColumns));
  const cell = (id: string, style: string) => {
    const feature = cells.get(id);
    if (!feature) return "";
    return placemark(id, `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${feature.geometry.coordinates[0].map(p => `${p[0]},${p[1]},0`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`, style);
  };
  const neighborList = (sector: SiteWithNeighbors) => {
    if (calcMethod !== "voronoi") return `<div data-kmz-neighbors="true"><h3>Nearest Sites${calcMethod === "sector" ? ` in ${(beamsByKey.get(sector.sectorKey ?? sector.id)?.[0]?.properties.beamWidth ?? sector.beamwidth ?? 65)}° Beam` : ""} (${sector.neighbors.length})</h3>${buildKmlNeighborTable(sector.neighbors, distanceUnit)}</div>`;
    return `<div data-kmz-neighbors="true"><h3>Nearest Sites (${sector.neighbors.length})</h3>${layers.map(layer => {
      const neighbors = sector.neighbors.filter(n => (n.layer || 1) === layer).sort((a, b) => a.dist - b.dist);
      return neighbors.length ? `<h4>Layer ${layer} (${neighbors.length})</h4>${buildKmlNeighborTable(neighbors, distanceUnit)}` : "";
    }).join("")}</div>`;
  };
  // Use sector results as the authority: a connection must never leak into another sector.
  const network = (sector: SiteWithNeighbors, name: string) => {
    const body = buildKmlAttrTable(sector.originalData, popupColumns) + neighborList(sector);
    let xml = folder("Source site", point(sector, "sourceStyle", body, name) + (calcMethod === "voronoi" ? cell(sector.id, "sourceStyle") : ""));
    if (calcMethod === "voronoi") {
      for (const layer of layers) {
        const neighbors = sector.neighbors.filter(n => (n.layer || 1) === layer).sort((a, b) => a.dist - b.dist);
        if (!neighbors.length) continue;
        xml += folder(`Layer ${layer}`, folder("Sites", neighbors.map(n => {
          const site = sites.get(n.to);
          return site ? point(site, `layer${layer}`) : "";
        }).join("")) + folder("Voronoi cells", neighbors.map(n => cell(n.to, `layer${layer}`)).join("")));
      }
      return xml;
    }
    xml += folder("Neighbour sites", sector.neighbors.map(n => {
      const site = sites.get(n.to);
      if (!site) return "";
      const neighborSectors = (beamsBySite.get(site.id) ?? []).map(beam => {
        const sourceSector = groups.get(site.id)?.find(s => (s.sectorKey ?? s.id) === beam.properties.sectorKey);
        const sectorName = sourceSector ? kmlSectorDisplayName(sourceSector, site.id) : `${site.id} · ${beam.properties.azimuth}°`;
        const ring = beam.geometry.coordinates[0];
        if (!ring || ring.length < 3) return "";
        return placemark(sectorName, `<Polygon><tessellate>1</tessellate><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${ring.map(p => `${p[0]},${p[1]},6`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`, "neighborBeamStyle", buildKmlAttrTable(sourceSector?.originalData ?? site.originalData, popupColumns));
      }).join("");
      return folder(site.id, point(site, "neighborStyle") + neighborSectors);
    }).join(""));
    const beamXml = (beamsByKey.get(sector.sectorKey ?? sector.id) ?? []).map(beam => {
      const ring = beam.geometry.coordinates[0];
      if (!ring || ring.length < 3) return "";
      const hex = (beam.properties.color || sourceIcon.color || "#6366f1").trim().toLowerCase();
      return placemark(name, `<Polygon><tessellate>1</tessellate><altitudeMode>relativeToGround</altitudeMode><outerBoundaryIs><LinearRing><coordinates>${ring.map(p => `${p[0]},${p[1]},5`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`, beamStyleIdByHex.get(hex)!, body);
    }).join("");
    if (beamXml) xml += folder("Sector beam", beamXml);
    xml += folder("Connections", sector.neighbors.map(n => {
      const site = sites.get(n.to);
      return site ? placemark(`${name} → ${n.to} | ${n.dist.toFixed(3)} ${distanceUnit}`, `<LineString><tessellate>1</tessellate><coordinates>${sector.lng},${sector.lat},0 ${site.lng},${site.lat},0</coordinates></LineString>`, "lineStyle") : "";
    }).join(""));
    return xml;
  };
  // Optional overview keeps every site's and sector's attributes together without
  // overlaying duplicate markers on the initially visible source network.
  const siteOverview = [...sites.values()].map(site => point(site, "neighborStyle", undefined, site.id, 0)).join("");
  const sectorOverview = sitesWithNeighbors.map((sector, index) => {
    const name = kmlSectorDisplayName(sector, sector.sectorKey ?? `${sector.id} #${index + 1}`);
    const body = buildKmlAttrTable(sector.originalData, popupColumns) + neighborList(sector);
    const beamXml = (beamsByKey.get(sector.sectorKey ?? sector.id) ?? []).map(beam => {
      const ring = beam.geometry.coordinates[0];
      if (!ring || ring.length < 3) return "";
      return placemark(name, `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${ring.map(p => `${p[0]},${p[1]},0`).join(" ")}</coordinates></LinearRing></outerBoundaryIs></Polygon>`, "neighborBeamStyle", body);
    }).join("");
    return folder(`Sector: ${name}`, point(sector, "neighborStyle", body, name, 0) + beamXml);
  }).join("");
  const overviewXml = folder("Site and Sector", folder("Sites", siteOverview) + folder("Sectors", sectorOverview));

  let sourceIndex = 0;
  let networksXml = "";
  for (const [id, sectors] of groups) {
    // Voronoi is site based; sector and brute-force calculations retain every row.
    const body = calcMethod === "voronoi" ? network(sectors[0], id)
      : sectors.map((sector, index) => {
        const name = kmlSectorDisplayName(sector, sector.sectorKey ?? `${id} #${index + 1}`);
        return folder(`Sector: ${name}`, network(sector, name), index === 0);
      }).join("");
    networksXml += folder(`Source: ${id}`, body, sourceIndex++ === 0);
  }
  kml += folder(calcMethod === "voronoi" ? "Voronoi Polygons" : calcMethod === "sector" ? "Sector To Site" : "Brute Force", `<Style><ListStyle><listItemType>radioFolder</listItemType></ListStyle></Style>${networksXml}`);
  kml += overviewXml;

  kml += `</Document>
</kml>`;

  zip.file("doc.kml", kml);
  if (sourceVector) zip.file(sourceAsset, circlePng(sourceIcon.color, "#10b981"), { base64: true });
  if (neighborVector) zip.file(neighborAsset, circlePng(neighborIcon.color, "#f59e0b"), { base64: true });
  zip.folder("files")!.file("circle.png", circlePng(), { base64: true });

  const content = await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.google-earth.kmz",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  saveAs(content, filename);
}

