import * as XLSX from "xlsx";

export type CellValue = string | number | boolean | Date | null | undefined;
export type SheetRow = Record<string, CellValue>;

export type ParsedTable = {
  sheetName: string;
  headers: string[];
  rows: SheetRow[];
  headerIndex: number;
};

export function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function normalizeKey(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeCode(value: unknown): string {
  return String(value ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
}

export function normalizeSection(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/section/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export async function readWorkbook(file: File): Promise<XLSX.WorkBook> {
  const buffer = await file.arrayBuffer();
  return XLSX.read(buffer, { type: "array", cellDates: true });
}

export function findHeaderRow(
  matrix: CellValue[][],
  groups: string[][],
  scan = 20,
): number {
  let best = -1;
  let bestScore = 0;
  const limit = Math.min(matrix.length, scan);

  for (let index = 0; index < limit; index += 1) {
    const cells = (matrix[index] ?? [])
      .map((cell) => normalizeHeader(cell))
      .filter(Boolean);
    let score = 0;
    for (const group of groups) {
      if (group.some((alias) => cells.includes(normalizeHeader(alias)))) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = index;
    }
  }

  return bestScore >= 2 ? best : -1;
}

export function tableFromSheet(
  sheetName: string,
  sheet: XLSX.WorkSheet,
  groups: string[][],
): ParsedTable | null {
  const matrix = XLSX.utils.sheet_to_json<CellValue[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
    raw: true,
  });

  const headerIndex = findHeaderRow(matrix, groups);
  if (headerIndex < 0) return null;

  const headerRow = matrix[headerIndex] ?? [];
  const headers = headerRow.map((cell) => normalizeHeader(cell));
  const rows: SheetRow[] = [];

  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const values = matrix[index] ?? [];
    if (
      values.every(
        (value) => value === "" || value === null || value === undefined,
      )
    ) {
      continue;
    }

    const row: SheetRow = {};
    headers.forEach((header, column) => {
      if (header) row[header] = values[column];
    });
    rows.push(row);
  }

  return { sheetName, headers, rows, headerIndex };
}

export function findTable(
  workbook: XLSX.WorkBook,
  groups: string[][],
  preferredSheets: string[] = [],
): ParsedTable | null {
  const ordered: string[] = [];
  const seen = new Set<string>();

  for (const preferred of preferredSheets) {
    const actual = workbook.SheetNames.find(
      (name) => name.toLowerCase() === preferred.toLowerCase(),
    );
    if (actual && !seen.has(actual)) {
      seen.add(actual);
      ordered.push(actual);
    }
  }

  for (const name of workbook.SheetNames) {
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }

  for (const name of ordered) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const table = tableFromSheet(name, sheet, groups);
    if (table && table.rows.length > 0) return table;
  }

  return null;
}

export function cell(row: SheetRow, aliases: string[]): CellValue {
  for (const alias of aliases) {
    const value = row[normalizeHeader(alias)];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return value;
    }
  }
  return "";
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseExcelDate(value: CellValue): string | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    return `${String(parsed.y).padStart(4, "0")}-${pad2(parsed.m)}-${pad2(parsed.d)}`;
  }

  const text = String(value).trim();
  if (!text) return null;

  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial > 0 && serial < 2_958_466) return parseExcelDate(serial);
  }

  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text);
  if (match) {
    return `${match[1]}-${pad2(Number(match[2]))}-${pad2(Number(match[3]))}`;
  }

  match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(text);
  if (match) {
    return `${match[3]}-${pad2(Number(match[1]))}-${pad2(Number(match[2]))}`;
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  }

  return null;
}

export function parseExcelTime(value: CellValue): string | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return value
      .toLocaleTimeString("en-GB", {
        timeZone: "Asia/Manila",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
      .slice(0, 5);
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    let fraction = value;
    if (fraction >= 1) fraction -= Math.floor(fraction);
    if (fraction < 0) return null;
    const total = Math.round(fraction * 1440) % 1440;
    return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
  }

  const text = String(value).trim();
  if (!text) return null;

  const match = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp]\.?[Mm]\.?)?/.exec(
    text,
  );
  if (!match) return null;

  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[4]?.toLowerCase().replace(/\./g, "");

  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;

  return `${pad2(hour)}:${pad2(minute)}`;
}

export function splitFullName(value: string): {
  firstName: string;
  middleName: string;
  lastName: string;
} {
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return { firstName: "", middleName: "", lastName: "" };

  if (text.includes(",")) {
    const [lastPart, restPart = ""] = text.split(",", 2);
    const rest = restPart.trim().split(" ").filter(Boolean);
    return {
      firstName: rest[0] ?? "",
      middleName: rest.slice(1).join(" "),
      lastName: lastPart.trim(),
    };
  }

  const parts = text.split(" ").filter(Boolean);
  if (parts.length === 1) {
    return { firstName: parts[0], middleName: "", lastName: "" };
  }
  if (parts.length === 2) {
    return { firstName: parts[0], middleName: "", lastName: parts[1] };
  }

  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(" "),
    lastName: parts[parts.length - 1],
  };
}
