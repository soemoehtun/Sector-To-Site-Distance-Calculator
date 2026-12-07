// Run with: node tools/import-checks.mjs
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import JSZip from "jszip";
import * as XLSX from "xlsx";

const directory = path.resolve("node_modules/.cache/import-checks");
await fs.mkdir(directory, { recursive: true });
for (const [entry, name] of [["src/workers/parse.worker.ts", "worker"], ["src/lib/vectorImport.ts", "vector"]]) {
  await build({ entryPoints: [entry], outfile: path.join(directory, `${name}.mjs`), bundle: true, packages: "external", platform: "node", format: "esm" });
}
let message;
globalThis.self = globalThis;
globalThis.postMessage = (value) => { message = value; };
await import(pathToFileURL(path.join(directory, "worker.mjs")));
const { collectVectorDatasets, vectorRows } = await import(pathToFileURL(path.join(directory, "vector.mjs")));
async function parse(kind, fileName, contents) {
  const bytes = typeof contents === "string" ? new TextEncoder().encode(contents) : contents;
  await self.onmessage({ data: { type: "parse", payload: { kind, fileName, buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } } });
  assert.equal(message.type, "result", message.payload);
  return message.payload;
}
const kml = (name, lng = 96.1) => `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><Placemark><name>${name}</name><ExtendedData><Data name="Azimuth"><value>120</value></Data></ExtendedData><Point><coordinates>${lng},16.8,0</coordinates></Point></Placemark></Document></kml>`;
const tsv = "SiteName\tLatitude\tLongitude\nYangon\t16.8\t96.1\n";
assert.equal((await parse("tsv", "sites.tsv", tsv)).rows[0].SiteName, "Yangon");
assert.equal((await parse("csv", "sites.csv", "SiteName,Latitude,Longitude\n\"Site, one\",16.8,96.1")).rows[0].SiteName, "Site, one");
assert.equal((await parse("txt", "sites.txt", tsv)).rows[0].Longitude, "96.1");
for (const bookType of ["xlsx", "xls"]) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["SiteName", "Latitude", "Longitude"], ["Yangon", 16.8, 96.1]]), "Sites");
  const bytes = XLSX.write(book, { type: "buffer", bookType });
  assert.equal((await parse("excel", `sites.${bookType}`, bytes)).rows[0].Latitude, 16.8);
}
assert.equal((await parse("kml", "sites.kml", kml("Yangon"))).rows[0].Azimuth, "120");
assert.equal((await parse("gpx", "sites.gpx", '<gpx version="1.1"><wpt lat="16.8" lon="96.1"><name>Yangon</name></wpt></gpx>')).rows[0].name, "Yangon");
const kmz = new JSZip().file("doc.kml", kml("Yangon")).file("nested/sites.kml", kml("Second", 97));
const kmzBytes = await kmz.generateAsync({ type: "uint8array" });
const kmzDataset = await parse("kmz", "sites.kmz", kmzBytes);
assert.equal(kmzDataset.rows.length, 2);
assert.equal(kmzDataset.rows[1].Longitude, 97);
await fs.writeFile(path.join(directory, "sites.tsv"), tsv);
await fs.writeFile(path.join(directory, "sites.kmz"), kmzBytes);
console.log("PASS: CSV, TSV, TXT, XLSX, XLS, KML, KMZ (multiple documents), GPX");

// Minimal real WGS84 point shapefile with a DBF attribute table.
const coordinates = [[96.1, 16.8], [97, 17]];
function header(length) {
  const bytes = Buffer.alloc(100);
  bytes.writeInt32BE(9994, 0); bytes.writeInt32BE(length / 2, 24);
  bytes.writeInt32LE(1000, 28); bytes.writeInt32LE(1, 32);
  [96.1, 16.8, 97, 17].forEach((value, index) => bytes.writeDoubleLE(value, 36 + index * 8));
  return bytes;
}
const shp = Buffer.concat([header(156), ...coordinates.map(([lng, lat], index) => {
  const record = Buffer.alloc(28); record.writeInt32BE(index + 1, 0); record.writeInt32BE(10, 4);
  record.writeInt32LE(1, 8); record.writeDoubleLE(lng, 12); record.writeDoubleLE(lat, 20); return record;
})]);
const shx = Buffer.concat([header(116), ...coordinates.map((_, index) => {
  const record = Buffer.alloc(8); record.writeInt32BE(50 + index * 14, 0); record.writeInt32BE(10, 4); return record;
})]);
const dbf = Buffer.alloc(65 + 22 + 1, 32);
dbf.fill(0, 0, 65); dbf[0] = 3; dbf[1] = 126; dbf[2] = 12; dbf[3] = 5;
dbf.writeUInt32LE(2, 4); dbf.writeUInt16LE(65, 8); dbf.writeUInt16LE(11, 10);
dbf.write("SiteName", 32); dbf[43] = 67; dbf[48] = 10; dbf[64] = 13;
dbf.write("Yangon", 66); dbf.write("Second", 77); dbf[87] = 26;
const prj = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]';
const shapeFiles = Object.entries({ shp, shx, dbf, prj }).map(([ext, bytes]) => new File([bytes], `sites.${ext}`));
for (const file of shapeFiles) await fs.writeFile(path.join(directory, file.name), new Uint8Array(await file.arrayBuffer()));
assert.equal((await collectVectorDatasets(shapeFiles))[0].files.length, 4);
await assert.rejects(collectVectorDatasets([shapeFiles[0]]), /missing .shx, .dbf/);
const zip = new JSZip();
for (const file of shapeFiles) zip.file(`nested/${file.name}`, await file.arrayBuffer());
const zipBytes = await zip.generateAsync({ type: "uint8array" });
await fs.writeFile(path.join(directory, "sites.zip"), zipBytes);
assert.equal((await collectVectorDatasets([new File([zipBytes], "sites.zip")]))[0].kind, "shp");
await assert.rejects(collectVectorDatasets([new File(['!table\nDefinition Table\nFile "data.txt"\nType ASCII'], "sites.tab")]), /missing data.txt/);
assert.equal((await collectVectorDatasets([new File(['!table\nDefinition Table\nFile "data.txt"\nType ASCII'], "sites.tab"), new File([tsv], "data.txt")]))[0].files.length, 2);
assert.equal(vectorRows({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "Yangon", Latitude: 0 }, geometry: { type: "Point", coordinates: [96.1, 16.8] } }] })[0].Latitude, 16.8);
assert.equal(vectorRows({ type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [500000, 1800000] } }] }).length, 0);
console.log("PASS: SHP companion validation, nested ZIP groups, TAB companions, coordinate validation");
console.log(`Browser fixtures: ${directory}`);
