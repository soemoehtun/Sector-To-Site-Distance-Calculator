import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
const dir = path.resolve('node_modules/.cache/kmz-folders');
await mkdir(dir, { recursive: true });
await build({ stdin: { contents: 'export { exportKmzFile } from "./src/lib/export"; export { createAllSitesSampleDataset, createPairwiseSampleDatasets } from "./src/lib/sampleData"; export { savedFile } from "./tools/shims/file-saver"; export { restoreLegacyCalculation, validateSavedCalculation, restoredDataset } from "./src/lib/kmzRestore";', resolveDir: process.cwd() }, outfile: path.join(dir, 'exports.mjs'), bundle: true, platform: 'node', format: 'esm', alias: { 'file-saver': path.resolve('tools/shims/file-saver.ts') } });
globalThis.document = { createElement() { return { getContext() { return { beginPath() {}, arc() {}, fill() {}, stroke() {} }; }, toDataURL() { return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='; } }; } };
globalThis.DOMParser = DOMParser;
const api = await import(pathToFileURL(path.join(dir, 'exports.mjs')));
const sample = api.createPairwiseSampleDatasets();
assert.equal(new Set(sample.source.rows.map(r => r.SiteName)).size, 3);
assert.equal(sample.source.rows.length, 9);
assert.equal(sample.target.rows.length, 100);
assert.equal(api.createAllSitesSampleDataset().rows.length, 300);
const a = { id: 'SOURCE_1', sectorKey: 'a', lat: 16.9, lng: 96.1, isSource: true, azimuth: 0, beamwidth: 65, originalData: { SiteName: 'SOURCE_1', CellName: 'CELL_A<&', Note: 'safe ]]> text' }, neighbors: [{ to: 'NORTH', dist: 1, layer: 1 }] };
const b = { ...a, sectorKey: 'b', azimuth: 180, originalData: { CellName: 'CELL_B' }, neighbors: [{ to: 'SOUTH', dist: 2, layer: 2 }] };
const c = { ...a, id: 'SOURCE_2', sectorKey: 'c', originalData: { CellName: 'CELL_C' }, neighbors: [] };
const sites = [a, c, { id: 'NORTH', lat: 17, lng: 96.1, isSource: true, isTarget: true }, { id: 'SOUTH', lat: 16.8, lng: 96.2, isTarget: true }];
const ring = [[96,16],[97,16],[97,17],[96,16]];
const base = { sourceIcon: { url: 'VECTOR_CIRCLE', color: '#22c55e', scale: 0.5, opacity: 1 }, neighborIcon: { url: 'VECTOR_CIRCLE', color: '#ef4444', scale: 0.5, opacity: 1 }, allSites: sites, sitesWithNeighbors: [a,b,c], connections: [{ from: a.id, fromKey: 'a', to: 'NORTH', distance: 1 }, { from: a.id, fromKey: 'b', to: 'SOUTH', distance: 2 }], lineColor: '#ef4444', lineThickness: 3, lineOpacity: 40, showVoronoi: true, distanceUnit: 'km', voronoiLayers: 2, nNeighbors: 3, popupColumns: new Set(['CellName','Note']), popupColumnsTarget: new Set(), hasTarget: true, beams: [a,b].map(s => ({ type: 'Feature', properties: { siteId: s.id, sectorKey: s.sectorKey, azimuth: s.azimuth, beamWidth: 65, color: '#22c55e', radiusKm: 1 }, geometry: { type: 'Polygon', coordinates: [ring] } })), voronoiPolygons: sites.map(s => ({ type: 'Feature', properties: { siteId: s.id, color: '#8b5cf6' }, geometry: { type: 'Polygon', coordinates: [ring] } })) };
base.beams.push({ ...base.beams[0], properties: { ...base.beams[0].properties, siteId: 'NORTH', sectorKey: 'north-sector' } });
const children = (el, tag) => [...Array.from(el.childNodes)].filter(n => n.nodeType === 1 && (!tag || n.tagName === tag));
const title = el => children(el, 'name')[0]?.textContent;
const folder = (el, name) => children(el, 'Folder').find(n => title(n) === name);
async function exported(method) {
  await api.exportKmzFile({ ...base, calcMethod: method });
  const saved = api.savedFile();
  const zip = await JSZip.loadAsync(await saved.blob.arrayBuffer());
  assert.ok(zip.file('files/circle.png'));
  assert.ok(zip.file('files/source-22c55e.png'));
  assert.ok(zip.file('files/neighbour-ef4444.png'));
  const savedResult = api.validateSavedCalculation(JSON.parse(await zip.file('files/calculation.json').async('string')));
  assert.deepEqual(savedResult.results.sitesWithNeighbors, base.sitesWithNeighbors);
  assert.deepEqual(savedResult.results.connections, base.connections);
  assert.deepEqual(savedResult.beams, base.beams);
  const corrupt = structuredClone(savedResult);
  corrupt.results.allSites[0].lat = 1000;
  assert.throws(() => api.validateSavedCalculation(corrupt), /invalid/);
  const text = await zip.file('doc.kml').async('string');
  if (method === 'sector') {
    const legacy = api.restoreLegacyCalculation(text);
    assert.equal(legacy.results.sitesWithNeighbors.length, 3);
    assert.equal(legacy.results.connections.length, 2);
    assert.equal(legacy.beams.length, 2);
    assert.equal(legacy.results.sitesWithNeighbors[0].neighbors[0].to, 'NORTH');
  }
  const doc = new DOMParser({ onError: level => { throw Error(level); } }).parseFromString(text, 'text/xml');
  return doc.documentElement.getElementsByTagName('Document')[0];
}
for (const method of ['sector','brute']) {
  const doc = await exported(method);
  const root = folder(doc, method === 'sector' ? 'Sector To Site' : 'Brute Force');
  assert.equal(children(doc,'Folder').length, 2, 'One overview plus one network root');
  assert.equal(title(children(doc,'Folder')[1]), 'Site and Sector', 'Overview appears below the network folder');
  const overview = folder(doc, 'Site and Sector');
  assert.equal(folder(overview, 'Sites').getElementsByTagName('Point').length, 4);
  assert.equal(folder(overview, 'Sectors'), undefined, 'Remove the overview Sectors folder');
  assert.equal(overview.getElementsByTagName('Polygon').length, 0, 'Overview must never show unselected source sectors');
  assert.equal(children(overview, 'visibility')[0].textContent, '1');
  assert.equal(root.getElementsByTagName('listItemType')[0].textContent, 'radioFolder', 'Checking a source must turn off the previous source');
  const lines = Array.from(doc.getElementsByTagName('Style')).find(s => s.getAttribute('id') === 'lineStyle');
  assert.equal(lines.getElementsByTagName('width')[0].textContent, '3');
  for (const mark of Array.from(overview.getElementsByTagName('Placemark'))) {
    const point = mark.getElementsByTagName('Point')[0];
    if (point) {
      assert.ok(point.textContent.trim().endsWith(',0'), 'Overview icons must sit below source and neighbour icons');
      assert.equal(children(mark, 'styleUrl')[0].textContent, '#neighborStyle', 'All background site icons are red');
    }
    else assert.equal(children(mark, 'styleUrl')[0].textContent, '#neighborBeamStyle');
  }
  const redBeam = Array.from(doc.getElementsByTagName('Style')).find(s => s.getAttribute('id') === 'neighborBeamStyle');
  assert.equal(redBeam.getElementsByTagName('color')[0].textContent, 'ff4444ef');
  assert.equal(children(root,'Folder').length, 2);
  const networkStyle = Array.from(doc.getElementsByTagName('Style')).find(s => s.getAttribute('id') === 'neighborNetworkStyle');
  assert.equal(networkStyle.getElementsByTagName('LabelStyle')[0].getElementsByTagName('scale')[0].textContent, '0');
  const names = Array.from(folder(overview,'Sites').getElementsByTagName('Placemark')).map(title);
  assert.equal(new Set(names).size, names.length, 'Only one labelled overview point per site');

  const source = folder(root, 'Source: SOURCE_1');
  const sectors = children(source,'Folder');
  assert.equal(sectors.length, 2, 'Keep sectors with shared SiteName distinct');
  assert.equal(title(sectors[0]), 'Sector: CELL_A<&');
  const sourceMarker = folder(sectors[0], 'Source site').getElementsByTagName('Placemark')[0];
  assert.equal(children(sourceMarker, 'styleUrl')[0].textContent, '#sourceStyle');
  assert.ok(sourceMarker.getElementsByTagName('coordinates')[0].textContent.endsWith(',12'), 'Green source icon must sit above red neighbours and overview');
  const sourceStyle = Array.from(doc.getElementsByTagName('Style')).find(s => s.getAttribute('id') === 'sourceStyle');
  assert.equal(sourceStyle.getElementsByTagName('href')[0].textContent, 'files/source-22c55e.png');
  assert.equal(sourceStyle.getElementsByTagName('LabelStyle')[0].getElementsByTagName('scale')[0].textContent, '0', 'Sector point names must not overlap the overview site name');
  for (const [idx, expected] of ['NORTH','SOUTH'].entries()) {
    const neighborFolder = folder(sectors[idx], 'Neighbour sites');
    const markers = Array.from(neighborFolder.getElementsByTagName('Placemark')).filter(p => p.getElementsByTagName('Point').length);
    assert.equal(markers.length, 1);
    assert.equal(title(markers[0]), expected);
    assert.equal(neighborFolder.getElementsByTagName('Polygon').length, 0, 'Other sites must have point icons only');
    assert.equal(children(markers[0], 'styleUrl')[0].textContent, '#neighborNetworkStyle', 'Neighbours always use the red icon even if they are source sites elsewhere');
    assert.equal(folder(sectors[idx], 'Connections').getElementsByTagName('LineString').length, 1);
    assert.equal(folder(sectors[idx], 'Sector beam').getElementsByTagName('Polygon').length, 1);
  }
  assert.equal(children(folder(root,'Source: SOURCE_2'),'visibility')[0].textContent,'0');
  assert.ok(folder(sectors[0], 'Source site').textContent.includes('safe ]]&gt; text'));
}
base.sitesWithNeighbors = [{ ...a, neighbors: [...a.neighbors, ...b.neighbors] }, c];
const doc = await exported('voronoi');
const source = folder(folder(doc,'Voronoi Polygons'),'Source: SOURCE_1');
assert.ok(folder(source, 'Source site'));
assert.equal(folder(folder(source,'Layer 1'),'Sites').getElementsByTagName('Placemark').length,1);
assert.equal(folder(folder(source,'Layer 2'),'Voronoi cells').getElementsByTagName('Polygon').length,1);
const layerStyle = Array.from(doc.getElementsByTagName('Style')).find(s=>s.getAttribute('id')==='layer1');
assert.ok(layerStyle.textContent.includes('fff6823b'), 'Layer 1 is blue in KML ABGR');
assert.equal(folder(source,'Connections'), undefined);
assert.equal(folder(doc,'Sites'), undefined);
console.log('PASS: 3-source/100-neighbour samples; sector isolation; per-source folders; beams and connections; Voronoi layers and blue markers; XML escaping; embedded icon');

const suppliedPath = process.argv[2];
if (suppliedPath) {
  const original = await JSZip.loadAsync(await readFile(suppliedPath));
  const legacy = api.restoreLegacyCalculation(await original.file('doc.kml').async('string'));
  assert.ok(legacy);
  const data = api.restoredDataset(legacy, 'imported.kmz');
  assert.equal(data.rows.length, legacy.results.sitesWithNeighbors.length);
  assert.equal(new Set(legacy.results.allSites.map(s => s.id)).size, legacy.results.allSites.length);
  assert.equal(new Set(legacy.results.sitesWithNeighbors.map(s => s.sectorKey)).size, legacy.results.sitesWithNeighbors.length);
  console.log(`PASS: supplied KMZ restored ${legacy.results.allSites.length} unique sites, ${data.rows.length} source sectors, ${legacy.results.connections.length} connections, ${legacy.beams.length} source beams`);
}
