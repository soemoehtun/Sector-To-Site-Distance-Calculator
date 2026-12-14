# Sector To Site Distance Calculator

**Live App:** https://sector-to-site-distance-calculator.soemoetun-ec.workers.dev

A fast, browser-based RF engineering & GIS tool for calculating the nearest sites inside each source sector's horizontal azimuth beam, inspecting interactive maps and tabular previews, and exporting styled **KMZ** (Google Earth) or **Excel (XLSX)** reports.

All file parsing, distance calculations, and exports run **100% locally in your browser** using a dedicated Go WebAssembly engine (with automatic JavaScript fallback).

---

## Key Features

### 1. Flexible File & GIS Import
- **Spreadsheets & Delimited Text:** `CSV`, `TSV`, `TXT`, `XLSX`, `XLS` (with worksheet selector).
- **GIS Formats:** `KML`, `KMZ` (multi-document archives), **Shapefile** (`.shp` + `.shx` + `.dbf` + optional `.prj`/`.cpg` or `.zip`), **MapInfo TAB** (`.tab` + `.dat` + `.map` + companions or `.zip`), and `GPX`.
- **Predefined GIS Preview:** Importing a KML, KMZ, Shapefile, or MapInfo TAB file immediately renders its original geometries (points, sector polygons, lines) and predefined styles on the map, with click-to-inspect attribute and grouped sector popups.
- **Bottom-Docked Data Preview:** Searchable, sortable, paginated (100 rows/page) table view with one-click filtered CSV export.

### 2. Sector-to-Site Distance Calculation
- **All Sites Mode:** Uses one dataset as both source sectors and candidate sites.
- **Source & Target Mode:** Evaluates every source sector against all **source + target sites combined** (deduplicated). Only source-sector azimuth and beamwidth govern in-beam matching; target azimuth is ignored.
- **Configurable Parameters:**
  - **Beam Radius Display:** `Fixed` (meters) or `By Column` (automatic concentric per-category coloring and draw ordering).
  - **Horizontal Beamwidth:** Default `65°` (or mapped per-sector column).
  - **Distance Units:** `KM`, `M`, `MI`, `FT`.
  - **Max Nearest Neighbors** and optional **Distance Limit**.
  - Zero-distance self-matches are excluded; sectors without an azimuth are treated as omnidirectional.

### 3. Interactive Map & Styling
- **MapLibre GL JS 3D Globe:** Starts on a Satellite globe with an interactive starfield, DMS coordinate readout, zoom/tilt indicator, and metric scale bar.
- **Base Map Switcher:** Switch instantly between **Satellite**, **OSM**, and **Terrain**.
- **Marker & Line Styling:** Customizable Source Site & Target Neighbour colors, marker scale (`0.5×` default), connection line color/thickness/opacity, site labels, sector labels, and map legend.
- **Large-Dataset Performance:** Foreground/background layering and zoom-adaptive spatial sampling (`overviewSites`) keep 100,000+ target site datasets responsive while keeping source sites, sector beams, and matched neighbors crisp and clickable.
- **Smart Site & Sector Inspection:**
  - Click a **site marker** to view its grouped **Sectors & Nearest Sites** (multi-band cells sharing the same azimuth/beamwidth are grouped cleanly).
  - Click a **sector wedge** (repeat click to cycle overlapping bands) to inspect that specific sector's attributes and in-beam nearest sites.

### 4. Exports
- **KMZ (Google Earth):** Includes styled `Source` and `Target` placemarks, altitude-layered 3D sector polygons matching the tool's colors, connection lines, and clean Google Earth balloons (`Arial 12px`, `Label = Value` attributes, and grouped `Sectors & Nearest Sites`).
- **Excel (XLSX):** Multi-sheet workbook containing summary and detailed sector-to-site distance tables with ranks, distances, and match status.

---

## Development

```bash
npm ci
npm run dev
```

## Build & Verification

```bash
npm run build
npx tsc --noEmit
npm run test:imports
npm run test:sector
npm run test:rendering
```

- Production build outputs to `dist/` (bundled as a single-file `dist/index.html` + worker chunk).
- `test:imports` validates CSV, TSV, TXT, XLSX, XLS, KML, KMZ, GPX, Shapefile, and MapInfo TAB parsing.
- `test:sector` validates the Go/WASM worker handshake, source-beam matching, target-azimuth independence, WASM/JS parity, and instant fallback.
- `test:rendering` validates 100,000-point spatial overview sampling and viewport clipping.

## Deployment (Cloudflare Pages)

Deploy the static `dist/` folder directly to Cloudflare Pages:

```bash
npm run build
npx wrangler pages deploy dist --project-name sector-to-site-distance-calculator
```

---

*Map imagery and basemap tiles belong to their respective providers (Esri World Imagery / World Topo Map and OpenStreetMap contributors).*

### Source folders in KMZ exports

KMZ exports group results under **Sector To Site → Source: site → Sector: cell**.
Each sector has its own source marker, neighbour markers, beam and connection lines.
Only the first source and its first sector are enabled initially. Checking another
source folder switches the green highlight to that source; the source folders use
Google Earth radio-folder selection. Voronoi exports use **Voronoi Polygons → Source: site → Layer N**,
with matching coloured site markers and cell polygons (Layer 1 is blue).

The separate **Site and Sector** overview follows the result folder and contains
**Sites** only. It starts enabled with red point icons and one label per site.
Only the checked source network displays sector shapes; other sites have point
icons only. Sector names and attributes remain in their network folders and popups.
Network marker, beam and connection labels are suppressed to avoid repeated names. Sources default to green, neighbours to red, and
connections to red at 40% opacity with a default width of 3 px. Marker images are embedded in the KMZ.

Load the source and neighbour samples separately beneath their upload areas:
3 source sites with 9 sectors, and 100 neighbour sites. All Sites provides
100 sites with 300 sectors. The preview supports search, sorting, CSV export and
100-row pages. Run `npm run test:kmz` to check folder structure and sector isolation.

### Re-importing a calculated KMZ

Open an exported calculation KMZ through the **All Sites** upload area. It restores
sites, source sectors, neighbours, saved distances, beam geometry, colours and
connection settings immediately, without **Calculate & Draw**. Source/Neighbour
mode is detected automatically. New exports embed `files/calculation.json` for
an exact result round trip; older Sector To Site folder exports are reconstructed
from their original source folders. Older files retain their exported distance
precision, usually three decimals. Generic GIS files continue to use the GIS viewer.
