import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  featureCollection,
  polygon as turfPolygon,
} from "@turf/helpers";
import type {
  CalcMethod,
  Connection,
  DistanceUnit,
  MapLayer,
  NeighborResult,
  Row,
  Site,
  SiteWithNeighbors,
} from "@/types";
import { BASEMAPS, DEFAULT_MAP_LAYER, LAYER_COLORS } from "@/types";
import { engineCellsFor, engineVoronoiCells } from "@/lib/engine";
import { formatCoordinate } from "@/lib/coordinates";
import { overviewSites } from "@/lib/mapOverview";
import type { BeamFeature } from "@/lib/beam";
import {
  buildVoronoiIndex,
  computeAllVoronoiPolygons,
  computeDelaunay,
  computeVoronoiCellPolygon,
} from "@/lib/voronoi";

function viewportBounds(map: maplibregl.Map) {
  if (map.getZoom() < 7) return undefined;
  const bounds = map.getBounds();
  const padLng = (bounds.getEast() - bounds.getWest()) * 0.15;
  const padLat = (bounds.getNorth() - bounds.getSouth()) * 0.15;
  return { west: bounds.getWest() - padLng, east: bounds.getEast() + padLng, south: bounds.getSouth() - padLat, north: bounds.getNorth() + padLat };
}

interface Props {
  sites: Site[];
  connections: Connection[];
  selectedSite: string | null;
  selectedSectorKey?: string | null;
  onSiteClick: (id: string | null, sectorKey?: string | null) => void;
  focusSite?: { id: string; sectorKey?: string | null; timestamp: number } | null;
  mapStyle?: MapLayer;
  lineThickness: number;
  lineColor: string;
  lineOpacity: number;
  markerIconUrl: string;
  iconColor: string;
  iconOpacity: number;
  iconScale: number;
  neighborMarkerIconUrl: string;
  neighborIconColor: string;
  neighborIconOpacity: number;
  neighborIconScale: number;
  showSiteLabels: boolean;
  showSectorLabels?: boolean;
  markerSize: number;
  singleIconMode: boolean;
  sitesWithNeighbors: SiteWithNeighbors[];
  nNeighbors: number;
  distanceUnit: DistanceUnit;
  popupColumns: Set<string>;
  popupColumnsTarget: Set<string>;
  showVoronoi: boolean;
  calcMethod: CalcMethod;
  voronoiLayers: number;
  beams?: BeamFeature[];
  beamWidth?: number;
  sidebarOpen?: boolean;
  originalGisFeatures?: GeoJSON.FeatureCollection | null;
  originalGisRows?: Row[];
}

const BASEMAP_BY_ID = Object.fromEntries(
  BASEMAPS.map((b) => [b.id, b]),
) as Record<MapLayer, (typeof BASEMAPS)[number]>;

const SRC_ORIGINAL_GIS = "pfc-original-gis";
const LAYER_ORIGINAL_FILL = "pfc-original-fill";
const LAYER_ORIGINAL_LINE = "pfc-original-line";
const LAYER_ORIGINAL_POINT = "pfc-original-point";
const LAYER_ORIGINAL_LABEL = "pfc-original-label";

const SRC_BG_TARGETS = "pfc-bg-targets";
const LAYER_BG_TARGETS = "pfc-bg-targets-layer";

const SRC_SITES = "pfc-sites";
const LAYER_SITES = "pfc-sites-layer";
const LAYER_SITES_SELECTED = "pfc-sites-selected-layer";
const LAYER_SITES_NEIGHBORS = "pfc-sites-neighbors-layer";
const LAYER_LABELS = "pfc-labels-layer";
const LAYER_SITES_SELECTED_LABEL = "pfc-sites-selected-label";

const SRC_CONNECTIONS = "pfc-connections";
const LAYER_CONNECTIONS = "pfc-connections-layer";

const SRC_VORONOI_CELLS = "pfc-voronoi-cells";
const LAYER_VORONOI_CELLS_FILL = "pfc-voronoi-cells-fill";
const LAYER_VORONOI_CELLS_OUTLINE = "pfc-voronoi-cells-outline";

const SRC_BEAMS = "pfc-beams";
const LAYER_BEAMS_FILL = "pfc-beams-fill";
const LAYER_BEAMS_OUTLINE = "pfc-beams-outline";

const SRC_SECTOR_LABELS = "pfc-sector-labels";
const LAYER_SECTOR_LABELS = "pfc-sector-labels-layer";

const BASEMAP_SRC = "pfc-basemap";
const BASEMAP_LAYER = "pfc-basemap-layer";

function sectorDisplayName(sector: SiteWithNeighbors, index: number): string {
  const data = sector.originalData;
  if (data) {
    for (const [k, v] of Object.entries(data)) {
      if (/^(cell|sector)(\s*|_)?(name|id|code)?$/i.test(k.trim()) && v !== null && v !== undefined) {
        const str = String(v).trim();
        if (str) return str;
      }
    }
  }
  if (sector.azimuth !== undefined) return `${sector.id} (${sector.azimuth}°)`;
  return `${sector.id} #${index + 1}`;
}

function formatSectorGroupTitle(cellNames: string[], azimuth: number | undefined): string {
  let name = cellNames[0] ?? "";
  if (cellNames.length > 1) {
    // Compact shared prefix like TEST_0003_A1, TEST_0003_A2, TEST_0003_A3 -> TEST_0003_A1/A2/A3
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

function sectorShortLabel(sector: SiteWithNeighbors, index: number): string {
  const name = sectorDisplayName(sector, index);
  if (sector.azimuth !== undefined && !name.includes(`${sector.azimuth}°`)) {
    return `${name} · ${sector.azimuth}°`;
  }
  return name;
}

function MapView({
  sites,
  connections,
  selectedSite,
  selectedSectorKey = null,
  onSiteClick,
  focusSite,
  mapStyle = DEFAULT_MAP_LAYER,
  lineThickness,
  lineColor,
  lineOpacity,
  iconColor,
  neighborIconColor,
  showSiteLabels,
  showSectorLabels = false,
  markerSize,
  singleIconMode,
  sitesWithNeighbors,
  nNeighbors: _nNeighbors,
  distanceUnit,
  popupColumns,
  popupColumnsTarget,
  showVoronoi,
  calcMethod,
  voronoiLayers,
  beams,
  beamWidth = 65,
  sidebarOpen,
  originalGisFeatures = null,
  originalGisRows,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const starsRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const fitSigRef = useRef<Site[] | null>(null);
  const originalFitSigRef = useRef<GeoJSON.FeatureCollection | null>(null);
  const prevSelectedSiteRef = useRef<string | null>(null);
  const lastFocusTimestampRef = useRef<number>(0);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedGisFeature, setSelectedGisFeature] = useState<{
    name: string;
    kind: string;
    color: string;
    rowIndex: number;
    entries: [string, string][];
    sectorGroups: { title: string; neighbors: { rank: string; name: string; dist: string }[] }[];
  } | null>(null);
  const [camera, setCamera] = useState({ lng: 114, lat: -0.06, zoom: 0, pitch: 0 });
  const setDrawerOpenRef = useRef(setDrawerOpen);
  setDrawerOpenRef.current = setDrawerOpen;
  const originalGisRowsRef = useRef(originalGisRows);
  originalGisRowsRef.current = originalGisRows;
  const selectedGisFeatureRef = useRef(selectedGisFeature);
  selectedGisFeatureRef.current = selectedGisFeature;

  useEffect(() => {
    setSelectedGisFeature(null);
  }, [originalGisFeatures]);

  // A stable, irregular star field, redrawn only when the viewport changes.
  useEffect(() => {
    const canvas = starsRef.current;
    if (!canvas) return;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.scale(ratio, ratio);
      context.fillStyle = "#020305";
      context.fillRect(0, 0, width, height);
      let seed = 90731;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        return (seed >>> 0) / 4294967296;
      };
      for (let i = 0; i < Math.round(width * height / 1800); i++) {
        const x = random() * width;
        const y = random() * height;
        const brightness = random();
        const radius = brightness > 0.985 ? 1.1 : 0.25 + random() * 0.45;
        context.fillStyle = `rgba(205,220,239,${0.12 + brightness * 0.7})`;
        context.beginPath();
        context.arc(x, y, radius, 0, Math.PI * 2);
        context.fill();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!selectedSite) {
      setDrawerOpen(false);
    } else {
      setDrawerOpen(true);
    }
  }, [selectedSite]);

  const sitesById = useMemo(() => {
    const map = new Map<string, Site>();
    for (let i = 0; i < sites.length; i++) map.set(sites[i].id, sites[i]);
    return map;
  }, [sites]);

  const sitesWithNeighborsByKey = useMemo(() => {
    const map = new Map<string, SiteWithNeighbors>();
    for (let i = 0; i < sitesWithNeighbors.length; i++) {
      const s = sitesWithNeighbors[i];
      map.set(s.sectorKey ?? s.id, s);
    }
    return map;
  }, [sitesWithNeighbors]);

  const sectorsBySiteId = useMemo(() => {
    const map = new Map<string, SiteWithNeighbors[]>();
    for (let i = 0; i < sitesWithNeighbors.length; i++) {
      const s = sitesWithNeighbors[i];
      const list = map.get(s.id);
      if (list) list.push(s);
      else map.set(s.id, [s]);
    }
    return map;
  }, [sitesWithNeighbors]);

  const getNeighborsForSelection = useCallback(
    (siteId: string, sectorKey?: string | null): NeighborResult[] => {
      if (sectorKey) {
        return sitesWithNeighborsByKey.get(sectorKey)?.neighbors ?? [];
      }
      const sectors = sectorsBySiteId.get(siteId);
      if (!sectors || sectors.length === 0) return [];
      if (sectors.length === 1) return sectors[0].neighbors ?? [];
      const bestByTarget = new Map<string, NeighborResult>();
      for (let i = 0; i < sectors.length; i++) {
        const list = sectors[i].neighbors ?? [];
        for (let j = 0; j < list.length; j++) {
          const n = list[j];
          const prev = bestByTarget.get(n.to);
          if (!prev || n.dist < prev.dist) bestByTarget.set(n.to, n);
        }
      }
      return Array.from(bestByTarget.values()).sort((a, b) => a.dist - b.dist);
    },
    [sitesWithNeighborsByKey, sectorsBySiteId],
  );

  const lastFittedSiteRef = useRef<{ sig: string; time: number } | null>(null);

  const fitSiteAndNeighbors = useCallback(
    (siteId: string, sectorKey?: string | null, force = false) => {
      const map = mapRef.current;
      if (!map) return;
      const site = (sectorKey ? sitesWithNeighborsByKey.get(sectorKey) : null) ?? sitesById.get(siteId);
      if (!site) return;

      const sig = `${siteId}|${sectorKey ?? ""}`;
      const now = Date.now();
      if (
        !force && lastFittedSiteRef.current &&
        lastFittedSiteRef.current.sig === sig &&
        now - lastFittedSiteRef.current.time < 350
      ) {
        return;
      }
      lastFittedSiteRef.current = { sig, time: now };

      const neighbors = getNeighborsForSelection(siteId, sectorKey);

      let minLon = site.lng;
      let maxLon = site.lng;
      let minLat = site.lat;
      let maxLat = site.lat;
      let validNeighborsCount = 0;

      for (let i = 0; i < neighbors.length; i++) {
        const nSite = sitesById.get(neighbors[i].to);
        if (!nSite || !isFinite(nSite.lng) || !isFinite(nSite.lat)) continue;
        validNeighborsCount++;
        if (nSite.lng < minLon) minLon = nSite.lng;
        if (nSite.lng > maxLon) maxLon = nSite.lng;
        if (nSite.lat < minLat) minLat = nSite.lat;
        if (nSite.lat > maxLat) maxLat = nSite.lat;
      }

      if (validNeighborsCount === 0 || (minLon === maxLon && minLat === maxLat)) {
        map.flyTo({
          center: [site.lng, site.lat],
          zoom: Math.max(map.getZoom(), 15),
          essential: true,
          duration: 750,
        });
      } else {
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
          {
            padding: 80,
            maxZoom: 16,
            duration: 750,
          },
        );
      }
    },
    [sitesById, sitesWithNeighborsByKey, getNeighborsForSelection],
  );

  useEffect(() => {
    if (!focusSite || focusSite.timestamp === lastFocusTimestampRef.current) return;
    lastFocusTimestampRef.current = focusSite.timestamp;
    fitSiteAndNeighbors(focusSite.id, focusSite.sectorKey);
  }, [focusSite, fitSiteAndNeighbors]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      mapRef.current?.resize();
      if (drawerOpen && selectedSite) fitSiteAndNeighbors(selectedSite, selectedSectorKey, true);
    });
    return () => cancelAnimationFrame(frame);
  }, [drawerOpen, selectedSite, selectedSectorKey, fitSiteAndNeighbors]);

  const selectedSiteObj = useMemo(
    () => (selectedSite ? sitesById.get(selectedSite) ?? null : null),
    [sitesById, selectedSite],
  );
  const selectedSiteSectors = useMemo(
    () => (selectedSite ? sectorsBySiteId.get(selectedSite) ?? [] : []),
    [sectorsBySiteId, selectedSite],
  );
  const selectedSiteSectorGroups = useMemo(() => {
    if (selectedSiteSectors.length <= 1) return [];
    const map = new Map<
      string,
      {
        groupKey: string;
        azimuth: number | undefined;
        beamwidth: number;
        representativeKey: string;
        cellNames: string[];
        neighbors: NeighborResult[];
      }
    >();
    for (let i = 0; i < selectedSiteSectors.length; i++) {
      const sec = selectedSiteSectors[i];
      const bw = sec.beamwidth ?? beamWidth;
      const azKey = sec.azimuth !== undefined ? String(sec.azimuth) : "omni";
      const gKey = `${azKey}|${bw}`;
      const cellName = sectorDisplayName(sec, i);
      const existing = map.get(gKey);
      if (existing) {
        if (!existing.cellNames.includes(cellName)) existing.cellNames.push(cellName);
      } else {
        map.set(gKey, {
          groupKey: gKey,
          azimuth: sec.azimuth,
          beamwidth: bw,
          representativeKey: sec.sectorKey ?? `${sec.id}-${i}`,
          cellNames: [cellName],
          neighbors: sec.neighbors ?? [],
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => (a.azimuth ?? 999) - (b.azimuth ?? 999),
    );
  }, [selectedSiteSectors, beamWidth]);
  const selectedSectorData = useMemo(() => {
    if (!selectedSite) return null;
    if (selectedSectorKey) {
      return sitesWithNeighborsByKey.get(selectedSectorKey) ?? null;
    }
    return selectedSiteSectors.length === 1 ? selectedSiteSectors[0] : null;
  }, [selectedSite, selectedSectorKey, sitesWithNeighborsByKey, selectedSiteSectors]);

  const displaySiteObj = selectedSectorData ?? selectedSiteObj;
  const selectedNeighbors: NeighborResult[] = useMemo(
    () => (selectedSite ? getNeighborsForSelection(selectedSite, selectedSectorKey) : []),
    [selectedSite, selectedSectorKey, getNeighborsForSelection],
  );
  const drawerCols = useMemo(() => {
    if (!displaySiteObj) return [];
    const colsSet =
      !singleIconMode && displaySiteObj.isTarget && !displaySiteObj.isSource
        ? popupColumnsTarget
        : popupColumns;
    return Array.from(colsSet);
  }, [displaySiteObj, singleIconMode, popupColumns, popupColumnsTarget]);

  const layerNumbers = useMemo(() => {
    const set = new Set<number>();
    selectedNeighbors.forEach((n: NeighborResult) => set.add(n.layer || 1));
    return Array.from(set).sort((a, b) => a - b);
  }, [selectedNeighbors]);

  const sitesRef = useRef(sites);
  sitesRef.current = sites;
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;
  const onSiteClickRef = useRef(onSiteClick);
  onSiteClickRef.current = onSiteClick;
  const selectedSiteRef = useRef(selectedSite);
  selectedSiteRef.current = selectedSite;
  const selectedSectorKeyRef = useRef(selectedSectorKey);
  selectedSectorKeyRef.current = selectedSectorKey;

  const radius = Math.max(0.8, 6 * markerSize);
  const strokeWidth = Math.min(1.5, Math.max(0.5, radius * 0.5));
  const radiusRef = useRef(radius);
  radiusRef.current = radius;

  const applySitesData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource(SRC_SITES) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    const bgSrc = map.getSource(SRC_BG_TARGETS) as maplibregl.GeoJSONSource | undefined;

    const zoom = map.getZoom();
    const bounds = viewportBounds(map);
    const priorityIds = new Set(
      selectedSite
        ? [selectedSite, ...getNeighborsForSelection(selectedSite, selectedSectorKey).map((n) => n.to)]
        : [],
    );

    const toPointFeature = (s: Site) => ({
      type: "Feature" as const,
      id: s.id,
      geometry: { type: "Point" as const, coordinates: [s.lng, s.lat] },
      properties: {
        id: s.id,
        color:
          !singleIconMode && s.isTarget && !s.isSource
            ? neighborIconColor
            : iconColor,
      },
    });

    if (!singleIconMode) {
      // Keep source sites and matched target neighbors in the foreground layer
      // so they are always visible, crisp, and labeled on top of beams & lines.
      const activeSites: Site[] = [];
      const bgTargets: Site[] = [];
      for (let i = 0; i < sites.length; i++) {
        const s = sites[i];
        if (s.isSource || s.isNeighbor || priorityIds.has(s.id)) {
          activeSites.push(s);
        } else {
          bgTargets.push(s);
        }
      }

      const visibleActive =
        activeSites.length > 2000
          ? overviewSites(activeSites, zoom, priorityIds, zoom < 7 ? 32 : 22, bounds)
          : activeSites.filter(
              (s) =>
                Number.isFinite(s.lat) &&
                Number.isFinite(s.lng) &&
                Math.abs(s.lat) <= 90 &&
                Math.abs(s.lng) <= 180,
            );
      src.setData({
        type: "FeatureCollection",
        features: visibleActive.map(toPointFeature),
      });

      if (bgSrc) {
        if (bgTargets.length === 0) {
          bgSrc.setData({ type: "FeatureCollection", features: [] });
        } else {
          const bgSpacing = zoom < 7 ? 48 : zoom < 10 ? 36 : zoom < 13 ? 28 : 20;
          const visibleBg = overviewSites(bgTargets, zoom, new Set(), bgSpacing, bounds);
          bgSrc.setData({
            type: "FeatureCollection",
            features: visibleBg.map(toPointFeature),
          });
        }
      }
      return;
    }

    if (bgSrc) {
      bgSrc.setData({ type: "FeatureCollection", features: [] });
    }
    const allSpacing = sites.length >= 2000 ? (zoom < 7 ? 38 : zoom < 10 ? 30 : 22) : undefined;
    const visibleSites = overviewSites(sites, zoom, priorityIds, allSpacing, bounds);
    src.setData({
      type: "FeatureCollection",
      features: visibleSites.map(toPointFeature),
    });
  }, [sites, iconColor, neighborIconColor, singleIconMode, selectedSite, selectedSectorKey, getNeighborsForSelection]);

  const applySitesPaintAndCamera = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.getLayer(LAYER_BG_TARGETS)) {
      try {
        map.setPaintProperty(LAYER_BG_TARGETS, "circle-radius", Math.max(2, radius * 0.85));
        map.setPaintProperty(LAYER_BG_TARGETS, "circle-stroke-width", Math.min(1.2, strokeWidth * 0.8));
      } catch {
        // safe ignore
      }
    }

    if (map.getLayer(LAYER_SITES)) {
      try {
        map.setPaintProperty(LAYER_SITES, "circle-radius", radius);
        map.setPaintProperty(LAYER_SITES, "circle-stroke-width", strokeWidth);
        map.setPaintProperty(LAYER_SITES_SELECTED, "circle-radius", Math.max(radius * 2.0, 4));
        map.setPaintProperty(LAYER_SITES_NEIGHBORS, "circle-radius", Math.max(radius * 1.5, 3));
      } catch {
        // safe ignore
      }
    }

    if (!sites.length) {
      fitSigRef.current = null;
      return;
    }

    if (fitSigRef.current === sites) return;
    fitSigRef.current = sites;

    // Fit camera to active source sites + matched neighbors when available so
    // large country-wide background target files don't zoom the view all the way out.
    const activeFitSites = sites.filter((s) => s.isSource || s.isNeighbor);
    const fitPool = activeFitSites.length > 0 ? activeFitSites : sites;

    if (fitPool.length === 1) {
      const s = fitPool[0];
      map.flyTo({
        center: [s.lng, s.lat],
        zoom: Math.max(map.getZoom(), 14),
        duration: 500,
      });
      return;
    }

    let minLon = Infinity,
      minLat = Infinity,
      maxLon = -Infinity,
      maxLat = -Infinity;
    for (let i = 0; i < fitPool.length; i++) {
      const s = fitPool[i];
      if (!Number.isFinite(s.lng) || !Number.isFinite(s.lat)) continue;
      if (s.lng < minLon) minLon = s.lng;
      if (s.lat < minLat) minLat = s.lat;
      if (s.lng > maxLon) maxLon = s.lng;
      if (s.lat > maxLat) maxLat = s.lat;
    }
    if (!isFinite(minLon) || !isFinite(minLat)) return;

    map.fitBounds(
      [
        [minLon, minLat],
        [maxLon, maxLat],
      ],
      { padding: 60, maxZoom: 15, duration: 500 },
    );
  }, [sites, radius, strokeWidth]);

  const applyConnectionsData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource(SRC_CONNECTIONS) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (calcMethod === "voronoi" || !connections.length) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }

    const overviewIds = connections.length > 2000 ? new Set(overviewSites(sites.filter(s => s.isSource), map.getZoom(), new Set(selectedSite ? [selectedSite] : []), 32, viewportBounds(map)).map(s => s.id)) : null;
    const siteMap = sitesById;
    const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

    for (let i = 0; i < connections.length; i++) {
      const c = connections[i];
      if (overviewIds && !overviewIds.has(c.from)) continue;
      const p1 = siteMap.get(c.from);
      const p2 = siteMap.get(c.to);
      if (!p1 || !p2) continue;
      features.push({
        type: "Feature",
        properties: { from: c.from, fromKey: c.fromKey ?? c.from, to: c.to, distance: c.distance },
        geometry: {
          type: "LineString",
          coordinates: [
            [p1.lng, p1.lat],
            [p2.lng, p2.lat],
          ],
        },
      });
    }

    src.setData({ type: "FeatureCollection", features });

    if (!selectedSiteRef.current && map.getLayer(LAYER_CONNECTIONS)) {
      map.setFilter(LAYER_CONNECTIONS, null);
      map.setPaintProperty(LAYER_CONNECTIONS, "line-opacity", lineOpacity / 100);
      map.setPaintProperty(LAYER_CONNECTIONS, "line-width", lineThickness);
    }
  }, [connections, sites, selectedSite, sitesById, calcMethod, lineOpacity, lineThickness]);

  const applyConnectionsPaint = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer(LAYER_CONNECTIONS)) return;
    try {
      map.setPaintProperty(LAYER_CONNECTIONS, "line-color", lineColor);
      if (!selectedSite) {
        map.setFilter(LAYER_CONNECTIONS, null);
        map.setPaintProperty(LAYER_CONNECTIONS, "line-width", lineThickness);
        map.setPaintProperty(LAYER_CONNECTIONS, "line-opacity", lineOpacity / 100);
      }

    } catch {
      // layer fallback
    }
  }, [lineColor, lineThickness, lineOpacity, selectedSite]);

  const applyVoronoiData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const srcCells = map.getSource(SRC_VORONOI_CELLS) as maplibregl.GeoJSONSource | undefined;
    if (!srcCells) return;

    if (!showVoronoi || sites.length < 3) {
      if (!selectedSite) srcCells.setData(featureCollection([]));
      return;
    }

    if (!selectedSite) {
      void engineVoronoiCells(sites).then((features) => {
        if (mapRef.current !== map) return;
        srcCells.setData(
          featureCollection(features ?? computeAllVoronoiPolygons(sites)),
        );
      });
    }
  }, [showVoronoi, sites, selectedSite]);

  const applyBeamData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource(SRC_BEAMS) as maplibregl.GeoJSONSource | undefined;
    const beamIds = beams && beams.length > 2000 ? new Set(overviewSites(sites.filter(s => s.isSource), map.getZoom(), new Set(selectedSite ? [selectedSite] : []), 32, viewportBounds(map)).map(s => s.id)) : null;
    const visibleBeams = beamIds ? beams?.filter(b => selectedSite ? b.properties.siteId === selectedSite : beamIds.has(b.properties.siteId)) : beams;
    if (src) {
      src.setData({
        type: "FeatureCollection",
        features: visibleBeams as unknown as GeoJSON.Feature<GeoJSON.Polygon>[],
      });
    }
    const lblSrc = map.getSource(SRC_SECTOR_LABELS) as maplibregl.GeoJSONSource | undefined;
    if (lblSrc) {
      const labelFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
      const list = visibleBeams ?? [];
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        const ring = b.geometry.coordinates[0];
        if (!ring || ring.length < 4) continue;
        const apex = ring[0];
        const arcMid = ring[Math.floor((ring.length - 1) / 2)];
        const lng = apex[0] + (arcMid[0] - apex[0]) * 0.65;
        const lat = apex[1] + (arcMid[1] - apex[1]) * 0.65;
        const sec = sitesWithNeighborsByKey.get(b.properties.sectorKey);
        const label = sec
          ? sectorDisplayName(sec, i)
          : `${b.properties.siteId} · ${b.properties.azimuth}°`;
        labelFeatures.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lng, lat] },
          properties: {
            label,
            siteId: b.properties.siteId,
            sectorKey: b.properties.sectorKey,
          },
        });
      }
      lblSrc.setData({ type: "FeatureCollection", features: labelFeatures });
    }
  }, [beams, sites, selectedSite, sitesWithNeighborsByKey]);

  const applySelection = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer(LAYER_SITES)) return;

    try {
      if (!selectedSite) {
        prevSelectedSiteRef.current = null;
        map.setFilter(LAYER_SITES_SELECTED, ["==", ["get", "id"], ""]);
        map.setFilter(LAYER_SITES_NEIGHBORS, ["==", ["get", "id"], ""]);
        map.setPaintProperty(LAYER_SITES, "circle-color", ["get", "color"]);
        map.setPaintProperty(LAYER_SITES, "circle-opacity", 1);
        map.setPaintProperty(LAYER_SITES, "circle-stroke-opacity", 1);
        if (map.getLayer(LAYER_BG_TARGETS)) {
          map.setPaintProperty(LAYER_BG_TARGETS, "circle-opacity", 0.8);
          map.setPaintProperty(LAYER_BG_TARGETS, "circle-stroke-opacity", 0.8);
        }

        if (calcMethod !== "voronoi" && map.getLayer(LAYER_CONNECTIONS)) {
          map.setFilter(LAYER_CONNECTIONS, null);
          map.setPaintProperty(LAYER_CONNECTIONS, "line-opacity", lineOpacity / 100);
          map.setPaintProperty(LAYER_CONNECTIONS, "line-width", lineThickness);
    
            map.setPaintProperty(LAYER_CONNECTIONS, "line-color", lineColor);
    
        }

  

        if (map.getLayer(LAYER_LABELS)) {
          map.setFilter(LAYER_LABELS, null);
          map.setLayoutProperty(
            LAYER_LABELS,
            "visibility",
            showLabelsRef.current && sites.length > 0 ? "visible" : "none",
          );
        }
        if (map.getLayer(LAYER_SITES_SELECTED_LABEL)) {
          map.setFilter(LAYER_SITES_SELECTED_LABEL, ["==", ["get", "id"], ""]);
        }

        if (map.getLayer(LAYER_BEAMS_FILL)) {
          map.setFilter(LAYER_BEAMS_FILL, null);
          map.setPaintProperty(LAYER_BEAMS_FILL, "fill-opacity", 1);
          map.setPaintProperty(LAYER_BEAMS_FILL, "fill-color", ["get", "color"]);
        }
        if (map.getLayer(LAYER_BEAMS_OUTLINE)) {
          map.setFilter(LAYER_BEAMS_OUTLINE, null);
          map.setPaintProperty(LAYER_BEAMS_OUTLINE, "line-opacity", 1);
          map.setPaintProperty(LAYER_BEAMS_OUTLINE, "line-color", ["get", "color"]);
          map.setPaintProperty(LAYER_BEAMS_OUTLINE, "line-width", 1.5);
        }

        if (popupRef.current) {
          popupRef.current.remove();
          popupRef.current = null;
        }

        const srcCells = map.getSource(SRC_VORONOI_CELLS) as maplibregl.GeoJSONSource | undefined;
        if (srcCells) {
          if (showVoronoi && sites.length >= 3) {
            void engineVoronoiCells(sites).then((features) => {
              if (mapRef.current !== map) return;
              srcCells.setData(
                featureCollection(features ?? computeAllVoronoiPolygons(sites)),
              );
            });
          } else {
            srcCells.setData(featureCollection([]));
          }
        }
        return;
      }

      // Display the selected source site's name prominently on the map
      if (map.getLayer(LAYER_SITES_SELECTED_LABEL)) {
        map.setFilter(
          LAYER_SITES_SELECTED_LABEL,
          selectedSite ? ["==", ["get", "id"], selectedSite] : ["==", ["get", "id"], ""],
        );
      }

      const selected = selectedSite ? sitesById.get(selectedSite) : null;
      const activeNeighbors = selectedSite
        ? getNeighborsForSelection(selectedSite, selectedSectorKey)
        : [];
      const neighborIds = activeNeighbors.map((n) => n.to);
      const relatedIds = [selectedSite, ...neighborIds];

      // Neighbor sites labels
      if (map.getLayer(LAYER_LABELS)) {
        map.setFilter(
          LAYER_LABELS,
          neighborIds.length > 0
            ? ["in", ["get", "id"], ["literal", neighborIds]]
            : ["==", ["get", "id"], ""],
        );
        map.setLayoutProperty(LAYER_LABELS, "visibility", "visible");
      }

      // 1. Highlight selected site
      map.setFilter(
        LAYER_SITES_SELECTED,
        selectedSite ? ["==", ["get", "id"], selectedSite] : ["==", ["get", "id"], ""],
      );

      // 2. Highlight neighbor sites
      map.setFilter(
        LAYER_SITES_NEIGHBORS,
        neighborIds.length > 0
          ? ["in", ["get", "id"], ["literal", neighborIds]]
          : ["==", ["get", "id"], ""],
      );

      // 3. Match source/neighbour colours in the selected network and KMZ.
      map.setPaintProperty(LAYER_SITES, "circle-color", [
        "case",
        ["==", ["get", "id"], selectedSite],
        iconColor,
        ["in", ["get", "id"], ["literal", neighborIds]],
        calcMethod === "voronoi" && activeNeighbors.length > 0
          ? ["match", ["get", "id"], ...activeNeighbors.flatMap(n => [n.to, LAYER_COLORS[((n.layer || 1) - 1) % LAYER_COLORS.length]]), neighborIconColor]
          : neighborIconColor,
        neighborIconColor,
      ]);
      map.setPaintProperty(LAYER_SITES, "circle-opacity", [
        "case",
        ["in", ["get", "id"], ["literal", relatedIds]],
        1,
        0.7,
      ]);
      map.setPaintProperty(LAYER_SITES, "circle-stroke-opacity", [
        "case",
        ["in", ["get", "id"], ["literal", relatedIds]],
        1,
        0.7,
      ]);
      if (map.getLayer(LAYER_BG_TARGETS)) {
        map.setPaintProperty(LAYER_BG_TARGETS, "circle-opacity", 0.8);
        map.setPaintProperty(LAYER_BG_TARGETS, "circle-stroke-opacity", 0.8);
      }

      // 4. Highlight connections for selected sector (or whole site) strictly matching true neighbors
      if (calcMethod !== "voronoi" && map.getLayer(LAYER_CONNECTIONS)) {
        const connFilter =
          neighborIds.length > 0
            ? selectedSectorKey
              ? [
                  "all",
                  ["==", ["get", "fromKey"], selectedSectorKey],
                  ["in", ["get", "to"], ["literal", neighborIds]],
                ]
              : [
                  "all",
                  ["==", ["get", "from"], selectedSite],
                  ["in", ["get", "to"], ["literal", neighborIds]],
                ]
            : ["==", ["get", "from"], ""];

        map.setFilter(LAYER_CONNECTIONS, connFilter as any);
        map.setPaintProperty(LAYER_CONNECTIONS, "line-opacity", 1);
        map.setPaintProperty(
          LAYER_CONNECTIONS,
          "line-width",
          Math.max(lineThickness * 1.6, 2.5),
        );
      }

      // Only the selected source contributes sector shapes. Other source sites
      // remain visible as point icons, including matched neighbours.
      const beamFilter = selectedSectorKey
        ? ["==", ["get", "sectorKey"], selectedSectorKey]
        : ["==", ["get", "siteId"], selectedSite];
      if (map.getLayer(LAYER_BEAMS_FILL)) map.setFilter(LAYER_BEAMS_FILL, beamFilter as any);
      if (map.getLayer(LAYER_BEAMS_OUTLINE)) map.setFilter(LAYER_BEAMS_OUTLINE, beamFilter as any);
      const beamColor = ["case", ["==", ["get", "siteId"], selectedSite], iconColor,
        ["in", ["get", "siteId"], ["literal", neighborIds]], neighborIconColor, ["get", "color"]];
      if (map.getLayer(LAYER_BEAMS_FILL)) {
        map.setPaintProperty(LAYER_BEAMS_FILL, "fill-color", beamColor as any);
        map.setPaintProperty(
          LAYER_BEAMS_FILL,
          "fill-opacity",
          selectedSectorKey
            ? [
                "case",
                ["==", ["get", "sectorKey"], selectedSectorKey],
                1,
                0.7,
              ]
            : [
                "case",
                ["==", ["get", "siteId"], selectedSite],
                1,
                0.7,
              ],
        );
      }
      if (map.getLayer(LAYER_BEAMS_OUTLINE)) {
        map.setPaintProperty(LAYER_BEAMS_OUTLINE, "line-color", beamColor as any);
        map.setPaintProperty(
          LAYER_BEAMS_OUTLINE,
          "line-opacity",
          selectedSectorKey
            ? [
                "case",
                ["==", ["get", "sectorKey"], selectedSectorKey],
                1.0,
                0.7,
              ]
            : [
                "case",
                ["==", ["get", "siteId"], selectedSite],
                1.0,
                0.7,
              ],
        );
        map.setPaintProperty(
          LAYER_BEAMS_OUTLINE,
          "line-width",
          selectedSectorKey
            ? [
                "case",
                ["==", ["get", "sectorKey"], selectedSectorKey],
                2.5,
                1.4,
              ]
            : [
                "case",
                ["==", ["get", "siteId"], selectedSite],
                2.2,
                1.4,
              ],
        );
      }

      if (selected) {
        const selectionSig = `${selectedSite}|${selectedSectorKey ?? ""}`;
        if (selectionSig !== prevSelectedSiteRef.current) {
          prevSelectedSiteRef.current = selectionSig;
          fitSiteAndNeighbors(selectedSite, selectedSectorKey);
        }

        if (popupRef.current) {
          popupRef.current.remove();
          popupRef.current = null;
        }
      }

      // Draw Voronoi cell polygons for selected site and its neighbors if voronoi method active
      if (calcMethod === "voronoi" && selectedSite) {
        const neighborLayerMap = new Map<string, number>();
        neighborLayerMap.set(selectedSite, 0);
        activeNeighbors.forEach((n) => {
          neighborLayerMap.set(n.to, n.layer || 1);
        });

        const srcCells = map.getSource(SRC_VORONOI_CELLS) as maplibregl.GeoJSONSource | undefined;
        const colorFor = (nid: string) => {
          if (nid === selectedSite) return iconColor;
          const layerNum = neighborLayerMap.get(nid) ?? 1;
          return LAYER_COLORS[(layerNum - 1) % LAYER_COLORS.length];
        };

        void engineCellsFor(sites, [...neighborLayerMap.keys()]).then(
          (engineFeatures) => {
            if (!srcCells || mapRef.current !== map) return;
            if (engineFeatures) {
              srcCells.setData(
                featureCollection(
                  engineFeatures.map((f) => {
                    const nid = String(f.properties?.siteId ?? "");
                    return {
                      ...f,
                      properties: {
                        siteId: nid,
                        layer: neighborLayerMap.get(nid) ?? 1,
                        color: colorFor(nid),
                      },
                    };
                  }),
                ),
              );
              return;
            }
            const pts = sites.map((s) => ({ x: s.lng, y: s.lat }));
            const siteIdxMap = new Map(sites.map((s, i) => [s.id, i]));
            const triangles = computeDelaunay(pts);
            const vIndex = buildVoronoiIndex(triangles, pts);
            const cellFeatures: GeoJSON.Feature[] = [];
            neighborLayerMap.forEach((layerNum, nid) => {
              const idx = siteIdxMap.get(nid);
              if (idx === undefined) return;
              const polyVertices = computeVoronoiCellPolygon(
                triangles,
                pts,
                idx,
                vIndex,
              );
              if (polyVertices.length < 3) return;
              const coordinates = [
                ...polyVertices.map((p) => [p.lng, p.lat]),
                [polyVertices[0].lng, polyVertices[0].lat],
              ];
              cellFeatures.push(
                turfPolygon([coordinates], {
                  siteId: nid,
                  layer: layerNum,
                  color: colorFor(nid),
                }),
              );
            });
            srcCells.setData(featureCollection(cellFeatures));
          },
        );
      }
    } catch (e) {
      console.warn("Could not apply selection to map:", e);
    }
  }, [
    iconColor,
    neighborIconColor,
    selectedSite,
    selectedSectorKey,
    sites,
    sitesById,
    calcMethod,
    getNeighborsForSelection,
    singleIconMode,
    voronoiLayers,
    showVoronoi,
    lineThickness,
    lineOpacity,
    lineColor,
    fitSiteAndNeighbors,
  ]);

  const showLabelsRef = useRef(showSiteLabels);
  showLabelsRef.current = showSiteLabels;
  const mapStyleRef = useRef(mapStyle);
  mapStyleRef.current = mapStyle;
  const showSectorLabelsRef = useRef(showSectorLabels);
  showSectorLabelsRef.current = showSectorLabels;

  const applyLabels = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      if (map.getLayer(LAYER_LABELS)) {
        if (selectedSite) {
          const neighborIds = getNeighborsForSelection(selectedSite, selectedSectorKey).map((n) => n.to);
          map.setFilter(
            LAYER_LABELS,
            neighborIds.length > 0
              ? ["in", ["get", "id"], ["literal", neighborIds]]
              : ["==", ["get", "id"], ""],
          );
          map.setLayoutProperty(LAYER_LABELS, "visibility", "visible");
        } else {
          map.setFilter(LAYER_LABELS, null);
          map.setLayoutProperty(
            LAYER_LABELS,
            "visibility",
            showLabelsRef.current && sites.length > 0 ? "visible" : "none",
          );
        }
      }
      if (map.getLayer(LAYER_SECTOR_LABELS)) {
        if (!showSectorLabelsRef.current || !beams || beams.length === 0) {
          map.setLayoutProperty(LAYER_SECTOR_LABELS, "visibility", "none");
        } else {
          map.setFilter(
            LAYER_SECTOR_LABELS,
            selectedSectorKey
              ? ["==", ["get", "sectorKey"], selectedSectorKey]
              : selectedSite
                ? ["==", ["get", "siteId"], selectedSite]
                : null,
          );
          map.setLayoutProperty(LAYER_SECTOR_LABELS, "visibility", "visible");
        }
      }
    } catch {
      // safe ignore
    }
  }, [sites.length, beams, selectedSite, selectedSectorKey, getNeighborsForSelection]);

  const applyOriginalGisData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource(SRC_ORIGINAL_GIS) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    if (!originalGisFeatures || !originalGisFeatures.features.length) {
      src.setData({ type: "FeatureCollection", features: [] });
      originalFitSigRef.current = null;
      return;
    }

    src.setData(originalGisFeatures);

    if (originalFitSigRef.current === originalGisFeatures) return;
    originalFitSigRef.current = originalGisFeatures;

    let minLon = Infinity,
      minLat = Infinity,
      maxLon = -Infinity,
      maxLat = -Infinity;
    const scanCoords = (c: unknown) => {
      if (!Array.isArray(c)) return;
      if (typeof c[0] === "number" && typeof c[1] === "number") {
        if (Number.isFinite(c[0]) && Number.isFinite(c[1])) {
          if (c[0] < minLon) minLon = c[0];
          if (c[1] < minLat) minLat = c[1];
          if (c[0] > maxLon) maxLon = c[0];
          if (c[1] > maxLat) maxLat = c[1];
        }
        return;
      }
      for (let i = 0; i < c.length; i++) scanCoords(c[i]);
    };
    for (let i = 0; i < originalGisFeatures.features.length; i++) {
      const g = originalGisFeatures.features[i].geometry;
      if (g && "coordinates" in g) scanCoords(g.coordinates);
    }
    if (isFinite(minLon) && isFinite(minLat)) {
      if (minLon === maxLon && minLat === maxLat) {
        map.flyTo({ center: [minLon, minLat], zoom: Math.max(map.getZoom(), 14), duration: 500 });
      } else {
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat],
          ],
          { padding: 60, maxZoom: 15, duration: 500 },
        );
      }
    }
  }, [originalGisFeatures]);

  const applyOriginalGisDataRef = useRef(applyOriginalGisData);
  applyOriginalGisDataRef.current = applyOriginalGisData;
  const applySitesDataRef = useRef(applySitesData);
  applySitesDataRef.current = applySitesData;
  const applySitesPaintAndCameraRef = useRef(applySitesPaintAndCamera);
  applySitesPaintAndCameraRef.current = applySitesPaintAndCamera;
  const applyConnectionsDataRef = useRef(applyConnectionsData);
  applyConnectionsDataRef.current = applyConnectionsData;
  const applyConnectionsPaintRef = useRef(applyConnectionsPaint);
  applyConnectionsPaintRef.current = applyConnectionsPaint;
  const applyVoronoiDataRef = useRef(applyVoronoiData);
  applyVoronoiDataRef.current = applyVoronoiData;
  const applyBeamDataRef = useRef(applyBeamData);
  applyBeamDataRef.current = applyBeamData;
  const applySelectionRef = useRef(applySelection);
  applySelectionRef.current = applySelection;
  const applyLabelsRef = useRef(applyLabels);
  applyLabelsRef.current = applyLabels;

  /* ----------------------------------------------------------------- init */
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const basemap = BASEMAP_BY_ID[mapStyle] ?? BASEMAP_BY_ID[DEFAULT_MAP_LAYER];
    const { clientWidth, clientHeight } = containerRef.current;
    const globeZoom = Math.max(0, Math.log2(Math.min(clientWidth, clientHeight) * 0.78 / (512 / Math.PI)));

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [114, -0.06],
      zoom: globeZoom,
      minZoom: 0,
      renderWorldCopies: false,
      attributionControl: false,
      style: {
        version: 8,
        projection: { type: "globe" },
        sky: {
          "sky-color": "#050811",
          "horizon-color": "#75b6f3",
          "fog-color": "#b4d3e8",
          "sky-horizon-blend": 0.5,
          "horizon-fog-blend": 0.6,
          "fog-ground-blend": 0.1,
          "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 5, 0],
        },
        glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
        sources: {
          [BASEMAP_SRC]: {
            type: "raster",
            tiles: [basemap.url],
            tileSize: basemap.tileSize,
            attribution: basemap.attribution,
            maxzoom: basemap.maxZoom,
          },
        },
        layers: [
          {
            id: BASEMAP_LAYER,
            type: "raster",
            source: BASEMAP_SRC,
          },
        ],
      },
    });

    map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "bottom-left");
    setCamera({ lng: 114, lat: -0.06, zoom: globeZoom, pitch: 0 });
    map.on("move", () => {
      const center = map.getCenter();
      setCamera({ lng: center.lng, lat: center.lat, zoom: map.getZoom(), pitch: map.getPitch() });
    });

    map.on("load", () => {
      // 0. Predefined imported GIS features (shown before Calculate & Draw)
      map.addSource(SRC_ORIGINAL_GIS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: LAYER_ORIGINAL_FILL,
        type: "fill",
        source: SRC_ORIGINAL_GIS,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-color": ["coalesce", ["get", "fillColor"], "#0ea5e9"],
          "fill-opacity": ["coalesce", ["get", "fillOpacity"], 0.55],
        },
      });
      map.addLayer({
        id: LAYER_ORIGINAL_LINE,
        type: "line",
        source: SRC_ORIGINAL_GIS,
        filter: ["in", ["geometry-type"], ["literal", ["LineString", "Polygon"]]],
        paint: {
          "line-color": ["coalesce", ["get", "lineColor"], "#ffffff"],
          "line-opacity": ["coalesce", ["get", "lineOpacity"], 1],
          "line-width": ["coalesce", ["get", "lineWidth"], 1.2],
        },
      });
      map.addLayer({
        id: LAYER_ORIGINAL_POINT,
        type: "circle",
        source: SRC_ORIGINAL_GIS,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-color": ["coalesce", ["get", "markerColor"], "#6366f1"],
          "circle-opacity": ["coalesce", ["get", "markerOpacity"], 1],
          "circle-radius": ["*", 4.5, ["coalesce", ["get", "markerScale"], 1]],
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1,
        },
      });
      map.addLayer({
        id: LAYER_ORIGINAL_LABEL,
        type: "symbol",
        source: SRC_ORIGINAL_GIS,
        filter: ["!=", ["coalesce", ["get", "label"], ""], ""],
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          "text-size": ["*", 11, ["coalesce", ["get", "labelScale"], 1]],
          "text-anchor": "left",
          "text-offset": [0.6, 0],
          "text-allow-overlap": false,
        },
        paint: {
          "text-color": ["coalesce", ["get", "labelColor"], "#ffffff"],
          "text-opacity": ["coalesce", ["get", "labelOpacity"], 1],
          "text-halo-color": "#000000",
          "text-halo-width": 1.2,
        },
      });

      // 1. Voronoi cells polygon layer (background)
      map.addSource(SRC_VORONOI_CELLS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        buffer: 0,
      });
      map.addLayer({
        id: LAYER_VORONOI_CELLS_FILL,
        type: "fill",
        source: SRC_VORONOI_CELLS,
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 0.2,
        },
      });
      map.addLayer({
        id: LAYER_VORONOI_CELLS_OUTLINE,
        type: "line",
        source: SRC_VORONOI_CELLS,
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "color"], "transparent"],
            "#10b981",
            ["get", "color"],
          ],
          "line-width": 2,
          "line-opacity": 0.8,
        },
      });

      // 1a. Unconnected background target sites (subtle layer beneath beams & connections)
      map.addSource(SRC_BG_TARGETS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        buffer: 64,
      });
      map.addLayer({
        id: LAYER_BG_TARGETS,
        type: "circle",
        source: SRC_BG_TARGETS,
        paint: {
          "circle-radius": Math.max(2, radius * 0.85),
          "circle-color": ["get", "color"],
          "circle-opacity": 0.8,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": Math.min(1.2, strokeWidth * 0.8),
          "circle-stroke-opacity": 0.8,
        },
      });

      // 1b. Sector beam polygons (background wedges under connections)
      map.addSource(SRC_BEAMS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: LAYER_BEAMS_FILL,
        type: "fill",
        source: SRC_BEAMS,
        paint: {
          "fill-color": ["get", "color"],
          "fill-opacity": 1,
        },
      });
      map.addLayer({
        id: LAYER_BEAMS_OUTLINE,
        type: "line",
        source: SRC_BEAMS,
        paint: {
          "line-color": ["get", "color"],
          "line-width": 1.5,
          "line-opacity": 1,
          "line-dasharray": [
            "case",
            ["get", "matched"],
            ["literal", [1, 0]],
            ["literal", [3, 2]],
          ],
        },
      });

      // 2. Connections layer (lines)
      map.addSource(SRC_CONNECTIONS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        buffer: 0,
        tolerance: 0.5,
      });
      map.addLayer({
        id: LAYER_CONNECTIONS,
        type: "line",
        source: SRC_CONNECTIONS,
        paint: {
          "line-color": lineColor,
          "line-width": lineThickness,
          "line-opacity": lineOpacity / 100,
        },
      });

      // Buffer symbols and circles across tile boundaries to prevent clipped markers.
      // 4. Sites layer (circles)
      map.addSource(SRC_SITES, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        buffer: 128,
      });
      map.addLayer({
        id: LAYER_SITES,
        type: "circle",
        source: SRC_SITES,
        paint: {
          "circle-radius": radius,
          "circle-color": ["get", "color"],
          "circle-opacity": 1,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.5,
        },
      });

      // Neighbor sites highlight ring layer (for related neighbors of selected site)
      map.addLayer({
        id: LAYER_SITES_NEIGHBORS,
        type: "circle",
        source: SRC_SITES,
        filter: ["==", ["get", "id"], ""],
        paint: {
          "circle-radius": radius * 1.5,
          "circle-color": "transparent",
          "circle-stroke-color": "#f59e0b",
          "circle-stroke-width": 2.5,
          "circle-stroke-opacity": 0.95,
        },
      });

      // Selected site highlight ring layer (hollow center point)
      map.addLayer({
        id: LAYER_SITES_SELECTED,
        type: "circle",
        source: SRC_SITES,
        filter: ["==", ["get", "id"], ""],
        paint: {
          "circle-radius": radius * 1.8,
          "circle-color": "transparent",
          "circle-stroke-color": "#10b981",
          "circle-stroke-width": 3.5,
        },
      });

      // 5. Labels layer
      map.addLayer({
        id: LAYER_LABELS,
        type: "symbol",
        source: SRC_SITES,
        layout: {
          "text-field": ["get", "id"],
          "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 16, 14],
          "text-anchor": "left",
          "text-offset": [0.55, 0],
          "text-allow-overlap": false,
          "text-ignore-placement": false,
          visibility: "none",
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#000000",
          "text-halo-width": 1.25,
          "text-halo-blur": 0.25,
        },
      });

      // 6. Selected source site prominent label layer (always visible, crisp white halo)
      map.addLayer({
        id: LAYER_SITES_SELECTED_LABEL,
        type: "symbol",
        source: SRC_SITES,
        filter: ["==", ["get", "id"], ""],
        layout: {
          "text-field": ["get", "id"],
          "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 16, 14],
          "text-anchor": "left",
          "text-offset": [0.7, 0],
          "text-allow-overlap": true,
          "text-ignore-placement": false,
          visibility: "visible",
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#000000",
          "text-halo-width": 1.25,
          "text-halo-blur": 0.25,
        },
      });
      // Reserve space for the selected label before placing other site labels.
      map.moveLayer(LAYER_SITES_SELECTED_LABEL, LAYER_LABELS);

      // 7. Sector / cell labels layer
      map.addSource(SRC_SECTOR_LABELS, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: LAYER_SECTOR_LABELS,
        type: "symbol",
        source: SRC_SECTOR_LABELS,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10, 10, 16, 12.5],
          "text-anchor": "center",
          "text-allow-overlap": false,
          "text-ignore-placement": false,
          visibility: "none",
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#000000",
          "text-halo-width": 1.25,
          "text-halo-blur": 0.25,
        },
      });

      // Unified map click handler: distinguishes direct clicks on site/source points
      // from clicks on individual sector beam wedges without double-firing.
      map.on("click", (e) => {
        const target = e.originalEvent?.target as HTMLElement | null;
        if (target && target.closest(".maplibregl-popup")) {
          return;
        }

        // 1. Check direct hit on a site/source point using a tight hit pad matching the rendered dot
        const sitePad = Math.max(4, Math.ceil(radiusRef.current) + 1);
        const siteBbox: [maplibregl.PointLike, maplibregl.PointLike] = [
          [e.point.x - sitePad, e.point.y - sitePad],
          [e.point.x + sitePad, e.point.y + sitePad],
        ];
        const siteLayers = [
          LAYER_SITES,
          LAYER_SITES_SELECTED,
          LAYER_SITES_NEIGHBORS,
        ].filter((id) => Boolean(map.getLayer(id)));

        const siteFeatures = siteLayers.length
          ? map.queryRenderedFeatures(siteBbox, { layers: siteLayers })
          : [];

        if (siteFeatures.length > 0) {
          // Pick the closest point feature to the click
          let bestId = "";
          let bestDistSq = Infinity;
          for (let i = 0; i < siteFeatures.length; i++) {
            const f = siteFeatures[i];
            const rawId = f.properties?.id ?? f.properties?.siteId;
            if (rawId === undefined || rawId === null) continue;
            const id = String(rawId).trim();
            if (!id) continue;
            if (f.geometry.type === "Point") {
              const projected = map.project(f.geometry.coordinates as [number, number]);
              const dx = projected.x - e.point.x;
              const dy = projected.y - e.point.y;
              const dSq = dx * dx + dy * dy;
              if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestId = id;
              }
            } else if (!bestId) {
              bestId = id;
            }
          }

          if (bestId) {
            if (selectedSiteRef.current === bestId && !selectedSectorKeyRef.current) {
              onSiteClickRef.current(null, null);
            } else {
              setDrawerOpenRef.current(true);
              onSiteClickRef.current(bestId, null);
            }
            return;
          }
        }

        // 2. Check if a sector beam polygon or outline was clicked
        const beamLayers = [LAYER_BEAMS_FILL, LAYER_BEAMS_OUTLINE].filter((id) =>
          Boolean(map.getLayer(id)),
        );
        if (beamLayers.length > 0) {
          let beamFeatures = map.queryRenderedFeatures(e.point, { layers: beamLayers });
          if (!beamFeatures.length) {
            const beamBbox: [maplibregl.PointLike, maplibregl.PointLike] = [
              [e.point.x - 3, e.point.y - 3],
              [e.point.x + 3, e.point.y + 3],
            ];
            beamFeatures = map.queryRenderedFeatures(beamBbox, { layers: beamLayers });
          }

          if (beamFeatures.length > 0) {
            // Collect unique overlapping sectors at the click point
            const uniqueBeams: { siteId: string; sectorKey: string }[] = [];
            const seenKeys = new Set<string>();
            for (let i = 0; i < beamFeatures.length; i++) {
              const props = beamFeatures[i].properties;
              const rawSiteId = props?.siteId ?? props?.id;
              if (rawSiteId === undefined || rawSiteId === null) continue;
              const siteId = String(rawSiteId).trim();
              if (!siteId) continue;
              const rawKey = props?.sectorKey;
              const sectorKey =
                rawKey !== undefined && rawKey !== null && String(rawKey).trim() !== ""
                  ? String(rawKey).trim()
                  : siteId;
              if (seenKeys.has(sectorKey)) continue;
              seenKeys.add(sectorKey);
              uniqueBeams.push({ siteId, sectorKey });
            }

            if (uniqueBeams.length > 0) {
              const curKey = selectedSectorKeyRef.current;
              const curIdx = curKey
                ? uniqueBeams.findIndex((b) => b.sectorKey === curKey)
                : -1;
              if (curIdx >= 0 && uniqueBeams.length === 1) {
                onSiteClickRef.current(null, null);
              } else {
                const pick =
                  curIdx >= 0
                    ? uniqueBeams[(curIdx + 1) % uniqueBeams.length]
                    : uniqueBeams[0];
                setDrawerOpenRef.current(true);
                onSiteClickRef.current(pick.siteId, pick.sectorKey);
              }
              return;
            }
          }
        }

        // 3. Check background unconnected target site hit (after foreground sites & sector beams)
        if (map.getLayer(LAYER_BG_TARGETS)) {
          const bgFeatures = map.queryRenderedFeatures(siteBbox, {
            layers: [LAYER_BG_TARGETS],
          });
          if (bgFeatures.length > 0) {
            const rawId = bgFeatures[0].properties?.id;
            const bgId = rawId !== undefined && rawId !== null ? String(rawId).trim() : "";
            if (bgId) {
              setDrawerOpenRef.current(true);
              onSiteClickRef.current(bgId, null);
              return;
            }
          }
        }

        // 4. Check imported GIS preview layers (shown before Calculate & Draw)
        const origLayers = [
          LAYER_ORIGINAL_POINT,
          LAYER_ORIGINAL_FILL,
          LAYER_ORIGINAL_LINE,
        ].filter((id) => Boolean(map.getLayer(id)));
        if (origLayers.length > 0) {
          const origHits = map.queryRenderedFeatures(siteBbox, { layers: origLayers });
          if (origHits.length > 0) {
            // Prefer direct Point hits over Polygons/Lines, and cycle overlapping features
            const pointHits = origHits.filter((f) => f.layer.id === LAYER_ORIGINAL_POINT);
            const pool = pointHits.length > 0 ? pointHits : origHits;
            const unique: {
              name: string;
              kind: string;
              color: string;
              rowIndex: number;
              ownEntriesJson: string;
              sectorGroupsJson: string;
            }[] = [];
            const seenRow = new Set<number>();
            for (const f of pool) {
              const p = f.properties ?? {};
              const rowIndex = Number(p.rowIndex);
              if (!Number.isFinite(rowIndex) || seenRow.has(rowIndex)) continue;
              seenRow.add(rowIndex);
              const name = String(p.name ?? p.siteName ?? `Feature ${rowIndex + 1}`);
              const kind = String(p.kind ?? "Feature");
              const color = String(
                f.layer.id === LAYER_ORIGINAL_POINT
                  ? (p.markerColor ?? "#6366f1")
                  : (p.fillColor ?? p.lineColor ?? "#0ea5e9"),
              );
              const ownEntriesJson = typeof p.ownEntriesJson === "string" ? p.ownEntriesJson : "";
              const sectorGroupsJson = typeof p.sectorGroupsJson === "string" ? p.sectorGroupsJson : "";
              unique.push({ name, kind, color, rowIndex, ownEntriesJson, sectorGroupsJson });
            }
            if (unique.length > 0) {
              const curRow = selectedGisFeatureRef.current?.rowIndex;
              const curIdx = curRow !== undefined ? unique.findIndex((u) => u.rowIndex === curRow) : -1;
              const pick =
                curIdx >= 0 && unique.length > 1
                  ? unique[(curIdx + 1) % unique.length]
                  : unique[0];
              let entries: [string, string][] = [];
              if (pick.ownEntriesJson) {
                try {
                  const parsed = JSON.parse(pick.ownEntriesJson);
                  if (Array.isArray(parsed)) entries = parsed as [string, string][];
                } catch {
                  // fallback below
                }
              }
              let sectorGroups: {
                title: string;
                neighbors: { rank: string; name: string; dist: string }[];
              }[] = [];
              if (pick.sectorGroupsJson) {
                try {
                  const parsed = JSON.parse(pick.sectorGroupsJson);
                  if (Array.isArray(parsed)) sectorGroups = parsed;
                } catch {
                  // ignore
                }
              }
              if (!entries.length && !sectorGroups.length) {
                const row = originalGisRowsRef.current?.[pick.rowIndex] ?? {};
                entries = Object.entries(row)
                  .filter(([, v]) => v !== undefined && v !== null && v !== "")
                  .map(([k, v]) => [k, String(v)]);
              }
              setSelectedGisFeature({
                name: pick.name,
                kind: pick.kind,
                color: pick.color,
                rowIndex: pick.rowIndex,
                entries,
                sectorGroups,
              });
              return;
            }
          }
        }

        // 5. Keep drawer open if user clicked the selected site's label
        if (map.getLayer(LAYER_SITES_SELECTED_LABEL)) {
          const labelHits = map.queryRenderedFeatures(e.point, {
            layers: [LAYER_SITES_SELECTED_LABEL],
          });
          if (labelHits.length > 0) {
            setDrawerOpenRef.current(true);
            return;
          }
        }

        // Clicked empty background outside any site or sector beam -> unselect
        if (selectedGisFeatureRef.current) {
          setSelectedGisFeature(null);
        }
        if (selectedSiteRef.current) {
          onSiteClickRef.current(null, null);
        }
      });

      const interactiveSiteLayers = [
        LAYER_ORIGINAL_POINT,
        LAYER_ORIGINAL_FILL,
        LAYER_ORIGINAL_LINE,
        LAYER_BG_TARGETS,
        LAYER_SITES,
        LAYER_SITES_SELECTED,
        LAYER_SITES_NEIGHBORS,
        LAYER_SITES_SELECTED_LABEL,
        LAYER_BEAMS_FILL,
        LAYER_BEAMS_OUTLINE,
      ];
      interactiveSiteLayers.forEach((layerId) => {
        if (map.getLayer(layerId)) {
          map.on("mouseenter", layerId, () => {
            map.getCanvas().style.cursor = "pointer";
          });
          map.on("mouseleave", layerId, () => {
            map.getCanvas().style.cursor = "";
          });
        }
      });

      // Synchronously populate initial data, paint, selection and camera
      applyOriginalGisDataRef.current();
      applySitesDataRef.current();
      applyConnectionsDataRef.current();
      applyBeamDataRef.current();
      applySitesPaintAndCameraRef.current();
      applyConnectionsPaintRef.current();
      applyVoronoiDataRef.current();
      applySelectionRef.current();
      applyLabelsRef.current();
    });

    map.on("moveend", () => {
      applySitesDataRef.current();
      applyConnectionsDataRef.current();
      applyBeamDataRef.current();
    });
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current!);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* -------------------------------------------------- sidebar resize */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = setTimeout(() => map.resize(), 320);
    return () => clearTimeout(t);
  }, [sidebarOpen]);

  /* ---------------------------------------------------------- basemap */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const applyBaseMap = () => {
      const cfg = BASEMAP_BY_ID[mapStyleRef.current] ?? BASEMAP_BY_ID[DEFAULT_MAP_LAYER];
  
      const src = map.getSource(BASEMAP_SRC) as
        | maplibregl.RasterTileSource
        | undefined;
      if (!src) return;
  
      map.removeLayer(BASEMAP_LAYER);
      map.removeSource(BASEMAP_SRC);
  
      map.addSource(BASEMAP_SRC, {
        type: "raster",
        tiles: [cfg.url],
        tileSize: cfg.tileSize,
        attribution: cfg.attribution,
        maxzoom: cfg.maxZoom,
      });
      map.addLayer(
        {
          id: BASEMAP_LAYER,
          type: "raster",
          source: BASEMAP_SRC,
        },
        LAYER_ORIGINAL_FILL,
      );
    };
    if (map.getLayer(LAYER_SITES)) applyBaseMap();
    else map.once("load", applyBaseMap);
    return () => { map.off("load", applyBaseMap); };
  }, [mapStyle]);

  /* ------------------------------------------------ original GIS preview */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource(SRC_ORIGINAL_GIS)) {
      applyOriginalGisData();
    } else {
      map.once("load", applyOriginalGisData);
    }
  }, [applyOriginalGisData]);

  /* ----------------------------------------------------------- sites data */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource(SRC_SITES)) {
      applySitesData();
    } else {
      map.once("load", applySitesData);
    }
  }, [applySitesData]);

  /* --------------------------------------------------- sites paint + camera */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer(LAYER_SITES)) {
      applySitesPaintAndCamera();
    } else {
      map.once("load", applySitesPaintAndCamera);
    }
  }, [applySitesPaintAndCamera]);

  /* ----------------------------------------------------- connections data */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource(SRC_CONNECTIONS)) {
      applyConnectionsData();
    } else {
      map.once("load", applyConnectionsData);
    }
  }, [applyConnectionsData]);

  /* ------------------------------------------------- connections paint only */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer(LAYER_CONNECTIONS)) {
      applyConnectionsPaint();
    } else {
      map.once("load", applyConnectionsPaint);
    }
  }, [applyConnectionsPaint]);

  /* ---------------------------------------------------- voronoi polygons data */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource(SRC_VORONOI_CELLS)) {
      applyVoronoiData();
    } else {
      map.once("load", applyVoronoiData);
    }
  }, [applyVoronoiData]);

  /* ---------------------------------------------------------- beam polygons */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getSource(SRC_BEAMS)) {
      applyBeamData();
    } else {
      map.once("load", applyBeamData);
    }
  }, [applyBeamData]);

  /* ------------------------------------------- selection & cell highlight */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer(LAYER_SITES)) {
      applySelection();
    } else {
      map.once("load", applySelection);
    }
  }, [applySelection]);

  /* ----------------------------------------------------------- labels */
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer(LAYER_LABELS)) {
      applyLabels();
    } else {
      map.once("load", applyLabels);
    }
  }, [applyLabels, showSiteLabels, showSectorLabels]);

  const showDetailsDrawer = Boolean((drawerOpen && displaySiteObj) || selectedGisFeature);

  return (
    <div className={`earth-map-layout${showDetailsDrawer ? " has-details" : ""}`}>
      <div className="earth-map">
      <canvas ref={starsRef} className="earth-stars" aria-hidden="true" />
      <div ref={containerRef} id="map" style={{ width: "100%", height: "100%" }} />
      <div className="earth-map-status" aria-label="Map position">
        <span>{formatCoordinate(camera.lat, "latitude")}</span>
        <span>{formatCoordinate(camera.lng, "longitude")}</span>
        <span>Zoom {camera.zoom.toFixed(1)}</span>
        <span>Tilt {camera.pitch.toFixed(0)}°</span>
      </div>

      {/* Floating Re-Open Button when drawer is closed and a site is selected */}
      {selectedSite && !drawerOpen && (
        <button
          onClick={() => setDrawerOpen(true)}
          className="site-details-reopen-btn"
          title="Open site details drawer"
          type="button"
        >
          <span
            className="dot"
            style={{
              background:
                !singleIconMode && displaySiteObj?.isTarget && !displaySiteObj?.isSource
                  ? "#ef4444"
                  : "#13a38f",
            }}
          />
          <strong>{selectedSite}</strong>
          {selectedSectorData && selectedSiteSectors.length > 1 && (
            <span style={{ fontSize: 11, color: "#0f766e", fontWeight: 600 }}>
              {sectorShortLabel(selectedSectorData, 0)}
            </span>
          )}
          {selectedNeighbors.length > 0 && (
            <span style={{ fontSize: 11, color: "#64748b", fontWeight: 500, margin: "0 2px" }}>
              {`${selectedNeighbors.length} neighbor${selectedNeighbors.length !== 1 ? "s" : ""} in beam`}
            </span>
          )}
          <span className="badge">Details &rarr;</span>
          <span
            onClick={(e) => {
              e.stopPropagation();
              onSiteClickRef.current(null, null);
            }}
            title="Deselect"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 18,
              height: 18,
              borderRadius: "50%",
              marginLeft: 4,
              cursor: "pointer",
              color: "#94a3b8",
              fontSize: 14,
              lineHeight: 1,
            }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#f1f5f9")}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = "transparent")}
          >
            &times;
          </span>
        </button>
      )}

      </div>

      {/* Slide-out Imported GIS Feature Details Drawer (before Calculate & Draw) */}
      {!displaySiteObj && selectedGisFeature && (
        <aside
          className="site-details-drawer"
          aria-labelledby="gis-details-title"
          onKeyDown={(event) => {
            if (event.key === "Escape") setSelectedGisFeature(null);
          }}
        >
          <div className="site-details-header">
            <div className="site-details-title-wrap">
              <span
                className="site-details-dot"
                style={{ background: selectedGisFeature.color }}
              />
              <div className="site-details-identity">
                <h3 id="gis-details-title" className="site-details-title">
                  {selectedGisFeature.name}
                </h3>
              </div>
            </div>
            <button
              onClick={() => setSelectedGisFeature(null)}
              className="site-details-close-btn"
              title="Close drawer"
              aria-label="Close drawer"
              type="button"
            >
              &times;
            </button>
          </div>
          <div className="site-details-body">
            {(() => {
              const attrEntries = selectedGisFeature.entries.filter(
                ([k]) => !/^\d+\.\s+/.test(k.trim()),
              );
              const neighborEntries = selectedGisFeature.entries.filter(([k]) =>
                /^\d+\.\s+/.test(k.trim()),
              );
              return (
                <>
                  {attrEntries.length > 0 && (
                    <div className="site-details-section">
                      <div className="site-details-section-title">
                        {selectedGisFeature.kind} Attributes
                      </div>
                      <dl className="site-details-grid">
                        {attrEntries.map(([col, val], idx) => (
                          <div key={`${col}-${idx}`} className="site-details-field">
                            <dt className="site-details-field-k">{col}</dt>
                            <dd className="site-details-field-v">{val}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                  {selectedGisFeature.sectorGroups.length > 0 && (
                    <div className="site-details-section">
                      <div className="site-details-section-title">
                        Sectors &amp; Nearest Sites ({selectedGisFeature.sectorGroups.length})
                      </div>
                      <div className="site-details-sector-groups">
                        {selectedGisFeature.sectorGroups.map((group, gIdx) => {
                          const cleanTitle = group.title.replace(/\s*\(\d+\)\s*$/, "");
                          return (
                            <div key={`${group.title}-${gIdx}`} className="site-details-sector-group">
                              <div className="site-details-sector-header" style={{ cursor: "default" }}>
                                <span className="site-details-sector-header-name">{cleanTitle}</span>
                                <span className="site-details-sector-header-meta">
                                  {group.neighbors.length}
                                </span>
                              </div>
                              <div className="site-details-neighbor-list">
                                {group.neighbors.map((n, nIdx) => (
                                  <div
                                    key={`${n.name}-${nIdx}`}
                                    className="site-details-neighbor-row"
                                    style={{ cursor: "default" }}
                                  >
                                    <span className="site-details-neighbor-name">
                                      <span className="site-details-neighbor-rank">{n.rank}</span>
                                      <strong className="site-details-neighbor-id">{n.name}</strong>
                                    </span>
                                    <span className="site-details-neighbor-dist">{n.dist}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {neighborEntries.length > 0 && (
                    <div className="site-details-section">
                      <div className="site-details-section-title">
                        Nearest Sites ({neighborEntries.length})
                      </div>
                      <div className="site-details-neighbor-list">
                        {neighborEntries.map(([col, val], idx) => {
                          const m = col.match(/^(\d+)\.\s+(.+)$/);
                          return (
                            <div
                              key={`${col}-${idx}`}
                              className="site-details-neighbor-row"
                              style={{ cursor: "default" }}
                            >
                              <span className="site-details-neighbor-name">
                                {m && <span className="site-details-neighbor-rank">{m[1]}</span>}
                                <strong className="site-details-neighbor-id">{m ? m[2] : col}</strong>
                              </span>
                              <span className="site-details-neighbor-dist">{val}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </aside>
      )}

      {/* Slide-out Site Details Drawer */}
      {drawerOpen && displaySiteObj && (
        <aside className="site-details-drawer" aria-labelledby="site-details-title" onKeyDown={(event) => {
          if (event.key === "Escape") setDrawerOpen(false);
        }}>
          <div className="site-details-header">
            <div className="site-details-title-wrap">
              <span
                className="site-details-dot"
                style={{
                  background:
                    !singleIconMode && displaySiteObj.isTarget && !displaySiteObj.isSource
                      ? "#ef4444"
                      : "#13a38f",
                }}
              />
              <div className="site-details-identity">
                <h3 id="site-details-title" className="site-details-title">
                  {selectedSectorKey && selectedSectorData
                    ? sectorDisplayName(selectedSectorData, 0)
                    : displaySiteObj.id}
                </h3>
              </div>
            </div>
            <button
              onClick={() => setDrawerOpen(false)}
              className="site-details-close-btn"
              title="Close drawer"
              aria-label="Close drawer"
              type="button"
            >
              &times;
            </button>
          </div>

          <div className="site-details-body">
            {/* Mapped Fields / Attributes — hidden on multi-sector site marker clicks */}
            {displaySiteObj.originalData &&
              drawerCols.length > 0 &&
              (Boolean(selectedSectorKey) || selectedSiteSectorGroups.length === 0) && (
              <div className="site-details-section">
                <div className="site-details-section-title">
                  {selectedSectorKey ? "Sector Attributes" : "Site Attributes"}
                </div>
                <dl className="site-details-grid">
                  {drawerCols.map((col: string) => {
                    const val = displaySiteObj.originalData?.[col];
                    if (val === undefined || val === null || val === "") return null;
                    return (
                      <div key={col} className="site-details-field">
                        <dt className="site-details-field-k">{col}</dt>
                        <dd className="site-details-field-v">
                          {String(val)}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            )}

            {/* Multi-sector site view: group by unique sector direction so stacked bands don't repeat */}
            {selectedSite && !selectedSectorKey && selectedSiteSectorGroups.length > 0 && calcMethod !== "voronoi" ? (
              <div className="site-details-section">
                <div className="site-details-section-title">
                  Sectors &amp; Nearest Sites ({selectedSiteSectorGroups.length})
                </div>
                <div className="site-details-sector-groups">
                  {selectedSiteSectorGroups.map((group) => {
                    const secNeighbors = group.neighbors;
                    const title = formatSectorGroupTitle(group.cellNames, group.azimuth);
                    return (
                      <div key={group.groupKey} className="site-details-sector-group">
                        <button
                          type="button"
                          className="site-details-sector-header"
                          onClick={() => onSiteClick(selectedSite, group.representativeKey)}
                          title={`Select sector ${title}`}
                        >
                          <span className="site-details-sector-header-name">{title}</span>
                          <span className="site-details-sector-header-meta">
                            {group.beamwidth}° · {secNeighbors.length}
                          </span>
                        </button>
                        {secNeighbors.length === 0 ? (
                          <div className="site-details-empty">No sites in beam.</div>
                        ) : (
                          <div className="site-details-neighbor-list">
                            {secNeighbors.map((n: NeighborResult, nIdx: number) => (
                              <button
                                type="button"
                                key={`${group.groupKey}-${n.to}`}
                                className="site-details-neighbor-row"
                                onClick={() => onSiteClick(n.to, null)}
                                title={`Click to inspect ${n.to}`}
                              >
                                <span className="site-details-neighbor-name">
                                  <span className="site-details-neighbor-rank">{nIdx + 1}</span>
                                  <strong className="site-details-neighbor-id">{n.to}</strong>
                                </span>
                                <span className="site-details-neighbor-dist">
                                  {(n.dist || 0).toFixed(3)} {distanceUnit}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Single sector or target site view */
              <div className="site-details-section">
                <div className="site-details-section-title">
                  {calcMethod === "voronoi"
                      ? `Voronoi Neighbors (${voronoiLayers} Layer${voronoiLayers > 1 ? "s" : ""})`
                      : `Nearest sites in ${displaySiteObj.beamwidth ?? beamWidth}° beam (${selectedNeighbors.length})`}
                </div>

                {selectedNeighbors.length === 0 ? (
                  <div className="site-details-empty">No neighbors calculated for this site.</div>
                ) : calcMethod === "voronoi" ? (
                  // Grouped by layer
                  <div className="site-details-layer-groups">
                    {layerNumbers.map((layerNum: number) => {
                      const layerColor = LAYER_COLORS[(layerNum - 1) % LAYER_COLORS.length];
                      const group = selectedNeighbors.filter((n: NeighborResult) => (n.layer || 1) === layerNum);
                      return (
                        <div key={layerNum} className="site-details-layer-group">
                          <div
                            className="site-details-layer-badge"
                            style={{
                              borderColor: layerColor,
                              color: layerColor,
                              backgroundColor: `${layerColor}18`,
                            }}
                          >
                            Layer {layerNum} &middot; {group.length} site{group.length > 1 ? "s" : ""}
                          </div>
                          <div className="site-details-neighbor-list">
                            {group.map((n: NeighborResult) => (
                              <button
                                type="button"
                                key={n.to}
                                className="site-details-neighbor-row"
                                onClick={() => onSiteClick(n.to, null)}
                                title={`Click to inspect ${n.to}`}
                              >
                                <strong className="site-details-neighbor-id">{n.to}</strong>
                                <span className="site-details-neighbor-dist">
                                  {(n.dist || 0).toFixed(3)} {distanceUnit}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  // Standard list
                  <div className="site-details-neighbor-list">
                    {selectedNeighbors.map((n: NeighborResult, idx: number) => (
                      <button
                        type="button"
                        key={n.to}
                        className="site-details-neighbor-row"
                        onClick={() => onSiteClick(n.to, null)}
                        title={`Click to inspect ${n.to}`}
                      >
                        <span className="site-details-neighbor-name">
                          <span className="site-details-neighbor-rank">{idx + 1}</span>
                          <strong className="site-details-neighbor-id">{n.to}</strong>
                        </span>
                        <span className="site-details-neighbor-dist">
                          {(n.dist || 0).toFixed(3)} {distanceUnit}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

export default memo(MapView);
