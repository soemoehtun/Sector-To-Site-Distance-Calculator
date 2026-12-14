import type { Dataset, Row } from "@/types";

export const SAMPLE_SECTOR_COLUMNS = [
  "SiteName",
  "CellName",
  "Latitude",
  "Longitude",
  "Azimuth",
  "Township",
];

export const SAMPLE_TARGET_COLUMNS = [
  "SiteName",
  "Latitude",
  "Longitude",
  "Township",
];

function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function generateSiteCoords(count: number, seed: number) {
  const rand = seededRandom(seed);
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const baseLat = 16.78;
  const baseLng = 96.04;
  const latStep = 0.24 / Math.max(1, rows - 1);
  const lngStep = 0.28 / Math.max(1, cols - 1);

  return Array.from({ length: count }, (_, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const lat = Number((baseLat + r * latStep + (rand() - 0.5) * latStep * 0.55).toFixed(6));
    const lng = Number((baseLng + c * lngStep + (rand() - 0.5) * lngStep * 0.55).toFixed(6));
    const zone = `Test_Zone_${String((idx % 10) + 1).padStart(2, "0")}`;
    const baseAz = Math.floor(rand() * 40);
    return { idx, lat, lng, zone, baseAz };
  });
}

export function createAllSitesSampleDataset(): Dataset {
  const sites = generateSiteCoords(100, 20261211);
  const rows: Row[] = [];
  for (const s of sites) {
    const siteName = `TEST_${String(s.idx + 1).padStart(4, "0")}`;
    for (let sector = 0; sector < 3; sector++) {
      const azimuth = (s.baseAz + sector * 120) % 360;
      rows.push({
        SiteName: siteName,
        CellName: `${siteName}_S${sector + 1}`,
        Latitude: s.lat,
        Longitude: s.lng,
        Azimuth: azimuth,
        Township: s.zone,
      });
    }
  }
  return {
    fileName: "sample_100_sites_300_sectors.csv",
    columns: SAMPLE_SECTOR_COLUMNS,
    rows,
  };
}

export function createPairwiseSampleDatasets(): { source: Dataset; target: Dataset } {
  const all = generateSiteCoords(100, 20261212);
  const sourceRows: Row[] = [];
  for (const [index, s] of [all[44], all[55], all[64]].entries()) {
    const siteName = `SOURCE_${String(index + 1).padStart(4, "0")}`;
    for (let sector = 0; sector < 3; sector++) {
      const azimuth = (s.baseAz + sector * 120) % 360;
      sourceRows.push({
        SiteName: siteName,
        CellName: `${siteName}_S${sector + 1}`,
        Latitude: s.lat,
        Longitude: s.lng,
        Azimuth: azimuth,
        Township: s.zone,
      });
    }
  }
  const targetRows: Row[] = all.map((s, i) => ({
    SiteName: `NEIGHBOUR_${String(i + 1).padStart(4, "0")}`,
    Latitude: s.lat,
    Longitude: s.lng,
    Township: s.zone,
  }));

  return {
    source: {
      fileName: "sample_3_source_sites_9_sectors.csv",
      columns: SAMPLE_SECTOR_COLUMNS,
      rows: sourceRows,
    },
    target: {
      fileName: "sample_100_neighbour_sites.csv",
      columns: SAMPLE_TARGET_COLUMNS,
      rows: targetRows,
    },
  };
}
