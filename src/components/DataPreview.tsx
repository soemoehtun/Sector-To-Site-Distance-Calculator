import { useEffect, useMemo, useState } from "react";
import Papa from "papaparse";
import type { Dataset, Row } from "@/types";

const PAGE_SIZE = 100;

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

interface DataPreviewProps {
  data: Dataset;
  onClose: () => void;
}

export default function DataPreview({ data, onClose }: DataPreviewProps) {
  const { fileName, rows: rawRows, columns: headers } = data;
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ column: string; direction: 1 | -1 } | null>(null);

  useEffect(() => {
    setPage(0);
    setQuery("");
    setSort(null);
  }, [data]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const result: { row: Row; index: number }[] = [];
    for (let i = 0; i < rawRows.length; i++) {
      const row = rawRows[i];
      if (
        !needle ||
        headers.some((h) => displayValue(row[h]).toLowerCase().includes(needle))
      ) {
        result.push({ row, index: i });
      }
    }
    if (sort) {
      const { column, direction } = sort;
      result.sort(
        (a, b) =>
          displayValue(a.row[column]).localeCompare(displayValue(b.row[column]), undefined, {
            numeric: true,
            sensitivity: "base",
          }) * direction,
      );
    }
    return result;
  }, [rawRows, headers, query, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * PAGE_SIZE;

  const exportCSV = () => {
    const csv = Papa.unparse(
      {
        fields: headers,
        data: rows.map(({ row }) => headers.map((h) => displayValue(row[h]))),
      },
      { escapeFormulae: true },
    );
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    const baseName = fileName ? fileName.replace(/\.[^.]+$/, "") : "Site Data";
    link.download = `${baseName}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="workspace-data-panel">
    <section id="import-preview" className="map-data-preview" aria-label="Data preview">
      <div className="data-preview-heading">
        <label className="data-preview-search">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            aria-label="Search preview rows"
            placeholder="Search rows or attributes..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <div className="data-preview-actions">
        <span className="data-preview-count" aria-live="polite">
          {rows.length.toLocaleString()}
          {query ? ` / ${rawRows.length.toLocaleString()}` : ""} rows
        </span>
        <button
          type="button"
          className="data-preview-export"
          title="Export all matching rows as CSV"
          onClick={exportCSV}
          disabled={!rows.length}
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          Export CSV
        </button>
        <button
          type="button"
          className="data-preview-close"
          aria-label="Close data preview"
          onClick={onClose}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
        </div>
      </div>

      <div className="data-preview-scroll" tabIndex={0} aria-label="Preview table">
        <table>
          <thead>
            <tr>
              <th scope="col" className="data-preview-row-number">#</th>
              {headers.map((header) => (
                <th
                  scope="col"
                  key={header}
                  aria-sort={
                    sort?.column === header
                      ? sort.direction === 1
                        ? "ascending"
                        : "descending"
                      : "none"
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSort({
                        column: header,
                        direction: sort?.column === header ? (sort.direction === 1 ? -1 : 1) : 1,
                      });
                      setPage(0);
                    }}
                  >
                    {header}
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="m3 16 4 4 4-4" />
                      <path d="M7 20V4" />
                      <path d="m21 8-4-4-4 4" />
                      <path d="M17 4v16" />
                    </svg>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(start, start + PAGE_SIZE).map(({ row, index }, offset) => (
              <tr key={index}>
                <td className="data-preview-row-number">{start + offset + 1}</td>
                {headers.map((header) => {
                  const text = displayValue(row[header]);
                  return (
                    <td key={header} title={text}>
                      {text || "—"}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={headers.length + 1} className="data-preview-empty">
                  No matching rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {rows.length > PAGE_SIZE && (
        <div className="data-preview-pagination">
          <span>
            Rows {(start + 1).toLocaleString()}–{Math.min(start + PAGE_SIZE, rows.length).toLocaleString()} of{" "}
            {rows.length.toLocaleString()}
          </span>
          <nav className="data-preview-page-controls" aria-label="Preview pagination">
          <button type="button" aria-label="Previous preview page" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
            <span aria-hidden="true">‹</span> Previous
          </button>
          <span className="data-preview-page-status" aria-live="polite">{currentPage + 1} / {pageCount.toLocaleString()}</span>
          <button
            type="button"
            aria-label="Next preview page"
            disabled={currentPage >= pageCount - 1}
            onClick={() => setPage(currentPage + 1)}
          >
            Next <span aria-hidden="true">›</span>
          </button>
          </nav>
        </div>
      )}
    </section>
    </div>
  );
}
