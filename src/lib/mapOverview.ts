import type { Site } from "@/types";

/** Keep dense overviews readable; selected sites and their neighbors always survive. */
export function overviewSites(sites: Site[], zoom: number, priorityIds: Set<string>, spacingOverride?: number, bounds?: { west: number; east: number; south: number; north: number }): Site[] {
  const valid = sites.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180 && (!bounds || priorityIds.has(s.id) || (s.lat >= bounds.south && s.lat <= bounds.north && [s.lng - 360, s.lng, s.lng + 360].some(lng => lng >= bounds.west && lng <= bounds.east))));
  if (sites.length < (spacingOverride ? 300 : 2000)) return valid;
  const world = 512 * 2 ** Math.max(0, zoom);
  const spacing = spacingOverride ?? 24;
  const cells = new Map<string, Site>();
  const pinned: Site[] = [];
  const rank = (s: Site) => (s.isSource ? 2 : s.isNeighbor ? 1 : 0);
  for (const site of valid) {
    if (priorityIds.has(site.id)) { pinned.push(site); continue; }
    const lat = Math.max(-85.051129, Math.min(85.051129, site.lat)) * Math.PI / 180;
    const x = (site.lng + 180) / 360 * world;
    const y = (1 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / Math.PI) / 2 * world;
    const key = `${Math.floor(x / spacing)}:${Math.floor(y / spacing)}`;
    const previous = cells.get(key);
    // Source sites and matched neighbors always win over background targets.
    if (!previous || rank(site) > rank(previous)) cells.set(key, site);
  }
  return [...cells.values(), ...pinned];
}
