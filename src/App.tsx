import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  BeamRadiusMode,
  CalcMethod,
  CalcMode,
  CalculatedData,
  ColumnMapping,
  Dataset,
  DistanceOperator,
  DistanceUnit,
  MapLayer,
  Site,
} from "@/types";
import { STYLE_COLORS } from "@/types";
import { parseFiles, parseFileSheet } from "@/lib/parse";
import { createAllSitesSampleDataset, createPairwiseSampleDatasets } from "@/lib/sampleData";
import { calculateDistancesAsync, getUnitMultiplier } from "@/lib/distance";
import {
  exportExcelFile,
  exportKmzFile,
} from "@/lib/export";
import { getSectorName } from "@/lib/sectorName";
import MapView from "@/components/MapView";
import DataPreview from "@/components/DataPreview";
import { buildBeamPolygons } from "@/lib/beam";
import type { BeamFeature } from "@/lib/beam";


/* ------------------------------------------------------------------ icons */
const I = {
  Menu: () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  ),

  Upload: () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  ),

  Columns: () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" /><line x1="9" y1="3" x2="9" y2="21" /><line x1="15" y1="3" x2="15" y2="21" />
    </svg>
  ),

  Style: () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z" />
      <circle cx="13.5" cy="6.5" r=".5" fill="currentColor" />
      <circle cx="17.5" cy="10.5" r=".5" fill="currentColor" />
      <circle cx="6.5" cy="12.5" r=".5" fill="currentColor" />
      <circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />
    </svg>
  ),

  Filter: () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  ),

  Search: (p: { size?: number }) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  ),

  X: (p: { size?: number }) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  ),

  Export: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 15V3" />
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5" />
    </svg>
  ),

  Bolt: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  ),

  Spreadsheet: () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h2m4 0h2M8 17h2m4 0h2" />
    </svg>
  ),

  Trash: () => (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </svg>
  ),

  Sheet: () => (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" /><line x1="3" y1="9" x2="21" y2="9" /><line x1="9" y1="9" x2="9" y2="21" />
    </svg>
  ),

  Cloud: () => (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 16V4m0 0L8 8m4-4 4 4" /><path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  ),

  FileSheet: () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M8 13h8" /><path d="M8 17h8" />
    </svg>
  ),

  SectorBeam: (p: { size?: number }) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20L4.5 7a10 10 0 0 1 15 0z" fill="currentColor" fillOpacity="0.15" />
      <path d="M12 20L4.5 7" />
      <path d="M12 20L19.5 7" />
      <path d="M4.5 7a10 10 0 0 1 15 0" />
      <circle cx="12" cy="20" r="1.5" fill="currentColor" />
    </svg>
  ),

  AllSites: (p: { size?: number }) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <circle cx="12" cy="18" r="2.5" />
      <path d="M8.5 6h7M7.2 8.2l3.6 7.6M16.8 8.2l-3.6 7.6" />
    </svg>
  ),

  SourceTarget: (p: { size?: number }) => (
    <svg width={p.size ?? 14} height={p.size ?? 14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="5" cy="12" r="3" />
      <circle cx="19" cy="12" r="3" />
      <path d="M8 12h8m-3-3l3 3-3 3" />
    </svg>
  ),
};

/* ------------------------------------------------------------------ setup */
type Tab = "upload" | "columns" | "style" | "filter";
type FileKind = "source" | "target";

const TABS: { id: Tab; label: string; Icon: () => React.ReactElement }[] = [
  { id: "upload", label: "File Input", Icon: I.Upload },
  { id: "columns", label: "Fields", Icon: I.Columns },
  { id: "style", label: "Style", Icon: I.Style },
  { id: "filter", label: "Export", Icon: I.Export },
];

const EMPTY_MAPPING: ColumnMapping = { id: "", lat: "", lng: "", azimuth: "", radius: "", beamwidth: "" };
const EMPTY_RESULTS: CalculatedData = { sitesWithNeighbors: [], allSites: [], connections: [] };
const EMPTY_BEAMS: BeamFeature[] = [];

const MAP_FIELDS: { key: keyof ColumnMapping; label: string; hint: string; optional?: boolean }[] = [
  { key: "id", label: "Site Name Column", hint: "Unique site identifier" },
  { key: "lng", label: "Longitude Column", hint: "Site longitude in decimal degrees" },
  { key: "lat", label: "Latitude Column", hint: "Site latitude in decimal degrees" },
  { key: "azimuth", label: "Azimuth Column", hint: "Antenna azimuth / bearing (0° - 360°)", optional: true },
];

function guessMapping(columns: string[]): ColumnMapping {
  return {
    id:
      columns.find((c) => /^(site(\s*|_)?(name|id|code)?|name|id|code|cell(\s*|_)?(name|id|code)?|sector(\s*|_)?(name|id|code)?)$/i.test(c.trim())) ??
      columns.find((c) => /id|site|name|code|cell|sector/i.test(c.trim())) ??
      columns[0] ??
      "",
    lat:
      columns.find((c) => /^(lat(itude)?|y|northing|cell_lat|site_lat|target_lat|source_lat|wgs84_lat|lat_dd|ycoord|y_coord)$/i.test(c.trim())) ??
      columns.find((c) => /lat|northing/i.test(c.trim())) ??
      columns.find((c) => /^y$/i.test(c.trim())) ??
      "",
    lng:
      columns.find((c) => /^(lon(gitude)?|lng|long|x|easting|cell_lon|cell_lng|site_lon|site_lng|target_lon|target_lng|source_lon|source_lng|wgs84_lon|lon_dd|xcoord|x_coord)$/i.test(c.trim())) ??
      columns.find((c) => /lon|lng|long|easting/i.test(c.trim())) ??
      columns.find((c) => /^x$/i.test(c.trim())) ??
      "",
    azimuth:
      columns.find((c) => /^(azimuth|azi|az|bearing|dir|direction)$/i.test(c.trim())) ??
      columns.find((c) => /azimuth|azi|az$/i.test(c.trim())) ??
      "",
    beamwidth: "",
    radius: "",
  };
}

/** Muted gray used on the map for non-facing pairs. */

/* ------------------------------------------------------------- primitives */
function NumericInput({
  id,
  value,
  onChange,
  min,
  max,
  fallback,
  allowFloat = false,
  placeholder,
  className = "form-control",
  style,
}: {
  id?: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  fallback: number;
  allowFloat?: boolean;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    const parsed = allowFloat ? parseFloat(trimmed) : parseInt(trimmed, 10);
    const next = isNaN(parsed) ? fallback : Math.max(min, Math.min(max, parsed));
    onChange(next);
    setDraft(String(next));
  };

  return (
    <input
      id={id}
      type="text"
      inputMode={allowFloat ? "decimal" : "numeric"}
      className={className}
      style={style}
      placeholder={placeholder}
      value={draft}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        if (allowFloat ? !/^\d*\.?\d*$/.test(raw) : !/^\d*$/.test(raw)) return;
        setDraft(raw);
        if (raw !== "") {
          const parsed = allowFloat ? parseFloat(raw) : parseInt(raw, 10);
          if (!isNaN(parsed) && parsed >= min && parsed <= max) {
            onChange(parsed);
          }
        }
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{label}</strong>
        {hint && <small> {hint}</small>}
      </span>
    </label>
  );
}

function ColorSwatches({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="mapping-field color-swatches">
      <div className="mapping-label">
        <label>{label}</label>
      </div>
      <div className="sw-row" role="group" aria-label={label}>
        {STYLE_COLORS.map((c) => (
          <button
            type="button"
            key={c}
            className={`sw ${value.toLowerCase() === c ? "active" : ""}`}
            aria-label={`Set ${label.toLowerCase()} to ${c}`}
            aria-pressed={value.toLowerCase() === c}
            style={{ background: c }}
            onClick={() => onChange(c)}
            title={c}
          />
        ))}
        <label className={`sw sw-custom ${STYLE_COLORS.includes(value.toLowerCase()) ? "" : "active"}`} title="Custom colour">
          <input aria-label={`Custom ${label.toLowerCase()}`} type="color" value={value} onChange={(e) => onChange(e.target.value)} />
          <span style={{ background: value }} />
        </label>
      </div>
    </div>
  );
}

function FilePanel({
  fileName,
  data,
  loading,
  onFile,
  onSheet,
  onRemove,
  previewOpen,
  onPreview,
}: {
  fileName: string;
  data: Dataset | null;
  loading: boolean;
  onFile: (files: File[]) => void;
  onSheet: (name: string) => void;
  onRemove: () => void;
  previewOpen: boolean;
  onPreview: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const columns = data?.columns ?? [];

  return (
    <>
      <div
        className={`${data ? "loaded-file-card" : "dropzone"} ${dragging ? "dragging" : ""}`}
        role="button"
        tabIndex={loading ? -1 : 0}
        aria-label={data ? `Replace ${fileName}` : "Upload site dataset"}
        aria-disabled={loading}
        aria-busy={loading}
        title={data ? `Click to replace ${fileName}` : undefined}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!loading) inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const files = Array.from(e.dataTransfer.files);
          if (!loading && files.length) onFile(files);
        }}
        onClick={() => { if (!loading) inputRef.current?.click(); }}
      >
        {data ? (
          <>
            <I.Sheet />
            <div className="loaded-file-copy">
              <strong>{loading ? "Parsing file…" : fileName}</strong>
              <span>
                {data.sheetName ? `${data.sheetName} · ` : ""}
                {data.rows.length.toLocaleString()} rows · {columns.length} columns
              </span>
            </div>
          </>
        ) : (
          <>
            <I.Upload />
            <strong>{loading ? "Parsing file…" : "Drop file to upload"}</strong>
            <span>CSV • TSV • XLSX • XLS • TXT • KML • KMZ • ZIP/SHP • TAB</span>
          </>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.xls,.kml,.kmz,.zip,.shp,.shx,.dbf,.prj,.cpg,.tab,.map,.dat,.id,.ind,.gpx"
        multiple
        disabled={loading}
        style={{ display: "none" }}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length) onFile(files);
          e.target.value = "";
        }}
      />

      {data && (
        <>
          <button
            className="file-preview-button"
            type="button"
            disabled={loading}
            aria-expanded={previewOpen}
            aria-controls="import-preview"
            onClick={onPreview}
          >
            {previewOpen ? "Hide preview" : "Preview"}
          </button>
          {data.sheetNames && data.sheetNames.length > 1 && (
            <div className="sheet-picker">
              <div className="mapping-label">
                <label>Worksheet</label>
                <span>{data.sheetNames.length} sheets</span>
              </div>
              <select
                className="field-control"
                value={data.sheetName ?? ""}
                disabled={loading}
                onChange={(e) => onSheet(e.target.value)}
              >
                {data.sheetNames.map((sheet) => <option key={sheet} value={sheet}>{sheet}</option>)}
              </select>
            </div>
          )}

          <div className="loaded-file-footer">
            <span>Click the file above to replace it.</span>
            <button type="button" disabled={loading} onClick={onRemove}>Remove</button>
          </div>
        </>
      )}
    </>
  );
}

function MappingFields({
  mapping,
  columns,
  onChange,
  validCount,
  totalCount,
  isTarget = false,
}: {
  mapping: ColumnMapping;
  columns: string[];
  onChange: (m: ColumnMapping) => void;
  validCount: number;
  totalCount: number;
  isTarget?: boolean;
}) {
  const fieldId = useId();
  return (
    <>
      {MAP_FIELDS.filter((field) => !isTarget || field.key !== "azimuth").map((f) => (
        <div className="mapping-field" key={f.key}>
          <div className="mapping-label">
            <label htmlFor={`${fieldId}-${f.key}`}>
              {f.label}
              {f.optional ? <em style={{ fontStyle: "normal", color: "#64748b", fontWeight: 400 }}> (optional)</em> : <b>*</b>}
            </label>
            <span>{f.hint}</span>
          </div>
          <select
            id={`${fieldId}-${f.key}`}
            className="field-control"
            value={mapping[f.key]}
            onChange={(e) => onChange({ ...mapping, [f.key]: e.target.value })}
            disabled={!columns.length}
          >
            <option value="">Select column...</option>
            {columns.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      ))}

      {validCount > 0 && (
        <p className="field-help">
          <code>{validCount.toLocaleString()}</code> usable rows
          {totalCount > validCount ? ` · ${(totalCount - validCount).toLocaleString()} skipped` : ""}
        </p>
      )}
    </>
  );
}

function PopupFields({
  label,
  columns,
  selected,
  onChange,
}: {
  label: string;
  columns: string[];
  selected: Set<string>;
  onChange: (s: Set<string>) => void;
}) {
  const popupId = useId();
  const toggle = (col: string) => {
    const next = new Set(selected);
    if (next.has(col)) next.delete(col);
    else next.add(col);
    onChange(next);
  };

  return (
    <div className="popup-fields" role="group" aria-labelledby={popupId}>
      <div className="popup-fields-heading">
        <strong id={popupId}>{label}</strong>
        <div className="popup-fields-actions">
          <button type="button" disabled={!columns.length} onClick={() => onChange(new Set(columns))}>Select All</button>
          <button type="button" disabled={!columns.length} onClick={() => onChange(new Set<string>())}>Clear</button>
        </div>
      </div>
      <div className="check-list">
        {columns.map((col) => (
          <label className="check-row" key={col}>
            <input type="checkbox" checked={selected.has(col)} onChange={() => toggle(col)} />
            <span>
              <strong>{col}</strong>
            </span>
          </label>
        ))}
        {!columns.length && <div className="popup-fields-empty">Import a file to select fields.</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- app */
export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(
    typeof window === "undefined" ? true : window.innerWidth > 860,
  );
  const [tab, setTab] = useState<Tab>("upload");

  // Calculation settings
  const [calcMode, setCalcMode] = useState<CalcMode>("all");
  const calcMethod: CalcMethod = "sector";
  const [beamWidth, setBeamWidth] = useState(65);
  const [beamRadiusMode, setBeamRadiusMode] = useState<BeamRadiusMode>("value");
  const [beamRadiusFixed, setBeamRadiusFixed] = useState(350);
  const [beamRadiusCol, setBeamRadiusCol] = useState("");
  const [beamRadiusCategoryMap, setBeamRadiusCategoryMap] = useState<Record<string, number>>({});
  const [beamColorCategoryMap, setBeamColorCategoryMap] = useState<Record<string, string>>({});
  const [beamRadiusCategoryDefault] = useState(120);
  const [voronoiLayers] = useState(1);
  const [nNeighbors, setNNeighbors] = useState(3);
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>("km");
  const [maxDistance, setMaxDistance] = useState<number | null>(null);
  const [maxDistanceDraft, setMaxDistanceDraft] = useState("");
  const [distanceOp, setDistanceOp] = useState<DistanceOperator>("<=");

  // Datasets
  const [sourceFileName, setSourceFileName] = useState("");
  const [sourceData, setSourceData] = useState<Dataset | null>(null);
  const [sourceMapping, setSourceMapping] = useState<ColumnMapping>(EMPTY_MAPPING);

  const [targetFileName, setTargetFileName] = useState("");
  const [targetData, setTargetData] = useState<Dataset | null>(null);
  const [targetMapping, setTargetMapping] = useState<ColumnMapping>(EMPTY_MAPPING);

  const [popupColumns, setPopupColumns] = useState<Set<string>>(new Set());
  const [popupColumnsTarget, setPopupColumnsTarget] = useState<Set<string>>(new Set());
  const [fieldsDatasetTab, setFieldsDatasetTab] = useState<"source" | "target">("source");

  // Styling & map
  const [markerSize, setMarkerSize] = useState(0.5);
  const [lineThickness, setLineThickness] = useState(3);
  const [lineColor, setLineColor] = useState("#ef4444");
  const [lineOpacity, setLineOpacity] = useState(40);
  const [sourceIconColor, setSourceIconColor] = useState("#22c55e");
  const [neighborIconColor, setNeighborIconColor] = useState("#ef4444");
  const [showSiteLabels, setShowSiteLabels] = useState(true);
  const [showSectorLabels, setShowSectorLabels] = useState(false);
  const [showLegend, setShowLegend] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapLayer>("satellite");
  const [previewKind, setPreviewKind] = useState<FileKind | null>(null);
  const previewDataset = previewKind === "source" ? sourceData : previewKind === "target" ? targetData : null;
  const showVoronoi = false;
  const showBeams = true;


  // Filtering & search
  const [searchTerm, setSearchTerm] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const [filterCol, setFilterCol] = useState("");
  const [filterVals, setFilterVals] = useState<string[]>([]);
  const [selectedSite, setSelectedSite] = useState<string | null>(null);
  const [selectedSectorKey, setSelectedSectorKey] = useState<string | null>(null);
  const [focusSite, setFocusSite] = useState<{ id: string; sectorKey?: string | null; timestamp: number } | null>(null);
  const skipSearchSyncRef = useRef(false);

  // Session status
  const [loading, setLoading] = useState<FileKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [showProgress, setShowProgress] = useState(false);
  const [showOnMap, setShowOnMap] = useState(false);

  const [importedBeams, setImportedBeams] = useState<BeamFeature[] | null>(null);
  const [calculatedData, setCalculatedData] = useState<CalculatedData>(EMPTY_RESULTS);
  const hasResults = calculatedData.allSites.length > 0;

  const sourceFileRef = useRef<File | null>(null);
  const targetFileRef = useRef<File | null>(null);

  const sourceColumns = sourceData?.columns ?? [];
  const targetColumns = targetData?.columns ?? [];
  const hasTarget = calcMode === "pairwise" && Boolean(targetData?.rows.length);
  const calcModeRef = useRef(calcMode);
  calcModeRef.current = calcMode;
  const resultsVersionRef = useRef(0);
  const calculationRunningRef = useRef(false);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const invalidateResults = useCallback(() => {
    resultsVersionRef.current++;
    setCalculatedData(EMPTY_RESULTS);
    setImportedBeams(null);
    setShowOnMap(false);
    setSelectedSite(null);
    setSelectedSectorKey(null);
    setFocusSite(null);
    setSearchTerm("");
    setShowDropdown(false);
  }, []);

  const handleModeChange = useCallback((mode: CalcMode) => {
    if (mode === calcModeRef.current) return;
    calcModeRef.current = mode;
    setCalcMode(mode);
    setFieldsDatasetTab("source");
    setPreviewKind(null);
    invalidateResults();
  }, [invalidateResults]);

  /* -------------------------------------------------------- File Upload */
  const handleFile = useCallback(
    async (files: File[], kind: FileKind) => {
      const file = files[0];
      if (!file) return;
      invalidateResults();
      setLoading(kind);
      setError(null);
      try {
        const ds = await parseFiles(files);
        if (!ds.rows.length) throw new Error("The file contains no data rows.");
        const mapping = guessMapping(ds.columns);
        if (ds.savedCalculation) {
          const { results, settings, beams: savedBeams } = ds.savedCalculation;
          sourceFileRef.current = file;
          targetFileRef.current = null;
          setSourceFileName(ds.fileName);
          setSourceData(ds);
          setSourceMapping(mapping);
          const targetRows = results.allSites.filter(s => !s.isSource).map(s => ({ ...s.originalData, SiteName: s.id, Latitude: s.lat, Longitude: s.lng }));
          const target = settings.hasTarget ? { fileName: `${ds.fileName} · neighbours`, rows: targetRows, columns: [...new Set(targetRows.flatMap(row => Object.keys(row)))] } : null;
          setTargetData(target);
          setTargetFileName(target?.fileName ?? "");
          setTargetMapping(target ? guessMapping(target.columns) : EMPTY_MAPPING);
          setCalcMode(settings.hasTarget ? "pairwise" : "all");
          calcModeRef.current = settings.hasTarget ? "pairwise" : "all";
          setPopupColumns(new Set(settings.popupColumns));
          setPopupColumnsTarget(new Set(settings.popupColumnsTarget));
          setBeamWidth(settings.beamWidth);
          setNNeighbors(settings.nNeighbors);
          setDistanceUnit(settings.distanceUnit);
          setSourceIconColor(settings.sourceColor);
          setNeighborIconColor(settings.neighborColor);
          setMarkerSize(settings.markerSize);
          setLineColor(settings.lineColor);
          setLineThickness(settings.lineThickness);
          setLineOpacity(settings.lineOpacity);
          setBeamRadiusMode("value");
          if (savedBeams[0]) setBeamRadiusFixed(Math.round(savedBeams[0].properties.radiusKm * 1000000) / 1000);
          setCalculatedData(results);
          setImportedBeams(savedBeams);
          setShowOnMap(true);
          setFilterCol("");
          setFilterVals([]);
          setTab("filter");
          flash(`Restored calculation · ${results.sitesWithNeighbors.length} sectors · ${results.connections.length} connections`);
          return;
        }


        if (kind === "source") {
          sourceFileRef.current = file;
          setSourceFileName(ds.fileName);
          setSourceData(ds);
          setSourceMapping(mapping);
          setPopupColumns(new Set(ds.columns));
          setFilterCol("");
          setFilterVals([]);
          if (calcModeRef.current === "all") setTab("columns");
        } else {
          targetFileRef.current = file;
          setTargetFileName(ds.fileName);
          setTargetData(ds);
          setTargetMapping(mapping);
          setPopupColumnsTarget(new Set(ds.columns));
        }

        const sheet = ds.sheetName ? `"${ds.sheetName}" · ` : "";
        flash(
          `Loaded ${ds.rows.length.toLocaleString()} rows from ${sheet}${ds.fileName}` +
            (kind === "source" ? ` · ${mapping.lat || "?"} / ${mapping.lng || "?"} detected` : ""),
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not read that file.");
      } finally {
        setLoading(null);
      }
    },
    [flash, invalidateResults],
  );

  const handleLoadSample = useCallback((kind: FileKind = "source") => {
    invalidateResults();
    setError(null);
    setPreviewKind(null);
    setFilterCol("");
    setFilterVals([]);
    const pairwise = calcModeRef.current === "pairwise";
    const samples = pairwise ? createPairwiseSampleDatasets() : null;
    const ds = samples ? samples[kind] : createAllSitesSampleDataset();
    if (kind === "target") {
      targetFileRef.current = null;
      setTargetFileName(ds.fileName);
      setTargetData(ds);
      setTargetMapping(guessMapping(ds.columns));
      setPopupColumnsTarget(new Set(ds.columns));
    } else {
      sourceFileRef.current = null;
      setSourceFileName(ds.fileName);
      setSourceData(ds);
      setSourceMapping(guessMapping(ds.columns));
      setPopupColumns(new Set(ds.columns));
    }
    flash(`Loaded ${ds.rows.length.toLocaleString()} sample rows`);
  }, [flash, invalidateResults]);

  const handleSheetChange = useCallback(
    async (sheetName: string, kind: FileKind) => {
      const file = kind === "source" ? sourceFileRef.current : targetFileRef.current;
      if (!file) return;
      invalidateResults();
      setLoading(kind);
      setError(null);
      try {
        const ds = await parseFileSheet(file, sheetName);
        if (!ds.rows.length) throw new Error(`Worksheet "${sheetName}" has no data rows.`);
        const mapping = guessMapping(ds.columns);

        if (kind === "source") {
          setSourceData(ds);
          setSourceMapping(mapping);
        } else {
          setTargetData(ds);
          setTargetMapping(mapping);
        }
        flash(`Switched to "${sheetName}" · ${ds.rows.length.toLocaleString()} rows`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not read that worksheet.");
      } finally {
        setLoading(null);
      }
    },
    [flash, invalidateResults],
  );

  const removeSource = useCallback(() => {
    sourceFileRef.current = null;
    setSourceFileName("");
    setSourceData(null);
    setPreviewKind(kind => kind === "source" ? null : kind);
    setSourceMapping(EMPTY_MAPPING);
    setPopupColumns(new Set());
    setFilterCol("");
    setFilterVals([]);
    invalidateResults();
  }, [invalidateResults]);

  const removeTarget = useCallback(() => {
    targetFileRef.current = null;
    setTargetFileName("");
    setTargetData(null);
    setPreviewKind(kind => kind === "target" ? null : kind);
    setTargetMapping(EMPTY_MAPPING);
    setPopupColumnsTarget(new Set());
    invalidateResults();
  }, [invalidateResults]);

  const clearSession = useCallback(() => {
    removeSource();
    removeTarget();
    setSearchTerm("");
    setFilterCol("");
    setFilterVals([]);
    flash("Session cleared");
  }, [removeSource, removeTarget, flash]);

  /* -------------------------------------------------- Distance Calculation */
  const toSites = useCallback((data: Dataset | null, mapping: ColumnMapping, keyPrefix = ""): Site[] => {
    if (!data || !mapping.lat || !mapping.lng) return [];
    const rows = data.rows;
    const n = rows.length;
    const out: Site[] = [];
    const idKey = mapping.id;
    const latKey = mapping.lat;
    const lngKey = mapping.lng;
    const azKey = mapping.azimuth;
    const radiusKey = mapping.radius;
    const bwKey = mapping.beamwidth;
    for (let i = 0; i < n; i++) {
      const row = rows[i];
      const latRaw = row[latKey];
      const lngRaw = row[lngKey];
      if (latRaw === undefined || latRaw === null || lngRaw === undefined || lngRaw === null) continue;

      const lat = typeof latRaw === "number"
        ? latRaw
        : parseFloat(String(latRaw).trim().replace(/,/g, "").replace(/[°\s]/g, ""));
      if (isNaN(lat) || lat < -90 || lat > 90) continue;

      const lng = typeof lngRaw === "number"
        ? lngRaw
        : parseFloat(String(lngRaw).trim().replace(/,/g, "").replace(/[°\s]/g, ""));
      if (isNaN(lng) || lng < -180 || lng > 180) continue;

      const idRaw = idKey ? row[idKey] : undefined;
      const id = idRaw !== undefined && idRaw !== null && String(idRaw).trim() !== ""
        ? String(idRaw).trim()
        : `Site ${i + 1}`;

      let azimuth: number | undefined;
      if (azKey) {
        const azRaw = row[azKey];
        if (azRaw !== undefined && azRaw !== null && String(azRaw).trim() !== "") {
          const numMatch = typeof azRaw === "number" ? azRaw : String(azRaw).trim().replace(/,/g, "").match(/[-+]?[0-9]*\.?[0-9]+/)?.[0];
          const az = typeof numMatch === "number" ? numMatch : numMatch ? parseFloat(numMatch) : NaN;
          if (!isNaN(az) && az >= 0 && az <= 360) azimuth = az % 360;
        }
      }

      let radius: number | undefined;
      if (radiusKey) {
        const rRaw = row[radiusKey];
        if (rRaw !== undefined && rRaw !== null && String(rRaw).trim() !== "") {
          const numMatch = typeof rRaw === "number" ? rRaw : String(rRaw).trim().replace(/,/g, "").match(/[-+]?[0-9]*\.?[0-9]+/)?.[0];
          const r = typeof numMatch === "number" ? numMatch : numMatch ? parseFloat(numMatch) : NaN;
          if (!isNaN(r) && r > 0 && isFinite(r)) radius = r;
        }
      }

      let beamwidth: number | undefined;
      if (bwKey) {
        const bwRaw = row[bwKey];
        if (bwRaw !== undefined && bwRaw !== null && String(bwRaw).trim() !== "") {
          const numMatch = typeof bwRaw === "number" ? bwRaw : String(bwRaw).trim().replace(/,/g, "").match(/[-+]?[0-9]*\.?[0-9]+/)?.[0];
          const bw = typeof numMatch === "number" ? numMatch : numMatch ? parseFloat(numMatch) : NaN;
          if (!isNaN(bw) && bw > 0 && bw <= 360) beamwidth = bw;
        }
      }

      const sectorKey = keyPrefix ? `${keyPrefix}-${i}` : undefined;
      out.push({ id, sectorKey, lat, lng, azimuth, radius, beamwidth, originalData: row });
    }
    return out;
  }, []);

  // Building a Site for every row allocates one object per row, so the lists are
  // memoised: the two counts below and the run itself all need the same lists,
  // and rebuilding them per count meant three full passes over the dataset.
  const sourceSites = useMemo(
    () => toSites(sourceData, sourceMapping, "src"),
    [toSites, sourceData, sourceMapping],
  );
  const targetSites = useMemo(
    () => toSites(targetData, targetMapping, "tgt"),
    [toSites, targetData, targetMapping],
  );

  const validSourceCount = sourceSites.length;
  const validTargetCount = targetSites.length;

  const handleDraw = useCallback(async () => {
    if (calculationRunningRef.current || loading !== null) return;
    const parsedSource = sourceSites;
    if (!parsedSource.length) {
      setCalculatedData(EMPTY_RESULTS);
      flash("Map the file columns first — open the Fields tab");
      return;
    }

    if (calcMode === "pairwise" && !targetSites.length) {
      flash("Upload a target dataset and map its coordinates first");
      return;
    }

    calculationRunningRef.current = true;
    const resultsVersion = resultsVersionRef.current;
    setShowProgress(true);
    setProgress(0);
    setError(null);

    const parsedTarget = calcMode === "pairwise" ? targetSites : parsedSource;

    // Progress is reported far more often than the UI can show it, and every
    // update re-renders the whole app, so only the newest value in each frame
    // is pushed to state.
    let progressFrame = 0;
    let latestProgress = 0;
    const onProgress = (p: number) => {
      if (resultsVersion !== resultsVersionRef.current) return;
      latestProgress = p;
      if (progressFrame) return;
      progressFrame = requestAnimationFrame(() => {
        progressFrame = 0;
        if (resultsVersion === resultsVersionRef.current) setProgress(latestProgress);
      });
    };

    try {
      const res = await calculateDistancesAsync({
        mode: calcMode,
        method: calcMethod,
        sourceSites: parsedSource,
        targetSites: parsedTarget,
        nNeighbors,
        voronoiLayers,
        beamWidth,
        unit: distanceUnit,
        excludeZero: true,
        maxDistance:
          maxDistance !== null ? maxDistance * getUnitMultiplier(distanceUnit) : null,
        distanceOp,
        onProgress,
      });

      if (resultsVersion !== resultsVersionRef.current) return;
      setProgress(100);
      setImportedBeams(null);
      setCalculatedData(res);
      setShowOnMap(true);
      setSidebarOpen(false);
      const covered = res.sitesWithNeighbors.filter((site) => site.neighbors.length > 0).length;
      flash(`Matched ${res.connections.length.toLocaleString()} sector-to-site connections (${covered.toLocaleString()} sectors with a hit)`);
    } catch (err) {
      if (resultsVersion === resultsVersionRef.current) {
        const message = err instanceof Error ? err.message : "Could not calculate distances.";
        setError(message);
        flash(message);
      }
    } finally {
      if (progressFrame) cancelAnimationFrame(progressFrame);
      calculationRunningRef.current = false;
      setShowProgress(false);
    }
  }, [
    sourceSites,
    targetSites,
    calcMode,
    calcMethod,
    nNeighbors,
    voronoiLayers,
    beamWidth,
    distanceUnit,
    maxDistance,
    distanceOp,
    loading,
    flash,
  ]);

  /* ----------------------------------------------------- Column Filtering */
  const { sitesWithNeighbors, allSites, connections } = useMemo(() => {
    if (!filterCol || filterVals.length === 0) {
      return calculatedData;
    }

    let {
      sitesWithNeighbors: rawSites,
      allSites: rawAll,
      connections: rawConns,
    } = calculatedData;

    // A Set rather than Array.includes: this runs once per site, and a linear
    // scan over the picked values is the whole cost of the filter.
    const wanted = new Set(filterVals);
    rawSites = rawSites.filter((s) =>
      wanted.has(String(s.originalData?.[filterCol] ?? "").trim() || "(blank)"),
    );
    const keptSources = new Set(rawSites.map((s) => s.id));
    const keptKeys = new Set(rawSites.map((s) => s.sectorKey ?? s.id));
    const keptIds = new Set(keptSources);
    rawConns
      .filter((c) => keptKeys.has(c.fromKey ?? c.from))
      .forEach((c) => keptIds.add(c.to));
    rawAll = rawAll.filter((s) => keptIds.has(s.id));
    rawConns = rawConns.filter((c) => keptKeys.has(c.fromKey ?? c.from));

    return { sitesWithNeighbors: rawSites, allSites: rawAll, connections: rawConns };
  }, [calculatedData, filterCol, filterVals]);

  const uniqueFilterVals = useMemo(
    () =>
      filterCol && sourceData
        ? Array.from(
            new Set(sourceData.rows.map((r) => String(r[filterCol] ?? "").trim() || "(blank)")),
          )
        : [],
    [filterCol, sourceData],
  );

  // Close search dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const searchSites = useMemo(() => {
    if (!showOnMap || !hasResults) return [];
    const targetOnly = allSites.filter((s) => s.isTarget && !s.isSource);
    return [...sitesWithNeighbors, ...targetOnly];
  }, [showOnMap, hasResults, sitesWithNeighbors, allSites]);

  // Fast map from lowercase Site ID -> Site for O(1) exact matching
  const searchSiteMap = useMemo(() => {
    const map = new Map<string, Site>();
    for (let i = 0; i < searchSites.length; i++) {
      const k = searchSites[i].id.toLowerCase();
      if (!map.has(k)) map.set(k, searchSites[i]);
    }
    return map;
  }, [searchSites]);

  const searchMatchingSites = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    const hits: Site[] = [];
    const MAX_HITS = 40;
    for (let i = 0; i < searchSites.length; i++) {
      const s = searchSites[i];
      if (s.id.toLowerCase().includes(q)) {
        hits.push(s);
        if (hits.length >= MAX_HITS) return hits;
      }
    }
    for (let i = 0; i < searchSites.length; i++) {
      const s = searchSites[i];
      if (s.id.toLowerCase().includes(q)) continue;
      if (s.originalData) {
        let match = false;
        const vals = Object.values(s.originalData);
        for (let j = 0; j < vals.length; j++) {
          const v = vals[j];
          if (v !== null && v !== undefined && String(v).toLowerCase().includes(q)) {
            match = true;
            break;
          }
        }
        if (match) {
          hits.push(s);
          if (hits.length >= MAX_HITS) return hits;
        }
      }
    }
    return hits;
  }, [searchSites, searchTerm]);

  useEffect(() => {
    if (skipSearchSyncRef.current) {
      skipSearchSyncRef.current = false;
      return;
    }
    const q = searchTerm.trim().toLowerCase();
    if (!q) {
      setSelectedSite(null);
      setSelectedSectorKey(null);
      setFocusSite(null);
      return;
    }
    const exact = searchSiteMap.get(q);
    if (exact) {
      setSelectedSite(exact.id);
      setSelectedSectorKey(null);
      setFocusSite({ id: exact.id, sectorKey: null, timestamp: Date.now() });
      setShowOnMap(true);
    } else if (searchMatchingSites.length === 1) {
      const hit = searchMatchingSites[0];
      const sk = hit.isSource || hit.sectorKey?.startsWith("src-") ? (hit.sectorKey ?? null) : null;
      setSelectedSite(hit.id);
      setSelectedSectorKey(sk);
      setFocusSite({ id: hit.id, sectorKey: sk, timestamp: Date.now() });
      setShowOnMap(true);
    }
  }, [searchSiteMap, searchMatchingSites, searchTerm]);

  const handleSiteClick = useCallback((id: string | null, sectorKey?: string | null) => {
    const nextSectorKey = id === null ? null : (sectorKey ?? null);
    setSelectedSite(id);
    setSelectedSectorKey(nextSectorKey);
    skipSearchSyncRef.current = true;
    if (id === null) {
      setSearchTerm("");
      setFocusSite(null);
    } else {
      setSearchTerm(id);
      setFocusSite({ id, sectorKey: nextSectorKey, timestamp: Date.now() });
    }
    setShowDropdown(false);
  }, []);

  const beamRadiusCategories = useMemo(() => {
    if (!beamRadiusCol || !sourceData) return [];
    const counts = new Map<string, number>();
    for (let i = 0; i < sourceData.rows.length; i++) {
      const row = sourceData.rows[i];
      const val = row[beamRadiusCol];
      const strVal =
        val === null || val === undefined || String(val).trim() === ""
          ? "(blank)"
          : String(val).trim();
      counts.set(strVal, (counts.get(strVal) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([val, count]) => ({ val, count }));
  }, [beamRadiusCol, sourceData]);

  const beamCategoryDefaultColors = useMemo(() => {
    const map: Record<string, string> = {};
    for (let i = 0; i < beamRadiusCategories.length; i++) {
      map[beamRadiusCategories[i].val] = STYLE_COLORS[i % STYLE_COLORS.length];
    }
    return map;
  }, [beamRadiusCategories]);

  const beams = useMemo(() => {
    if (!showOnMap || !showBeams || allSites.length === 0) return EMPTY_BEAMS;
    if (importedBeams) {
      const ids = new Set(sitesWithNeighbors.map(s => s.sectorKey ?? s.id));
      return importedBeams.filter(b => ids.has(b.properties.sectorKey)).map(b => ({ ...b, properties: { ...b.properties, color: sourceIconColor } }));
    }
    const beamWidthById: Record<string, number> = {};
    const radiusById: Record<string, number> = {};
    const colorById: Record<string, string> = {};
    const useColumnCategories = beamRadiusMode === "column" && Boolean(beamRadiusCol);
    const activeSources = filterCol && filterVals.length > 0 ? sitesWithNeighbors : sourceSites;
    for (let i = 0; i < activeSources.length; i++) {
      const s = activeSources[i];
      const key = s.sectorKey ?? s.id;
      if (s.beamwidth !== undefined && isFinite(s.beamwidth) && s.beamwidth > 0) {
        beamWidthById[key] = s.beamwidth;
      }
      if (useColumnCategories) {
        const rawVal = s.originalData?.[beamRadiusCol];
        const catKey =
          rawVal === null || rawVal === undefined || String(rawVal).trim() === ""
            ? "(blank)"
            : String(rawVal).trim();
        const radiusMeters = beamRadiusCategoryMap[catKey] ?? beamRadiusCategoryDefault;
        radiusById[key] = radiusMeters / 1000;
        colorById[key] =
          beamColorCategoryMap[catKey] ??
          beamCategoryDefaultColors[catKey] ??
          sourceIconColor;
      }
    }
    return buildBeamPolygons(activeSources, sitesWithNeighbors, beamWidth, {
      radiusMode: beamRadiusMode,
      radiusValueKm: beamRadiusFixed / 1000,
      radiusUnit: "m",
      matchedColor: sourceIconColor,
      unmatchedColor: sourceIconColor,
      beamWidthById,
      radiusById: useColumnCategories ? radiusById : undefined,
      colorById: useColumnCategories ? colorById : undefined,
    });
  }, [
    showOnMap,
    importedBeams,
    showBeams,
    allSites,
    sourceSites,
    sitesWithNeighbors,
    filterCol,
    filterVals,
    beamWidth,
    beamRadiusMode,
    beamRadiusFixed,
    beamRadiusCol,
    beamRadiusCategoryMap,
    beamColorCategoryMap,
    beamCategoryDefaultColors,
    beamRadiusCategoryDefault,
    distanceUnit,
    sourceIconColor,
  ]);

  const legendItems = useMemo(() => {
    const items: { label: string; color: string; count: number }[] = [];

    if (hasTarget) {
      let srcCount = 0;
      let tgtCount = 0;
      for (let i = 0; i < allSites.length; i++) {
        const s = allSites[i];
        if (s.isSource) srcCount++;
        else if (s.isTarget) tgtCount++;
      }
      items.push({
        label: "Source sites",
        color: sourceIconColor,
        count: srcCount || sourceSites.length,
      });
      items.push({
        label: "Target neighbours",
        color: neighborIconColor,
        count: tgtCount || targetSites.length,
      });
    } else {
      items.push({ label: "All sites", color: sourceIconColor, count: allSites.length });
    }

    if (showBeams) {
      if (beamRadiusMode === "column" && beamRadiusCol && beamRadiusCategories.length > 0) {
        for (let i = 0; i < Math.min(beamRadiusCategories.length, 10); i++) {
          const { val, count } = beamRadiusCategories[i];
          items.push({
            label: val,
            color: beamColorCategoryMap[val] ?? beamCategoryDefaultColors[val] ?? sourceIconColor,
            count,
          });
        }
      } else {
        const matched = beams.filter((b) => b.properties.matched).length;
        items.push({
          label: "Beam · covered",
          color: sourceIconColor,
          count: matched,
        });
        items.push({
          label: "Beam · uncovered",
          color: sourceIconColor,
          count: beams.length - matched,
        });
      }
    }
    return items;
  }, [
    allSites,
    sourceSites.length,
    targetSites.length,
    hasTarget,
    sourceIconColor,
    neighborIconColor,
    showVoronoi,
    calcMethod,
    beams,
    showBeams,
    beamRadiusMode,
    beamRadiusCol,
    beamRadiusCategories,
    beamColorCategoryMap,
    beamCategoryDefaultColors,
    lineColor,
  ]);

  /* ------------------------------------------------------------- exports */
  const handleExportKmz = useCallback(async () => {
    await exportKmzFile({
      sourceIcon: { url: "VECTOR_CIRCLE", color: sourceIconColor, scale: markerSize, opacity: 1 },
      neighborIcon: { url: "VECTOR_CIRCLE", color: neighborIconColor, scale: markerSize, opacity: 1 },
      allSites,
      sitesWithNeighbors,
      connections,
      lineColor,
      lineThickness,
      lineOpacity,
      showVoronoi,
      distanceUnit,
      calcMethod,
      voronoiLayers,
      nNeighbors,
      popupColumns,
      popupColumnsTarget,
      hasTarget,
      beams: showBeams ? beams : [],
    });
    flash("KMZ exported");
  }, [
    allSites,
    sitesWithNeighbors,
    connections,
    sourceIconColor,
    neighborIconColor,
    markerSize,
    lineColor,
    lineThickness,
    lineOpacity,
    showVoronoi,
    distanceUnit,
    calcMethod,
    voronoiLayers,
    nNeighbors,
    popupColumns,
    popupColumnsTarget,
    hasTarget,
    beams,
    showBeams,
    flash,
  ]);


  const handleExportXlsx = useCallback(async () => {
    const rawName = sourceFileName || sourceData?.fileName || "";
    const baseName = rawName.replace(/\.[^.]+$/, "").trim();
    const xlsxFilename = baseName
      ? `${baseName} - Sector to site distance.xlsx`
      : "Sector to site distance.xlsx";
    await exportExcelFile(
      sitesWithNeighbors,
      distanceUnit,
      calcMethod,
      xlsxFilename,
    );
    flash("Excel workbook exported");
  }, [sourceFileName, sourceData, sitesWithNeighbors, distanceUnit, calcMethod, flash]);

  /* ---------------------------------------------------------- shortcuts */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "enter") {
        e.preventDefault();
        void handleDraw();
      } else if (k === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleDraw]);

  const canDraw = validSourceCount > 0 && (calcMode === "all" || validTargetCount > 0) && !showProgress && loading === null;

  /* ---------------------------------------------------------------- view */
  return (
    <div className="app-shell">
      {/* ============================ header ============================ */}
      <header className="app-header">
        <div className="brand">
          <button
            className="mobile-menu"
            onClick={() => setSidebarOpen((v) => !v)}
            title="Toggle input panel"
            aria-label="Toggle input panel"
          >
            <I.Menu />
          </button>
          <div className="brand-name">Sector To Site Distance</div>
        </div>
      </header>

      <div className="workspace">
        {sidebarOpen && <button className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-label="Close" />}

        {/* ============================ sidebar =========================== */}
        <aside className={`sidebar ${sidebarOpen ? "is-open" : "collapsed"}`}>
          <nav className="tabs">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? "active" : ""} onClick={() => setTab(t.id)}>
                <t.Icon />
                {t.label}
              </button>
            ))}
          </nav>

          <div className="sidebar-scroll">
            {/* ---------------------------------------------------- SOURCE */}
            {tab === "upload" && (
              <div className="panel-enter">
                <section className="sidebar-section intro-section">
                  <div className="section-kicker">Step 01</div>
                  <h1>Load your site data.</h1>
                  <p>
                    Load your site coordinates from a spreadsheet or GIS dataset. Files are processed locally in your browser.
                  </p>
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Input Data</span>
                  <div className="analysis-box">
                    <div className="analysis-header">
                      <div className="analysis-tablist" role="tablist" aria-label="Input data">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={calcMode === "all"}
                          className={`analysis-tab ${calcMode === "all" ? "active" : ""}`}
                          onClick={() => handleModeChange("all")}
                        >
                          <span>All Sites</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={calcMode === "pairwise"}
                          className={`analysis-tab ${calcMode === "pairwise" ? "active" : ""}`}
                          onClick={() => handleModeChange("pairwise")}
                        >
                          <span>Source &amp; Neighbour</span>
                        </button>
                      </div>
                    </div>
                    <div className="analysis-panel">
                      <p className="field-help">
                        {calcMode === "all"
                          ? "All Sites measures neighbours inside one file. Source & Neighbour measures every source sector against source and neighbour sites combined."
                          : "Source & Neighbour measures every source sector against all source and neighbour sites combined."}
                      </p>

                      <div className="form-group">
                        <div className="mapping-label">
                          <label>{calcMode === "pairwise" ? "Source Site" : "Site Dataset"}</label>
                          <span className="dataset-status">{sourceData ? "loaded" : "required"}</span>
                        </div>
                        <FilePanel
                          fileName={sourceFileName}
                          data={sourceData}
                          loading={loading === "source"}
                          onFile={(f) => void handleFile(f, "source")}
                          onSheet={(s) => void handleSheetChange(s, "source")}
                          previewOpen={previewKind === "source"}
                          onPreview={() => setPreviewKind(previewKind === "source" ? null : "source")}
                          onRemove={removeSource}
                        />
                        {error && <div className="error-note">{error}</div>}
                        {!sourceData && (
                          <button
                            type="button"
                            className="import-sample"
                            disabled={loading !== null}
                            onClick={() => handleLoadSample("source")}
                          >
                            <I.Spreadsheet /> {calcMode === "pairwise" ? "Load source sample dataset (3 sites · 9 sectors)" : "Load sample dataset (100 sites)"}
                          </button>
                        )}
                      </div>

                      {calcMode === "pairwise" && (
                        <div className="form-group" style={{ marginTop: 16 }}>
                          <div className="mapping-label">
                            <label>Neighbour Site</label>
                            <span className="dataset-status">{targetData ? "loaded" : "required"}</span>
                          </div>
                          <FilePanel
                            fileName={targetFileName}
                            data={targetData}
                            loading={loading === "target"}
                            onFile={(f) => void handleFile(f, "target")}
                            onSheet={(s) => void handleSheetChange(s, "target")}
                            previewOpen={previewKind === "target"}
                            onPreview={() => setPreviewKind(previewKind === "target" ? null : "target")}
                            onRemove={removeTarget}
                          />
                          {!targetData && (
                            <button
                              type="button"
                              className="import-sample"
                              disabled={loading !== null}
                              onClick={() => handleLoadSample("target")}
                            >
                              <I.Spreadsheet /> Load neighbour sample dataset (100 sites)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              </div>
            )}

            {/* ---------------------------------------------------- FIELDS */}
            {tab === "columns" && (
              <div className="panel-enter fields-panel">
                <section className="sidebar-section intro-section compact">
                  <div className="section-kicker">Step 02</div>
                  <h1>Configure coordinate fields.</h1>
                  <p>
                    Map your columns to identify site names and geographic coordinates.
                  </p>
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Column Mapping</span>
                  {calcMode === "pairwise" ? (
                    <div className="analysis-box">
                      <div className="analysis-header">
                        <div className="analysis-tablist" role="tablist" aria-label="Column mapping dataset">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={fieldsDatasetTab === "source"}
                            className={`analysis-tab ${fieldsDatasetTab === "source" ? "active" : ""}`}
                            onClick={() => setFieldsDatasetTab("source")}
                          >
                            <span>Source Columns</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={fieldsDatasetTab === "target"}
                            className={`analysis-tab ${fieldsDatasetTab === "target" ? "active" : ""}`}
                            onClick={() => setFieldsDatasetTab("target")}
                          >
                            <span>Target Columns</span>
                          </button>
                        </div>
                      </div>
                      <div className="analysis-panel">
                        {fieldsDatasetTab === "source" ? (
                          <>
                            <div className="mapping-label" style={{ marginBottom: 12 }}>
                              <label>Source Site</label>
                              <span>{sourceFileName || "not loaded"}</span>
                            </div>
                            <MappingFields
                              mapping={sourceMapping}
                              columns={sourceColumns}
                              onChange={setSourceMapping}
                              validCount={validSourceCount}
                              totalCount={sourceData?.rows.length ?? 0}
                            />
                          </>
                        ) : (
                          <>
                            <div className="mapping-label" style={{ marginBottom: 12 }}>
                              <label>Neighbour Site</label>
                              <span>{targetFileName || "not loaded"}</span>
                            </div>
                            <MappingFields
                              mapping={targetMapping}
                              isTarget
                              columns={targetColumns}
                              onChange={setTargetMapping}
                              validCount={validTargetCount}
                              totalCount={targetData?.rows.length ?? 0}
                            />
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="analysis-box">
                      <div className="analysis-panel">
                        <div className="mapping-label" style={{ marginBottom: 12 }}>
                          <label>Site Dataset</label>
                          <span>{sourceFileName || "not loaded"}</span>
                        </div>
                        <MappingFields
                          mapping={sourceMapping}
                          columns={sourceColumns}
                          onChange={setSourceMapping}
                          validCount={validSourceCount}
                          totalCount={sourceData?.rows.length ?? 0}
                        />
                      </div>
                    </div>
                  )}
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Map Popup Data Fields</span>
                  <PopupFields
                    label={calcMode === "pairwise" ? "Source Popup Info" : "Site Popup Info"}
                    columns={sourceColumns}
                    selected={popupColumns}
                    onChange={setPopupColumns}
                  />
                  {calcMode === "pairwise" && (
                    <PopupFields
                      label="Target Popup Info"
                      columns={targetColumns}
                      selected={popupColumnsTarget}
                      onChange={setPopupColumnsTarget}
                    />
                  )}
                </section>
              </div>
            )}

            {/* ----------------------------------------------------- STYLE */}
            {tab === "style" && (
              <div className="panel-enter style-panel">
                <section className="sidebar-section intro-section compact">
                  <div className="section-kicker">Step 03</div>
                  <h1>Customize map appearance.</h1>
                  <p>Configure source sector markers, site connections and map labels.</p>
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Marker Styling</span>
                  <div className="analysis-box">
                    <div className="analysis-panel">
                      <ColorSwatches label="Source sites" value={sourceIconColor} onChange={setSourceIconColor} />
                      {hasTarget && (
                        <ColorSwatches
                          label="Target neighbours"
                          value={neighborIconColor}
                          onChange={setNeighborIconColor}
                        />
                      )}

                      <div className="range-setting">
                        <div>
                          <label htmlFor="style-marker-scale">Marker scale</label> <span>{markerSize.toFixed(1)}×</span>
                        </div>
                        <input
                          id="style-marker-scale"
                          type="range"
                          min="0.1"
                          max="3"
                          step="0.1"
                          value={markerSize}
                          onChange={(e) => setMarkerSize(parseFloat(e.target.value))}
                        />
                      </div>
                    </div>
                  </div>
                </section>

                {(
                  <section className="sidebar-section border-top">
                    <span className="unit-label calc-method-label">Connection Lines</span>
                    <div className="analysis-box">
                      <div className="analysis-panel">
                        <ColorSwatches label="Line colour" value={lineColor} onChange={setLineColor} />

                        <div className="range-setting">
                          <div>
                            <label htmlFor="style-line-thickness">Line thickness</label> <span>{lineThickness}px</span>
                          </div>
                          <input
                            id="style-line-thickness"
                            type="range"
                            min="1"
                            max="10"
                            step="1"
                            value={lineThickness}
                            onChange={(e) => setLineThickness(parseInt(e.target.value))}
                          />
                        </div>

                        <div className="range-setting">
                          <div>
                            <label htmlFor="style-line-opacity">Line opacity</label> <span>{lineOpacity}%</span>
                          </div>
                          <input
                            id="style-line-opacity"
                            type="range"
                            min="0"
                            max="100"
                            value={lineOpacity}
                            onChange={(e) => setLineOpacity(parseInt(e.target.value))}
                          />
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Display Options</span>
                  <div className="analysis-box">
                    <div className="analysis-panel">
                      <Toggle
                        label="Site labels"
                        hint="Always show names beside points"
                        checked={showSiteLabels}
                        onChange={setShowSiteLabels}
                      />
                      <Toggle
                        label="Sector labels"
                        hint="Always show sector / cell IDs on map"
                        checked={showSectorLabels}
                        onChange={setShowSectorLabels}
                      />
                      <Toggle
                        label="Map legend"
                        hint="Colour key at the bottom of the map"
                        checked={showLegend}
                        onChange={setShowLegend}
                      />
                    </div>
                  </div>
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Base Map</span>
                  <div className="unit-segmented cols-3" role="tablist" aria-label="Base map style">
                    {([
                      { id: "satellite", label: "Sat" },
                      { id: "osm", label: "OSM" },
                      { id: "terrain", label: "Terrain" },
                    ] as { id: MapLayer; label: string }[]).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        role="tab"
                        aria-selected={mapStyle === opt.id}
                        className={`unit-seg-btn ${mapStyle === opt.id ? "active" : ""}`}
                        onClick={() => setMapStyle(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {/* ---------------------------------------------------- EXPORT */}
            {tab === "filter" && (
              <div className="panel-enter export-panel">
                <section className="sidebar-section intro-section compact">
                  <div className="section-kicker">Step 04</div>
                  <h1>Calculate &amp; export.</h1>
                  <p>Find the nearest sites inside each source sector’s azimuth beam, then share the result as KMZ or XLSX.</p>
                </section>

                <section className="sidebar-section border-top export-controls-section">
                  <span className="unit-label calc-method-label">Sector Beam</span>
                  <div className="analysis-box">
                    <div className="analysis-panel">
                      <div className="form-group">
                        <span className="field-label">Beam Radius Display</span>
                        <div className="unit-segmented cols-2" role="tablist" aria-label="Beam radius display">
                          {([
                            { id: "value", label: "Fixed" },
                            { id: "column", label: "By Column" },
                          ] as { id: BeamRadiusMode; label: string }[]).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              role="tab"
                              aria-selected={beamRadiusMode === opt.id}
                              className={`unit-seg-btn ${beamRadiusMode === opt.id ? "active" : ""}`}
                              onClick={() => setBeamRadiusMode(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        {beamRadiusMode === "value" && (
                          <div className="export-inline-row" style={{ marginTop: 12 }}>
                            <label className="field-label" htmlFor="beam-radius-fixed-input">
                              Fixed Radius <small style={{ fontWeight: 400, color: "#64748b" }}>(30–800 m)</small>
                            </label>
                            <div className="export-input-box">
                              <NumericInput
                                id="beam-radius-fixed-input"
                                value={beamRadiusFixed}
                                onChange={setBeamRadiusFixed}
                                min={30}
                                max={800}
                                fallback={350}
                                className="form-control num-control export-num-input"
                              />
                              <span className="export-input-unit">m</span>
                            </div>
                          </div>
                        )}
                        {beamRadiusMode === "column" && (
                          <div className="radius-col-block">
                            <div className="radius-col-head">
                              <label className="field-label" htmlFor="beam-radius-col" style={{ margin: 0 }}>
                                Radius Column
                              </label>
                              <span className="radius-col-hint">Read distance category from column</span>
                            </div>
                            <select
                              id="beam-radius-col"
                              className="form-control"
                              value={beamRadiusCol}
                              onChange={(e) => setBeamRadiusCol(e.target.value)}
                            >
                              <option value="">Select column...</option>
                              {sourceColumns.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>

                            {beamRadiusCol && (
                              <div className="radius-cat-list">
                                {beamRadiusCategories.map(({ val }) => {
                                  const assignedVal = beamRadiusCategoryMap[val] ?? beamRadiusCategoryDefault;
                                  const assignedColor =
                                    beamColorCategoryMap[val] ??
                                    beamCategoryDefaultColors[val] ??
                                    sourceIconColor;
                                  return (
                                    <div key={val} className="radius-cat-row">
                                      <div className="radius-cat-label-wrap">
                                        <label className="radius-cat-color" title={`Color for ${val}`}>
                                          <input
                                            type="color"
                                            aria-label={`Set color for ${val}`}
                                            value={assignedColor}
                                            onChange={(e) =>
                                              setBeamColorCategoryMap((prev) => ({
                                                ...prev,
                                                [val]: e.target.value,
                                              }))
                                            }
                                          />
                                          <span style={{ background: assignedColor }} />
                                        </label>
                                        <span className="radius-cat-name" title={val}>
                                          {val}
                                        </span>
                                      </div>
                                      <div className="radius-cat-input-wrap">
                                        <NumericInput
                                          value={assignedVal}
                                          onChange={(v) =>
                                            setBeamRadiusCategoryMap((prev) => ({
                                              ...prev,
                                              [val]: v,
                                            }))
                                          }
                                          min={30}
                                          max={800}
                                          fallback={beamRadiusCategoryDefault}
                                          className="form-control num-control radius-cat-input"
                                        />
                                        <span className="radius-cat-unit">m</span>
                                      </div>
                                    </div>
                                  );
                                })}
                                {beamRadiusCategories.length === 0 && (
                                  <p className="field-help" style={{ margin: 0 }}>No values found in this column.</p>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="form-group">
                        <div className="export-inline-row">
                          <label className="field-label" htmlFor="beam-width-input">
                            Horizontal Beamwidth
                          </label>
                          <div className="export-input-box">
                            <NumericInput
                              id="beam-width-input"
                              value={beamWidth}
                              onChange={setBeamWidth}
                              min={10}
                              max={360}
                              fallback={65}
                              className="form-control num-control export-num-input"
                            />
                            <span className="export-input-unit">°</span>
                          </div>
                        </div>
                      </div>

                      {calcMethod === "sector" &&
                        !sourceMapping.azimuth &&
                        sourceColumns.length > 0 && (
                          <p className="field-help warn" style={{ marginBottom: 0 }}>
                            Map an Azimuth column in the Fields tab, or every sector is treated
                            as a full 360° omni beam.
                          </p>
                        )}
                    </div>
                  </div>
                </section>

                <section className="sidebar-section border-top export-controls-section">
                  <span className="unit-label calc-method-label">Neighbor &amp; Distance</span>
                  <div className="analysis-box">
                    <div className="analysis-panel">
                      <div className="form-group">
                        <span className="field-label">Output Distance Unit</span>
                        <div className="unit-segmented" role="tablist" aria-label="Output distance unit">
                          {(["km", "m", "mi", "ft"] as DistanceUnit[]).map((u) => (
                            <button
                              key={u}
                              type="button"
                              role="tab"
                              aria-selected={distanceUnit === u}
                              className={`unit-seg-btn ${distanceUnit === u ? "active" : ""}`}
                              onClick={() => setDistanceUnit(u)}
                            >
                              {u.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="form-group">
                        <div className="export-inline-row">
                          <label className="field-label" htmlFor="maxN">
                            Max Nearest Neighbors (N)
                          </label>
                          <div className="export-input-box">
                            <NumericInput
                              id="maxN"
                              value={nNeighbors}
                              onChange={setNNeighbors}
                              min={1}
                              max={50}
                              fallback={3}
                              className="form-control num-control export-num-input"
                            />
                            <span className="export-input-unit">Sites</span>
                          </div>
                        </div>
                      </div>

                      <div className="form-group">
                        <label className="field-label" htmlFor="distance-limit-input">
                          Distance Limit
                        </label>
                        <div className="dual-input export-limit-row">
                          <select
                            className="form-control"
                            style={{ width: "30%", flex: "none" }}
                            value={distanceOp}
                            onChange={(e) => setDistanceOp(e.target.value as DistanceOperator)}
                          >
                            <option value={"<"}>&lt;</option>
                            <option value={"<="}>&lt;=</option>
                            <option value="=">=</option>
                            <option value={">"}>&gt;</option>
                            <option value={">="}>&gt;=</option>
                          </select>
                          <div className="export-input-box export-input-box-grow">
                            <input
                              id="distance-limit-input"
                              className="form-control export-limit-input"
                              type="text"
                              inputMode="decimal"
                              placeholder="No limit"
                              value={maxDistanceDraft}
                              onChange={(e) => {
                                const raw = e.target.value;
                                if (!/^\d*\.?\d*$/.test(raw)) return;
                                setMaxDistanceDraft(raw);
                                if (raw === "" || raw === ".") {
                                  setMaxDistance(null);
                                } else {
                                  const parsed = parseFloat(raw);
                                  setMaxDistance(isNaN(parsed) ? null : parsed);
                                }
                              }}
                              onBlur={() => {
                                if (maxDistance === null) setMaxDistanceDraft("");
                                else setMaxDistanceDraft(String(maxDistance));
                              }}
                            />
                            <span className="export-input-unit">km</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="sidebar-section border-top">
                  <span className="unit-label calc-method-label">Actions &amp; Export</span>
                  <button className="connect-button" onClick={() => void handleDraw()} disabled={!canDraw}>
                    <I.Bolt />
                    {showProgress ? `Calculating ${Math.round(progress)}%` : "Calculate & Draw"}
                  </button>

                  {showProgress && (
                    <div className="progress-row">
                      <div className="progress-track">
                        <div className="progress-fill" style={{ width: `${Math.min(progress, 100)}%` }} />
                      </div>
                      <span className="progress-pct">{Math.round(progress)}%</span>
                    </div>
                  )}

                  <div className="export-stack">
                    <button className="action-button action-blue" disabled={!hasResults} onClick={handleExportKmz}>
                      <I.Export /> Export KMZ
                    </button>
                    <button className="action-button action-outline" disabled={!hasResults} onClick={handleExportXlsx}>
                      <I.FileSheet /> Excel (XLSX)
                    </button>
                    <button className="action-button action-red-outline" disabled={!sourceData && !targetData} onClick={clearSession}>
                      <I.Trash /> Clear session
                    </button>
                  </div>
                </section>
              </div>
            )}
          </div>
        </aside>

        {/* ========================== map workspace ======================== */}
        <main className={`map-workspace${previewDataset ? " has-data-preview" : ""}`}>
          <div className="map-toolbar">
            <div className="map-search" ref={searchContainerRef} style={{ position: "relative" }}>
              <I.Search />
              <input
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setShowDropdown(true);
                }}
                onFocus={() => setShowDropdown(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (searchMatchingSites.length > 0) {
                      const q = searchTerm.trim().toLowerCase();
                      const exact = searchMatchingSites.find((s) => s.id.toLowerCase() === q);
                      const pick = exact ?? searchMatchingSites[0];
                      const pickKey = exact ? null : (pick.sectorKey?.startsWith("src-") ? pick.sectorKey : null);
                      skipSearchSyncRef.current = true;
                      setSelectedSite(pick.id);
                      setSelectedSectorKey(pickKey);
                      setSearchTerm(pick.id);
                      setFocusSite({ id: pick.id, sectorKey: pickKey, timestamp: Date.now() });
                      setShowDropdown(false);
                      setShowOnMap(true);
                    }
                  } else if (e.key === "Escape") {
                    setShowDropdown(false);
                  }
                }}
                placeholder="Search site name or any field…"
              />
              {searchTerm && (
                <button
                  onClick={() => {
                    setSearchTerm("");
                    setSelectedSite(null);
                    setSelectedSectorKey(null);
                    setFocusSite(null);
                    setShowDropdown(false);
                  }}
                  aria-label="Clear search"
                >
                  <I.X size={13} />
                </button>
              )}

              {showDropdown && searchTerm.trim() && searchMatchingSites.length > 0 && (
                <div
                  className="search-dropdown"
                  style={{
                    position: "absolute",
                    top: "100%",
                    left: 0,
                    right: 0,
                    marginTop: 4,
                    background: "#ffffff",
                    borderRadius: 8,
                    boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.15), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
                    border: "1px solid #e2e8f0",
                    maxHeight: 280,
                    overflowY: "auto",
                    zIndex: 100,
                  }}
                >
                  {searchMatchingSites.slice(0, 20).map((s) => {
                    const rowKey = s.sectorKey ?? s.id;
                    const sectorName = getSectorName(s);
                    const isSrcSector = Boolean(s.sectorKey?.startsWith("src-"));
                    const isSelectedRow =
                      selectedSite === s.id &&
                      (selectedSectorKey === null || selectedSectorKey === s.sectorKey);
                    return (
                    <div
                      key={rowKey}
                      onClick={() => {
                        const nextKey = isSrcSector ? (s.sectorKey ?? null) : null;
                        skipSearchSyncRef.current = true;
                        setSelectedSite(s.id);
                        setSelectedSectorKey(nextKey);
                        setSearchTerm(s.id);
                        setFocusSite({ id: s.id, sectorKey: nextKey, timestamp: Date.now() });
                        setShowDropdown(false);
                        setShowOnMap(true);
                      }}
                      style={{
                        padding: "8px 12px",
                        cursor: "pointer",
                        fontSize: 12,
                        borderBottom: "1px solid #f1f5f9",
                        backgroundColor: isSelectedRow ? "#f0fdf4" : "transparent",
                        fontWeight: isSelectedRow ? 700 : 500,
                        color: isSelectedRow ? "#15803d" : "#1e293b",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                      onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = "#f8fafc")}
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor =
                          isSelectedRow ? "#f0fdf4" : "transparent")
                      }
                    >
                      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                        <div>{sectorName ?? s.id}</div>
                        <small style={{ color: "#64748b" }}>
                          {sectorName ? `Site: ${s.id}` : ""}
                          {s.azimuth !== undefined && `${sectorName ? " · " : ""}Azimuth: ${s.azimuth}°`}
                        </small>
                      </div>
                      <small style={{ color: "#94a3b8", flexShrink: 0, marginLeft: 12 }}>
                        {s.lat.toFixed(4)}, {s.lng.toFixed(4)}
                      </small>
                    </div>
                    );
                  })}
                  {searchMatchingSites.length > 20 && (
                    <div
                      style={{
                        padding: "6px 12px",
                        fontSize: 11,
                        color: "#64748b",
                        backgroundColor: "#f8fafc",
                        textAlign: "center",
                      }}
                    >
                      Showing 20 of {searchMatchingSites.length.toLocaleString()} matches
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="toolbar-divider" />

            <div className="status-filter">
              <select
                value={filterCol}
                onChange={(e) => {
                  setFilterCol(e.target.value);
                  setFilterVals([]);
                }}
              >
                <option value="">All columns</option>
                {sourceColumns.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              {filterCol && (
                <select
                  value={filterVals.length === 1 ? filterVals[0] : ""}
                  onChange={(e) => setFilterVals(e.target.value ? [e.target.value] : [])}
                >
                  <option value="">Any value</option>
                  {uniqueFilterVals.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="map-frame">
            <MapView
              sites={showOnMap && hasResults ? allSites : EMPTY_RESULTS.allSites}
              connections={showOnMap && hasResults ? connections : EMPTY_RESULTS.connections}
              selectedSite={selectedSite}
              selectedSectorKey={selectedSectorKey}
              onSiteClick={handleSiteClick}
              focusSite={focusSite}
              mapStyle={mapStyle}
              lineThickness={lineThickness}
              lineColor={lineColor}
              lineOpacity={lineOpacity}
              markerIconUrl="VECTOR_CIRCLE"
              iconColor={sourceIconColor}
              iconOpacity={100}
              iconScale={markerSize}
              neighborMarkerIconUrl="VECTOR_CIRCLE"
              neighborIconColor={neighborIconColor}
              neighborIconOpacity={100}
              neighborIconScale={markerSize}
              showSiteLabels={showSiteLabels}
              showSectorLabels={showSectorLabels}
              markerSize={markerSize}
              singleIconMode={!hasTarget}
              sitesWithNeighbors={sitesWithNeighbors}
              nNeighbors={nNeighbors}
              distanceUnit={distanceUnit}
              popupColumns={popupColumns}
              popupColumnsTarget={popupColumnsTarget}
              showVoronoi={showOnMap && hasResults && showVoronoi}
              calcMethod={calcMethod}
              voronoiLayers={voronoiLayers}
              beams={showOnMap && hasResults && showBeams ? beams : EMPTY_BEAMS}
              beamWidth={beamWidth}
              sidebarOpen={sidebarOpen}
              originalGisFeatures={
                !hasResults
                  ? sourceData?.gisFeatures ?? targetData?.gisFeatures ?? null
                  : null
              }
              originalGisRows={
                !hasResults
                  ? sourceData?.gisFeatures
                    ? sourceData.rows
                    : targetData?.gisFeatures
                      ? targetData.rows
                      : undefined
                  : undefined
              }
            />

            {showOnMap && showLegend && hasResults && allSites.length > 0 && (
              <div className="map-footer-info align-start">
                <div className="legend-inline">
                  <div className="legend-title">{hasTarget ? "Source vs target" : "Sites"}</div>
                  <div className="legend-list">
                    {legendItems.map((it) => (
                      <span key={it.label}>
                        <i style={{ background: it.color }} />
                        {it.label} <b>{it.count.toLocaleString()}</b>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
          {previewDataset && <DataPreview key={`${previewKind}:${previewDataset.fileName}:${previewDataset.sheetName}`} data={previewDataset} onClose={() => setPreviewKind(null)} />}
        </main>
      </div>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
