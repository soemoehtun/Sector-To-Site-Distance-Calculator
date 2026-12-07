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

import { VECTOR_CIRCLE } from "./kmlIcons";
import type { VoronoiCellPolygonFeature } from "./voronoi";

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
function circlePng(): string {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  g.beginPath();
  g.arc(32, 32, 30, 0, Math.PI * 2);
  g.fillStyle = "#ffffff";
  g.fill();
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

function kmlFormatGroupTitle(cellNames: string[], azimuth: number | undefined): string {
  let name = cellNames[0] ?? "";
  if (cellNames.length > 1) {
    let prefix = cellNames[0];
    for (let i = 1; i < cellNames.length; i++) {
      const s = cellNames[i];
      let j = 0;
      while (j < prefix.length && j < s.length && prefix[j] === s[j]) j++;
      prefix = prefix.slice(0, j);
    }
    const sepIdx = Math.max(prefix.lastIndexOf("_"), prefix.lastIndexOf("-"), prefix.lastIndexOf(" "));
    if (sepIdx > 0) {
      const base = prefix.slice(0, sepIdx + 1);
      const suffixes = cellNames.map((c) => c.slice(base.length)).filter(Boolean);
      name = suffixes.length === cellNames.length ? `${base}${suffixes.join("/")}` : cellNames.join(" / ");
    } else {
      name = cellNames.join(" / ");
    }
  }
  if (azimuth !== undefined && !name.includes(`${azimuth}°`)) {
    return `${name} · ${azimuth}°`;
  }
  return name;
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
  return `<style>.kmz-attributes td{padding:0;text-align:left;vertical-align:top;overflow-wrap:break-word;word-wrap:break-word}</style><div style="width:360px;max-width:100%;margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.35;color:#000000;background-color:#ffffff;"><div style="margin:0 0 14px;font-size:14px;font-weight:bold;word-wrap:break-word;">${escapeXml(title)}</div>${bodyHtml || "<div>No additional information.</div>"}</div>`;
}

export async function exportKmzFile(opts: KmzExportOptions): Promise<void> {
  const {
    filename = "distances.kmz",
    sourceIcon,
    neighborIcon,
    allSites,
    sitesWithNeighbors,
    connections,
    lineColor,
    lineThickness,
    lineOpacity,
    distanceUnit,
    calcMethod,
    voronoiLayers,
    nNeighbors,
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

  const srcIconHref = getKmlIconHref(sourceIcon.url);
  const nbrIconHref = getKmlIconHref(neighborIcon.url);
  const srcIconColor = hexToKmlColor(sourceIcon.color, sourceIcon.opacity);
  const nbrIconColor = hexToKmlColor(neighborIcon.color, neighborIcon.opacity);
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
  <Folder>
    <name>Sites</name>
    <open>0</open>
`;

  const sectorsByKey = new Map<string, SiteWithNeighbors>();
  const sectorsBySiteId = new Map<string, SiteWithNeighbors[]>();
  sitesWithNeighbors.forEach((s) => {
    sectorsByKey.set(s.sectorKey ?? s.id, s);
    const list = sectorsBySiteId.get(s.id);
    if (list) list.push(s);
    else sectorsBySiteId.set(s.id, [s]);
  });
  const allSitesMap = new Map<string, Site>();
  allSites.forEach((s) => allSitesMap.set(s.id, s));

  allSites.forEach((s) => {
    const isTargetOnly = hasTarget && s.isTarget && !s.isSource;
    const colsToUse = isTargetOnly ? popupColumnsTarget : popupColumns;
    const siteSectors = sectorsBySiteId.get(s.id) ?? [];
    const hideSiteAttrs =
      (s.isSource || !hasTarget) && calcMethod !== "voronoi" && siteSectors.length > 1;
    const attrHtml = hideSiteAttrs ? "" : buildKmlAttrTable(s.originalData, colsToUse);

    let neighborHtml = "";

    if ((s.isSource || !hasTarget) && siteSectors.length > 0) {
      if (calcMethod === "voronoi") {
        const neighbors = siteSectors[0].neighbors || [];
        const layerGroups: Record<number, typeof neighbors> = {};
        neighbors.forEach((n) => {
          const layerNum = n.layer || 1;
          if (!layerGroups[layerNum]) layerGroups[layerNum] = [];
          layerGroups[layerNum].push(n);
        });
        const listHtml = Object.keys(layerGroups)
          .sort((a, b) => Number(a) - Number(b))
          .map((layerNumStr) => {
            const ln = Number(layerNumStr);
            return `<div style="margin-top:8px;">
              <div style="font-weight:bold;margin-bottom:2px;">Layer ${ln}</div>
              ${buildKmlNeighborTable(layerGroups[ln], distanceUnit)}
            </div>`;
          })
          .join("");
        neighborHtml = `<div style="margin-top:12px;">
          <div style="font-weight:bold;margin-bottom:4px;">Voronoi Neighbors (${voronoiLayers}-Layer)</div>
          ${listHtml || `<div>None</div>`}
        </div>`;
      } else if (siteSectors.length > 1) {
        // Group stacked bands with identical (azimuth, beamwidth) into one clean sector group
        const groupMap = new Map<
          string,
          { azimuth: number | undefined; bw: number | undefined; cellNames: string[]; neighbors: { to: string; dist: number }[] }
        >();
        siteSectors.forEach((sec, idx) => {
          const azKey = sec.azimuth !== undefined ? String(sec.azimuth) : "omni";
          const bwKey = sec.beamwidth !== undefined ? String(sec.beamwidth) : "default";
          const gKey = `${azKey}|${bwKey}`;
          const cellName = kmlSectorDisplayName(sec, `${sec.id} #${idx + 1}`);
          const existing = groupMap.get(gKey);
          if (existing) {
            if (!existing.cellNames.includes(cellName)) existing.cellNames.push(cellName);
          } else {
            groupMap.set(gKey, {
              azimuth: sec.azimuth,
              bw: sec.beamwidth,
              cellNames: [cellName],
              neighbors: sec.neighbors ?? [],
            });
          }
        });
        const groups = Array.from(groupMap.values()).sort(
          (a, b) => (a.azimuth ?? 999) - (b.azimuth ?? 999),
        );
        const groupsHtml = groups
          .map((g) => {
            const gTitle = kmlFormatGroupTitle(g.cellNames, g.azimuth);
            return `<div style="margin-top:8px;">
              <div style="font-weight:bold;margin-bottom:2px;">${escapeXml(gTitle)} (${g.neighbors.length})</div>
              ${buildKmlNeighborTable(g.neighbors, distanceUnit)}
            </div>`;
          })
          .join("");
        neighborHtml = `<div data-kmz-neighbors="true">
          <div style="font-weight:bold;margin-bottom:4px;">Sectors &amp; Nearest Sites (${groups.length})</div>
          ${groupsHtml}
        </div>`;
      } else {
        const neighbors = siteSectors[0].neighbors || [];
        neighborHtml = `<div style="margin-top:12px;">
          <div style="font-weight:bold;margin-bottom:4px;">Nearest Sites in Beam (${neighbors.length} / ${nNeighbors || 3})</div>
          ${buildKmlNeighborTable(neighbors, distanceUnit)}
        </div>`;
      }
    }

    const descHtml = wrapEarthBalloon(s.id, `${attrHtml}${neighborHtml}`);

    const styleUrl = isTargetOnly ? "#neighborStyle" : "#sourceStyle";

    kml += `    <Placemark>
      <name>${escapeXml(s.id)}</name>
      ${EARTH_EMPTY_SNIPPET}
      <description><![CDATA[${descHtml}]]></description>
      <styleUrl>${styleUrl}</styleUrl>
      <Point>
        <coordinates>${s.lng},${s.lat},0</coordinates>
      </Point>
    </Placemark>
`;
  });

  kml += `  </Folder>
`;

  // Sector Beams: add visual polygon wedges folder with exact tool colors, altitude layering, and rich popups
  if (beams && beams.length > 0) {
    kml += `  <Folder>
    <name>Sector Beams</name>
    <open>1</open>
`;

    // Assign slight altitude offsets so smaller-radius bands sit cleanly above larger-radius bands in Google Earth
    const uniqueRadii = Array.from(new Set(beams.map((b) => Math.round(b.properties.radiusKm * 10000)))).sort(
      (a, b) => b - a,
    );
    const altByRadiusKey = new Map<number, number>();
    uniqueRadii.forEach((rk, idx) => altByRadiusKey.set(rk, 5 + idx * 8));

    beams.forEach((b) => {
      const ring = b.geometry.coordinates[0];
      if (!ring || ring.length < 3) return;
      const alt = altByRadiusKey.get(Math.round(b.properties.radiusKm * 10000)) ?? 5;
      const coords = ring.map((pt) => `${pt[0]},${pt[1]},${alt}`).join(" ");
      const hex = (b.properties.color || sourceIcon.color || "#6366f1").trim().toLowerCase();
      const styleId = beamStyleIdByHex.get(hex) ?? Array.from(beamStyleIdByHex.values())[0];

      const secData =
        sectorsByKey.get(b.properties.sectorKey) ??
        sectorsByKey.get(b.properties.siteId) ??
        null;
      const displayName = secData
        ? kmlSectorDisplayName(secData, `${b.properties.siteId} · ${b.properties.azimuth}°`)
        : `${b.properties.siteId} · ${b.properties.azimuth}°`;
      const attrHtml = buildKmlAttrTable(secData?.originalData, popupColumns);
      const secNeighbors = secData?.neighbors ?? [];

      const sectorBodyHtml = `${attrHtml}<div data-kmz-neighbors="true" style="margin-top:12px;"><div style="font-weight:bold;margin-bottom:4px;">Nearest Sites in ${b.properties.beamWidth}° Beam (${secNeighbors.length})</div>${buildKmlNeighborTable(secNeighbors, distanceUnit)}</div>`;
      const desc = wrapEarthBalloon(displayName, sectorBodyHtml);

      kml += `    <Placemark>
      <name>${escapeXml(displayName)}</name>
      ${EARTH_EMPTY_SNIPPET}
      <description><![CDATA[${desc}]]></description>
      <styleUrl>#${styleId}</styleUrl>
      <Polygon>
        <tessellate>1</tessellate>
        <altitudeMode>relativeToGround</altitudeMode>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coords}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
`;
    });

    kml += `  </Folder>
`;
  }

  // Brute-force: add connection lines folder
  if (calcMethod !== "voronoi" && connections.length > 0) {
    kml += `  <Folder>
    <name>Connections</name>
    <open>1</open>
`;

    connections.forEach((c) => {
      const p1 = allSitesMap.get(c.from);
      const p2 = allSitesMap.get(c.to);
      if (!p1 || !p2) return;

      const arrow = !hasTarget ? " ⇄ " : " → ";
      kml += `    <Placemark>
      <name>${escapeXml(c.from)}${arrow}${escapeXml(c.to)} | ${c.distance.toFixed(
        3,
      )} ${distanceUnit}</name>
      <styleUrl>#lineStyle</styleUrl>
      <LineString>
        <coordinates>${p1.lng},${p1.lat},0 ${p2.lng},${p2.lat},0</coordinates>
      </LineString>
    </Placemark>
`;
    });

    kml += `  </Folder>
`;
  }

  // Voronoi: add polygon layer
  if (calcMethod === "voronoi" && voronoiPolygons && voronoiPolygons.length > 0) {
    kml += `  <Folder>
    <name>Voronoi Polygons</name>
    <open>1</open>
`;

    voronoiPolygons.forEach((feature) => {
      const ring = feature.geometry.coordinates[0];
      if (!ring || ring.length < 3) return;
      const coords = ring.map((pt) => `${pt[0]},${pt[1]},0`).join(" ");
      kml += `    <Placemark>
      <name>${escapeXml(feature.properties.siteId)}</name>
      <styleUrl>#voronoiPolyStyle</styleUrl>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>${coords}</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
`;
    });

    kml += `  </Folder>
`;
  }

  kml += `</Document>
</kml>`;

  zip.file("doc.kml", kml);
  zip.folder("files")!.file("circle.png", circlePng(), { base64: true });

  const content = await zip.generateAsync({
    type: "blob",
    mimeType: "application/vnd.google-earth.kmz",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  saveAs(content, filename);
}

