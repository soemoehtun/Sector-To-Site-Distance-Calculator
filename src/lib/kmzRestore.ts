import type { CalculatedData, Dataset, DistanceUnit, Row, Site, SiteWithNeighbors } from '@/types';
import type { BeamFeature } from './beam';

export interface SavedCalculation {
  format: 'sector-to-site-calculation';
  version: 1;
  results: CalculatedData;
  beams: BeamFeature[];
  settings: {
    hasTarget: boolean;
    distanceUnit: DistanceUnit;
    beamWidth: number;
    nNeighbors: number;
    sourceColor: string;
    neighborColor: string;
    markerSize: number;
    lineColor: string;
    lineThickness: number;
    lineOpacity: number;
    popupColumns: string[];
    popupColumnsTarget: string[];
  };
}
const kids = (el: Element, tag: string) => Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).localName === tag);
const text = (el: Element, tag: string) => kids(el, tag)[0]?.textContent?.trim() ?? '';
const named = (el: Element, name: string) => kids(el, 'Folder').find(f => text(f, 'name') === name);
const descendants = (el: Document | Element, tag: string) => Array.from(el.getElementsByTagNameNS('*', tag));
const coord = (el: Element) => (descendants(el, 'coordinates')[0]?.textContent ?? '').trim().split(/\s+/)[0].split(',').slice(0, 2).map(Number);
const validSite = (s: Site) => typeof s?.id === 'string' && Number.isFinite(s.lat) && Math.abs(s.lat) <= 90 && Number.isFinite(s.lng) && Math.abs(s.lng) <= 180;

export function validateSavedCalculation(value: unknown): SavedCalculation {
  const s = value as SavedCalculation;
  if (s?.format !== 'sector-to-site-calculation' || s.version !== 1 ||
      !Array.isArray(s.results?.allSites) || !Array.isArray(s.results?.sitesWithNeighbors) ||
      !Array.isArray(s.results?.connections) || !Array.isArray(s.beams) || !s.settings ||
      !s.results.allSites.every(validSite) || !s.results.sitesWithNeighbors.every(row => validSite(row) && Array.isArray(row.neighbors) && row.neighbors.every(n => typeof n.to === 'string' && Number.isFinite(n.dist) && n.dist >= 0))) {
    throw new Error('The KMZ saved calculation is invalid.');
  }
  if (!['km', 'm', 'mi', 'ft'].includes(s.settings.distanceUnit) ||
      !Array.isArray(s.settings.popupColumns) || !Array.isArray(s.settings.popupColumnsTarget)) throw new Error('The KMZ calculation settings are invalid.');
  if (![s.settings.beamWidth, s.settings.nNeighbors, s.settings.markerSize, s.settings.lineThickness, s.settings.lineOpacity].every(Number.isFinite) ||
      ![s.settings.sourceColor, s.settings.neighborColor, s.settings.lineColor].every(color => /^#[0-9a-f]{6}$/i.test(color)) ||
      !s.settings.popupColumns.every(col => typeof col === 'string') || !s.settings.popupColumnsTarget.every(col => typeof col === 'string') ||
      !s.results.connections.every(c => typeof c.from === 'string' && typeof c.to === 'string' && Number.isFinite(c.distance) && c.distance >= 0) ||
      !s.beams.every(b => b?.geometry?.type === 'Polygon' && Array.isArray(b.geometry.coordinates) && b.geometry.coordinates.every(ring => ring.length >= 4 && ring.every(p => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) && typeof b.properties?.siteId === 'string' && typeof b.properties?.sectorKey === 'string' && Number.isFinite(b.properties.radiusKm))) {
    throw new Error('The KMZ calculation contains invalid settings or geometry.');
  }
  const ids = new Set(s.results.allSites.map(site => site.id));
  if (!s.results.sitesWithNeighbors.every(row => ids.has(row.id) && row.neighbors.every(n => ids.has(n.to)))) throw new Error('The KMZ calculation refers to missing sites.');
  return s;
}

export function restoredDataset(saved: SavedCalculation, fileName: string): Dataset {
  const rows = saved.results.sitesWithNeighbors.map(s => ({ ...s.originalData, SiteName: s.id, Latitude: s.lat, Longitude: s.lng,
    ...(s.azimuth === undefined ? {} : { Azimuth: s.azimuth }),
    ...(s.beamwidth === undefined ? {} : { Beamwidth: s.beamwidth }),
  } as Row));
  return { fileName, rows, columns: [...new Set(rows.flatMap(row => Object.keys(row)))], savedCalculation: saved };
}

// Older exports have no saved-calculation JSON. Recover the source sectors from
// their own network folders, never from repeated neighbour/overview copies.
export function restoreLegacyCalculation(xml: string): SavedCalculation | null {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const documentEl = descendants(doc, 'Document')[0];
  if (!documentEl) return null;
  const root = named(documentEl, 'Sector To Site');
  if (!root || !kids(root, 'Folder').some(f => kids(f, 'Folder').some(sector => Boolean(named(sector, 'Source site'))))) return null;
  const attrs = (pm: Element): Row => {
    const row: Row = {};
    const description = text(pm, 'description');
    for (const match of description.matchAll(/data-kmz-field="([^"]+)"[^>]*>[\s\S]*?data-kmz-value="true"[^>]*>([\s\S]*?)<\/span>/g)) {
      const decode = (v: string) => new DOMParser().parseFromString(`<r>${v}</r>`, 'application/xml').documentElement.textContent ?? '';
      const key = decode(match[1]);
      if (!['__proto__', 'constructor', 'prototype'].includes(key)) row[key] = decode(match[2]);
    }
    return row;
  };
  const sites = new Map<string, Site>();
  const addPoint = (pm: Element, id: string) => {
    const [lng, lat] = coord(pm);
    const site: Site = { id, lat, lng, originalData: attrs(pm) };
    if (validSite(site) && !sites.has(id)) sites.set(id, site);
    return site;
  };
  const overview = named(documentEl, 'Site and Sector');
  const overviewSites = overview && named(overview, 'Sites');
  if (overviewSites) for (const pm of kids(overviewSites, 'Placemark')) addPoint(pm, text(pm, 'name'));
  const sectors: SiteWithNeighbors[] = [];
  const beams: BeamFeature[] = [];
  let unit: DistanceUnit = 'km';
  let defaultBeam = 65;
  for (const sourceFolder of kids(root, 'Folder')) {
    const siteId = text(sourceFolder, 'name').replace(/^Source:\s*/, '');
    if (!siteId) continue;
    for (const [index, sectorFolder] of kids(sourceFolder, 'Folder').entries()) {
      const source = named(sectorFolder, 'Source site');
      const pm = source && kids(source, 'Placemark').find(p => descendants(p, 'Point').length);
      if (!pm) continue;
      const point = addPoint(pm, siteId);
      const key = `import:${siteId}:${index}`;
      const row = attrs(pm);
      if (!row.CellName) row.CellName = text(pm, 'name');
      const description = text(pm, 'description');
      const beamWidth = Number(description.match(/Nearest Sites in ([\d.]+)° Beam/)?.[1] ?? 65);
      defaultBeam = beamWidth;
      const azimuthKey = Object.keys(row).find(k => /^(azimuth|bearing|az)$/i.test(k));
      const azimuth = azimuthKey && row[azimuthKey] !== '' ? Number(row[azimuthKey]) : undefined;
      const sector: SiteWithNeighbors = { ...point, sectorKey: key, isSource: true, originalData: row, neighbors: [], beamwidth: beamWidth,
        ...(Number.isFinite(azimuth) ? { azimuth } : {}) };
      const neighbors = named(sectorFolder, 'Neighbour sites');
      if (neighbors) for (const p of descendants(neighbors, 'Placemark')) {
        if (descendants(p, 'Point').length) addPoint(p, text(p, 'name'));
      }
      const lines = named(sectorFolder, 'Connections');
      if (lines) for (const line of kids(lines, 'Placemark')) {
        const match = text(line, 'name').match(/ → (.*?) \| ([\d.]+) (km|m|mi|ft)$/);
        if (match && sites.has(match[1])) {
          unit = match[3] as DistanceUnit;
          sector.neighbors.push({ to: match[1], dist: Number(match[2]) });
        }
      }
      const sectorBeams = named(sectorFolder, 'Sector beam');
      if (sectorBeams) for (const shape of kids(sectorBeams, 'Placemark')) {
        const positions = (descendants(shape, 'coordinates')[0]?.textContent ?? '').trim().split(/\s+/).map(t => t.split(',').slice(0, 2).map(Number));
        if (positions.length < 4) continue;
        const radiusKm = Math.max(...positions.map(p => Math.hypot((p[1] - sector.lat) * 111.32, (p[0] - sector.lng) * 111.32 * Math.cos(sector.lat * Math.PI / 180))));
        beams.push({ type: 'Feature', properties: { siteId, sectorKey: key, azimuth: sector.azimuth ?? 0, beamWidth, matched: sector.neighbors.length > 0, radiusKm, color: '#22c55e' }, geometry: { type: 'Polygon', coordinates: [positions] } });
      }
      sectors.push(sector);
    }
  }
  if (!sectors.length) return null;
  const sourceIds = new Set(sectors.map(s => s.id));
  const neighborIds = new Set(sectors.flatMap(s => s.neighbors.map(n => n.to)));
  const hasTarget = [...sites.keys()].some(id => !sourceIds.has(id));
  for (const s of sites.values()) { s.isSource = sourceIds.has(s.id); s.isTarget = !s.isSource; s.isNeighbor = neighborIds.has(s.id); }
  const lineStyle = descendants(documentEl, 'Style').find(s => s.getAttribute('id') === 'lineStyle');
  const width = lineStyle ? Number(descendants(lineStyle, 'width')[0]?.textContent ?? 3) : 3;
  const color = lineStyle && descendants(lineStyle, 'color')[0]?.textContent?.trim();
  const lineColor = color?.length === 8 ? `#${color.slice(6, 8)}${color.slice(4, 6)}${color.slice(2, 4)}` : '#ef4444';
  return validateSavedCalculation({ format: 'sector-to-site-calculation', version: 1,
    results: { allSites: [...sites.values()], sitesWithNeighbors: sectors, connections: sectors.flatMap(s => s.neighbors.map(n => ({ from: s.id, fromKey: s.sectorKey, to: n.to, distance: n.dist }))) }, beams,
    settings: { hasTarget, distanceUnit: unit, beamWidth: defaultBeam, nNeighbors: Math.max(1, ...sectors.map(s => s.neighbors.length)), sourceColor: '#22c55e', neighborColor: '#ef4444', markerSize: 0.5,
      lineColor, lineThickness: width, lineOpacity: color?.length === 8 ? Math.round(parseInt(color.slice(0, 2), 16) / 255 * 100) : 40,
      popupColumns: [...new Set(sectors.flatMap(s => Object.keys(s.originalData ?? {})))], popupColumnsTarget: [...new Set([...sites.values()].flatMap(s => Object.keys(s.originalData ?? {})))] } });
}
