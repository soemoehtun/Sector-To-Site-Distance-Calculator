// Exercise the real worker handshake, WASM calculation and JS fallback in Node.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const directory = path.resolve("node_modules/.cache/sector-checks");
await fs.mkdir(directory, { recursive: true });
await build({ entryPoints: ["src/workers/engine.worker.ts"], outfile: path.join(directory, "worker.mjs"), bundle: true, platform: "node", format: "esm" });
await fs.writeFile(path.join(directory, "bootstrap.mjs"), `
import { parentPort, workerData } from "node:worker_threads";
globalThis.self = globalThis;
globalThis.postMessage = (data) => parentPort.postMessage(data);
parentPort.on("message", (data) => self.onmessage?.({ data }));
if (workerData.fail) globalThis.DecompressionStream = undefined;
await import("./worker.mjs");
`);
const workerUrl = pathToFileURL(path.join(directory, "bootstrap.mjs")).href;
await build({
  stdin: { contents: `export { calculateDistancesAsync } from "./src/lib/distance"; export { __disableEngineForTest } from "./src/lib/engine"; export { initEngine, disposeEngine, engineStats } from "./src/lib/engineClient";`, resolveDir: process.cwd() },
  outfile: path.join(directory, "client.mjs"), bundle: true, platform: "node", format: "esm",
  plugins: [{ name: "node-worker-adapter", setup(builder) {
    builder.onResolve({ filter: /engine\.worker\?worker&inline$/ }, () => ({ path: "worker-adapter", namespace: "adapter" }));
    builder.onLoad({ filter: /.*/, namespace: "adapter" }, () => ({ contents: `
      import { Worker } from "node:worker_threads";
      export default class BrowserWorker {
        constructor() {
          globalThis.__sectorWorkerCount++;
          this.worker = new Worker(new URL(${JSON.stringify(workerUrl)}), { workerData: { fail: globalThis.__failSectorBoot } });
          this.worker.on("message", data => this.onmessage?.({ data }));
          this.worker.on("error", error => this.onerror?.(error));
        }
        postMessage(data) { this.worker.postMessage(data); }
        terminate() { this.worker.terminate(); }
      }
    ` }));
  } }],
});
globalThis.window = globalThis;
globalThis.Worker = function () {};
globalThis.__sectorWorkerCount = 0;
const client = await import(pathToFileURL(path.join(directory, "client.mjs")));
const start = performance.now();
try {
  const ready = await client.initEngine();
  assert.equal(ready.ready, true, ready.lastError);
  assert.equal(ready.workers, 1);
  const bootMs = performance.now() - start;
  assert.ok(bootMs < 5000, `Worker startup took ${bootMs}ms`);
  const base = { mode: "pairwise", method: "sector", nNeighbors: 3, voronoiLayers: 1, beamWidth: 65, unit: "km", excludeZero: true, maxDistance: null, distanceOp: "<=" };
  const source = [{ id: "Sector", lat: 0, lng: 0, azimuth: 0 }];
  const targets = [{ id: "North", lat: 0.01, lng: 0, azimuth: 0 }, { id: "East", lat: 0, lng: 0.01 }, { id: "South", lat: -0.01, lng: 0 }];
  const result = await client.calculateDistancesAsync({ ...base, sourceSites: source, targetSites: targets });
  assert.deepEqual(result.connections.map(row => row.to), ["North"]);
  targets[0].azimuth = 180;
  const opposite = await client.calculateDistancesAsync({ ...base, sourceSites: source, targetSites: targets });
  assert.deepEqual(opposite.connections, result.connections, "Target azimuth must not affect sector-to-site matching");
  const manySources = Array.from({ length: 1000 }, (_, i) => ({ id: `S${i}`, lat: 16 + i % 30 * 0.01, lng: 96 + Math.floor(i / 30) * 0.01, azimuth: i * 37 % 360 }));
  const manyTargets = Array.from({ length: 1500 }, (_, i) => ({ id: `T${i}`, lat: 16.001 + i % 40 * 0.01, lng: 96.002 + Math.floor(i / 40) * 0.01 }));
  const options = { ...base, sourceSites: manySources, targetSites: manyTargets };
  let tick = performance.now();
  const wasm = await client.calculateDistancesAsync(options);
  const wasmMs = performance.now() - tick;
  client.__disableEngineForTest(true);
  tick = performance.now();
  const js = await client.calculateDistancesAsync(options);
  const jsMs = performance.now() - tick;
  for (let i = 0; i < wasm.sitesWithNeighbors.length; i++) {
    const actual = wasm.sitesWithNeighbors[i].neighbors;
    const expected = js.sitesWithNeighbors[i].neighbors;
    assert.deepEqual(actual.map(row => row.to), expected.map(row => row.to));
    actual.forEach((row, index) => assert.ok(Math.abs(row.dist - expected[index].dist) < 1e-8));
  }
  assert.equal(globalThis.__sectorWorkerCount, 1, "Calculations must not spawn idle extra engines");
  console.log(`PASS: worker ready in ${bootMs.toFixed(0)} ms; one engine; source beam only; target azimuth ignored`);
  console.log(`PASS: 1000 sectors × 1500 sites: WASM ${wasmMs.toFixed(0)} ms, JS ${jsMs.toFixed(0)} ms; identical neighbors`);
  client.disposeEngine();
  globalThis.__failSectorBoot = true;
  client.__disableEngineForTest(false);
  tick = performance.now();
  assert.equal((await client.initEngine()).ready, false);
  const fallback = await client.calculateDistancesAsync({ ...base, sourceSites: source, targetSites: targets });
  assert.deepEqual(fallback.connections.map(row => row.to), ["North"]);
  assert.ok(performance.now() - tick < 5000, "Failed engine must fall back without a boot timeout");
  console.log("PASS: failed WASM boot falls back immediately to JavaScript");
} finally {
  client.disposeEngine();
}
