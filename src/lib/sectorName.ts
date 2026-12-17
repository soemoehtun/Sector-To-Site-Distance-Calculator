import type { Site } from "@/types";

/** Read the imported cell/sector identifier without replacing the parent site ID. */
export function getSectorName(site: Site): string | undefined {
  for (const [column, value] of Object.entries(site.originalData ?? {})) {
    if (/^(cell|sector)[\s_-]*(name|id|code)?$/i.test(column.trim())) {
      const name = String(value ?? "").trim();
      if (name) return name;
    }
  }
  return undefined;
}
