"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { SectionRecord } from "@/lib/types";
import { formatStudentName, middleInitialOf, todayPht } from "@/lib/types";
import {
  cell,
  findTable,
  normalizeCode,
  normalizeKey,
  normalizeSection,
  parseExcelDate,
  readWorkbook,
  splitFullName,
  type ParsedTable,
  type SheetRow,
} from "@/lib/excel-import";

type ImportStatus = "ready" | "duplicate" | "error";

type ExistingStudent = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  is_active: boolean;
  student_code?: string | null;
};

type StudentImportRow = {
  rowNumber: number;
  code: string;
  firstName: string;
  middleName: string;
  lastName: string;
  displayName: string;
  sectionName: string;
  gradeLevel: string;
  sectionId: string | null;
  startDate: string;
  status: ImportStatus;
  messages: string[];
};

type ImportResult = {
  imported: number;
  failed: number;
  messages: string[];
};

const STUDENT_GROUPS = [
  [
    "Student Code",
    "Student ID",
    "Student No",
    "Student Number",
    "Code",
    "ID",
    "LRN",
  ],
  ["First Name", "Firstname", "Given Name"],
  ["Middle Name", "Middle Initial", "Middle", "M.I.", "MI"],
  ["Last Name", "Lastname", "Surname", "Family Name"],
  ["Full Name", "Student Name", "Name"],
  ["Section", "Section Name"],
  ["Grade Level", "Grade", "Year Level", "Year"],
];

const CODE_ALIASES = STUDENT_GROUPS[0];
const FIRST_ALIASES = STUDENT_GROUPS[1];
const MIDDLE_ALIASES = STUDENT_GROUPS[2];
const LAST_ALIASES = STUDENT_GROUPS[3];
const FULL_ALIASES = STUDENT_GROUPS[4];
const SECTION_ALIASES = STUDENT_GROUPS[5];
const GRADE_ALIASES = STUDENT_GROUPS[6];
const START_ALIASES = [
  "Enrollment Start",
  "Start Date",
  "School Year Start",
  "Arrival Date",
  "Attendance Date",
  "Date",
];

const INPUT_CLASS =
  "mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15";

function codeKeysOf(student: ExistingStudent): string[] {
  const keys = new Set<string>();
  const add = (value: unknown) => {
    const key = normalizeCode(value);
    if (key) keys.add(key);
  };
  add(student.student_code);
  add(student.first_name);
  add(student.last_name);
  add(`${student.first_name}${student.last_name}`);
  add(`${student.last_name}${student.first_name}`);
  return [...keys];
}

function nameKeysOf(student: ExistingStudent): string[] {
  const keys = new Set<string>();
  const first = normalizeKey(student.first_name);
  const middle = normalizeKey(student.middle_name);
  const last = normalizeKey(student.last_name);
  if (first || last) {
    keys.add([first, middle, last].filter(Boolean).join(" "));
    keys.add([last, first, middle].filter(Boolean).join(" "));
    keys.add([first, last].filter(Boolean).join(" "));
  }
  return [...keys];
}

function defaultSchoolYear(today: string): string {
  const [year, month] = today.split("-").map(Number);
  const start = month >= 6 ? year : year - 1;
  return `${start}-${start + 1}`;
}

function matchSection(
  sections: SectionRecord[],
  sectionName: string,
  gradeLevel: string,
): { section: SectionRecord | null; error: string | null; missing: boolean } {
  const target = normalizeSection(sectionName);
  if (!target) {
    return { section: null, error: "Missing section", missing: true };
  }

  const matchesFor = (list: SectionRecord[]) =>
    list.filter((section) => {
      const name = normalizeSection(section.section_name);
      const combined = normalizeSection(
        `${section.grade_level} ${section.section_name}`,
      );
      const compact = normalizeSection(
        `${section.grade_level}${section.section_name}`,
      );
      return target === name || target === combined || target === compact;
    });

  let matches = matchesFor(sections.filter((section) => section.is_active));
  if (matches.length === 0) matches = matchesFor(sections);

  const grade = normalizeSection(gradeLevel);
  if (grade) {
    const byGrade = matches.filter(
      (section) => normalizeSection(section.grade_level) === grade,
    );
    if (byGrade.length > 0) matches = byGrade;
  }

  if (matches.length === 1) {
    return { section: matches[0], error: null, missing: false };
  }
  if (matches.length > 1) {
    return {
      section: null,
      error: `Multiple sections match "${sectionName}"; add a grade level`,
      missing: false,
    };
  }
  return {
    section: null,
    error: `Section "${sectionName}" was not found`,
    missing: true,
  };
}

async function fetchExistingStudents(): Promise<{
  students: ExistingStudent[];
  error: string | null;
}> {
  const supabase = createClient();
  const withCode = await supabase
    .from("students")
    .select(
      "id, first_name, middle_name, last_name, is_active, student_code",
    );

  if (!withCode.error) {
    return {
      students: (withCode.data ?? []) as unknown as ExistingStudent[],
      error: null,
    };
  }

  const fallback = await supabase
    .from("students")
    .select("id, first_name, middle_name, last_name, is_active");

  if (fallback.error) {
    return { students: [], error: fallback.error.message };
  }

  return {
    students: (fallback.data ?? []) as unknown as ExistingStudent[],
    error: null,
  };
}

function isMissingStudentCode(error: { code?: string; message: string }): boolean {
  return (
    error.code === "PGRST204" ||
    error.code === "42703" ||
    error.message.toLowerCase().includes("student_code")
  );
}

function buildRows(
  table: ParsedTable,
  existing: ExistingStudent[],
  sections: SectionRecord[],
  fallbackStartDate: string,
  createMissingSections: boolean,
): StudentImportRow[] {
  const existingCodeKeys = new Set(existing.flatMap(codeKeysOf));
  const existingNameKeys = new Set(existing.flatMap(nameKeysOf));
  const existingById = new Map(existing.map((student) => [student.id, student]));
  const seenInFile = new Map<string, number>();
  const earliestStartByKey = new Map<string, string>();
  const rows: StudentImportRow[] = [];

  for (const row of table.rows) {
    const code = String(cell(row, CODE_ALIASES) ?? "").trim();
    const firstRaw = String(cell(row, FIRST_ALIASES) ?? "").trim();
    const middleRaw = String(cell(row, MIDDLE_ALIASES) ?? "").trim();
    const lastRaw = String(cell(row, LAST_ALIASES) ?? "").trim();
    const fullRaw = String(cell(row, FULL_ALIASES) ?? "").trim();
    const sectionName = String(cell(row, SECTION_ALIASES) ?? "").trim();
    const date = parseExcelDate(cell(row, START_ALIASES));
    if (!date) continue;

    const split = !firstRaw && !lastRaw && fullRaw ? splitFullName(fullRaw) : null;
    const display = split
      ? formatStudentName({
          first_name: split.firstName,
          middle_name: split.middleName,
          last_name: split.lastName,
        })
      : formatStudentName({
          first_name: firstRaw || code,
          middle_name: middleRaw,
          last_name: lastRaw,
        });
    const key = code
      ? `code:${normalizeCode(code)}`
      : `name:${normalizeKey(display)}|${normalizeSection(sectionName)}`;
    const current = earliestStartByKey.get(key);
    if (!current || date < current) earliestStartByKey.set(key, date);
  }

  const readRow = (row: SheetRow, index: number): StudentImportRow => {
    const rowNumber = table.headerIndex + index + 2;
    const code = String(cell(row, CODE_ALIASES) ?? "").trim();
    const firstRaw = String(cell(row, FIRST_ALIASES) ?? "").trim();
    const middleRaw = String(cell(row, MIDDLE_ALIASES) ?? "").trim();
    const lastRaw = String(cell(row, LAST_ALIASES) ?? "").trim();
    const fullRaw = String(cell(row, FULL_ALIASES) ?? "").trim();
    const sectionName = String(cell(row, SECTION_ALIASES) ?? "").trim();
    const gradeLevel = String(cell(row, GRADE_ALIASES) ?? "").trim();
    const parsedStart = parseExcelDate(cell(row, START_ALIASES));
    let startDate = parsedStart ?? fallbackStartDate;

    let firstName = firstRaw;
    let middleName = middleRaw;
    let lastName = lastRaw;

    if (!firstName && !lastName && fullRaw) {
      const split = splitFullName(fullRaw);
      firstName = split.firstName;
      middleName = split.middleName;
      lastName = split.lastName;
    }

    if (!firstName && !lastName && code) {
      firstName = code;
    }

    const displayName =
      formatStudentName({
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
      }) || code;

    const messages: string[] = [];
    let status: ImportStatus = "ready";

    if (!code && !displayName) {
      messages.push("Missing student code or name");
      status = "error";
    }

    if (!sectionName) {
      messages.push("Missing section");
      status = "error";
    }

    const sectionMatch = matchSection(sections, sectionName, gradeLevel);
    if (sectionMatch.error) {
      if (createMissingSections && sectionMatch.missing && sectionName) {
        messages.push(`Will create section "${sectionName}"`);
      } else {
        messages.push(sectionMatch.error);
        status = "error";
      }
    }

    const key = code
      ? `code:${normalizeCode(code)}`
      : `name:${normalizeKey(displayName)}|${normalizeSection(sectionName)}`;

    startDate = earliestStartByKey.get(key) ?? startDate;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      messages.push("Invalid enrollment start date");
      status = "error";
    }

    const duplicateRow = seenInFile.get(key);
    if (duplicateRow !== undefined) {
      messages.push(`Duplicate of row ${duplicateRow} in this file`);
      status = "duplicate";
    } else {
      seenInFile.set(key, rowNumber);
    }

    if (status !== "duplicate") {
      if (code && existingCodeKeys.has(normalizeCode(code))) {
        messages.push("Already registered");
        status = "duplicate";
      } else if (displayName && existingNameKeys.has(normalizeKey(displayName))) {
        messages.push("Already registered");
        status = "duplicate";
      }
    }

    if (status === "duplicate" && existingCodeKeys.has(normalizeCode(code))) {
      const match = existing.find((student) =>
        codeKeysOf(student).includes(normalizeCode(code)),
      );
      if (match && existingById.has(match.id)) {
        messages.push(
          `Existing record: ${formatStudentName(match)}${match.is_active ? "" : " (inactive)"}`,
        );
      }
    }

    return {
      rowNumber,
      code,
      firstName,
      middleName,
      lastName,
      displayName,
      sectionName,
      gradeLevel,
      sectionId: sectionMatch.section?.id ?? null,
      startDate,
      status,
      messages,
    };
  };

  table.rows.forEach((row, index) => {
    rows.push(readRow(row, index));
  });

  return rows;
}

type StudentImportProps = {
  sections: SectionRecord[];
  onImported: () => void;
};

export function StudentImport({ sections, onImported }: StudentImportProps) {
  const [file, setFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState("");
  const [startDate, setStartDate] = useState(todayPht());
  const [createMissingSections, setCreateMissingSections] = useState(true);
  const [rows, setRows] = useState<StudentImportRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<ImportResult | null>(null);

  const readyRows = useMemo(
    () => rows.filter((row) => row.status === "ready"),
    [rows],
  );
  const duplicateCount = rows.filter((row) => row.status === "duplicate").length;
  const errorCount = rows.filter((row) => row.status === "error").length;

  async function parseFile(
    nextFile: File,
    nextStartDate: string,
    allowCreateSections: boolean,
  ) {
    setBusy(true);
    setParseError(null);
    setResult(null);
    setRows([]);

    try {
      const [workbook, existingResult] = await Promise.all([
        readWorkbook(nextFile),
        fetchExistingStudents(),
      ]);

      if (existingResult.error) {
        setParseError(existingResult.error);
        setBusy(false);
        return;
      }

      const table = findTable(workbook, STUDENT_GROUPS, [
        "Students",
        "Student List",
        "All Records",
        "Roster",
      ]);

      if (!table) {
        setParseError(
          "No usable sheet found. Include headers such as Student Code, First Name, Last Name, and Section.",
        );
        setBusy(false);
        return;
      }

      setRows(
        buildRows(
          table,
          existingResult.students,
          sections,
          nextStartDate,
          allowCreateSections,
        ),
      );
    } catch (error) {
      setParseError(
        error instanceof Error ? error.message : "Could not read the workbook.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const nextFile = event.target.files?.[0] ?? null;
    setFile(nextFile);
    setFileName(nextFile?.name ?? "");
    if (!nextFile) {
      setRows([]);
      setParseError(null);
      return;
    }
    await parseFile(nextFile, startDate, createMissingSections);
  }

  async function handleStartDate(event: ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setStartDate(value);
    if (file) await parseFile(file, value, createMissingSections);
  }

  async function handleCreateMissingSections(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const value = event.target.checked;
    setCreateMissingSections(value);
    if (file) await parseFile(file, startDate, value);
  }

  function clear() {
    setFile(null);
    setFileName("");
    setRows([]);
    setParseError(null);
    setResult(null);
  }

  async function confirmImport() {
    if (readyRows.length === 0) return;

    setBusy(true);
    setResult(null);
    setProgress({ done: 0, total: readyRows.length });

    const supabase = createClient();
    const messages: string[] = [];
    const importedRows = new Set<number>();
    const createdSections = new Map<string, string>();
    const activeGrades = [
      ...new Set(
        sections
          .filter((section) => section.is_active)
          .map((section) => section.grade_level),
      ),
    ];
    const fallbackGrade = activeGrades.length === 1 ? activeGrades[0] : "Unassigned";
    let imported = 0;
    let failed = 0;

    for (const row of readyRows) {
      let sectionId = row.sectionId;

      if (!sectionId) {
        const sectionKey = `${normalizeSection(row.gradeLevel)}|${normalizeSection(row.sectionName)}`;
        sectionId = createdSections.get(sectionKey) ?? null;

        if (!sectionId) {
          const { data: section, error: sectionError } = await supabase
            .from("sections")
            .insert({
              grade_level: row.gradeLevel.trim() || fallbackGrade,
              section_name:
                row.sectionName.replace(/^section\s+/i, "").trim().toUpperCase() ||
                row.sectionName.toUpperCase(),
              school_year: defaultSchoolYear(todayPht()),
              is_active: true,
            })
            .select("id")
            .single();

          if (sectionError || !section) {
            failed += 1;
            messages.push(
              `Row ${row.rowNumber} (${row.displayName}): ${sectionError?.message ?? "Section was not created"}`,
            );
            setProgress((current) => ({ ...current, done: current.done + 1 }));
            continue;
          }

          sectionId = (section as { id: string }).id;
          createdSections.set(sectionKey, sectionId);
        }
      }

      const payload = {
        first_name: row.firstName || row.code,
        middle_name: middleInitialOf(row.middleName) || null,
        last_name: row.lastName,
      };

      let created: { id: string } | null = null;
      let insertError: { code?: string; message: string } | null = null;

      const withCode = await supabase
        .from("students")
        .insert({ ...payload, student_code: row.code || null })
        .select("id")
        .single();

      if (withCode.error && isMissingStudentCode(withCode.error)) {
        const fallback = await supabase
          .from("students")
          .insert(payload)
          .select("id")
          .single();
        created = (fallback.data as { id: string } | null) ?? null;
        insertError = fallback.error;
      } else {
        created = (withCode.data as { id: string } | null) ?? null;
        insertError = withCode.error;
      }

      if (insertError || !created) {
        failed += 1;
        messages.push(
          `Row ${row.rowNumber} (${row.displayName}): ${insertError?.message ?? "Student was not created"}`,
        );
        setProgress((current) => ({ ...current, done: current.done + 1 }));
        continue;
      }

      const { error: enrollmentError } = await supabase
        .from("student_enrollments")
        .insert({
          student_id: created.id,
          section_id: sectionId,
          start_date: row.startDate,
          is_active: true,
        });

      if (enrollmentError) {
        await supabase.from("students").delete().eq("id", created.id);
        failed += 1;
        messages.push(
          `Row ${row.rowNumber} (${row.displayName}): ${enrollmentError.message}`,
        );
      } else {
        imported += 1;
        importedRows.add(row.rowNumber);
      }

      setProgress((current) => ({ ...current, done: current.done + 1 }));
    }

    setRows((current) =>
      current.filter((row) => !importedRows.has(row.rowNumber)),
    );
    setResult({ imported, failed, messages });
    setBusy(false);
    setProgress({ done: 0, total: 0 });
    onImported();
  }

  return (
    <div className="mt-6 rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Batch student registration
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Upload an Excel file with Student Code, First Name, Last Name, and
            Section columns. A Student Code alone is accepted and used as the
            student name until the full record is available.
          </p>
        </div>
        {rows.length > 0 && (
          <button
            type="button"
            onClick={clear}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="text-sm">
          Excel file (.xlsx / .xls)
          <input
            type="file"
            accept=".xlsx,.xls"
            onChange={handleFile}
            disabled={busy}
            className={INPUT_CLASS}
          />
          {fileName && (
            <span className="mt-1 block text-xs text-slate-500">{fileName}</span>
          )}
        </label>
        <label className="min-w-0 text-sm">
          Enrollment start date
          <input
            type="date"
            value={startDate}
            onChange={handleStartDate}
            disabled={busy}
            className={`${INPUT_CLASS} min-w-0`}
          />
          <span className="mt-1 block text-xs text-slate-500">
            Used when the file has no date column. Set this early enough to cover
            historical arrivals.
          </span>
        </label>
      </div>

      <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
        <input
          type="checkbox"
          checked={createMissingSections}
          onChange={handleCreateMissingSections}
          disabled={busy}
          className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-500"
        />
        Create missing sections automatically
      </label>

      {parseError && (
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {parseError}
        </p>
      )}

      {rows.length > 0 && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span>{rows.length} rows parsed</span>
            <span className="text-blue-700">{readyRows.length} ready</span>
            <span className="text-amber-700">{duplicateCount} duplicates</span>
            <span className="text-red-700">{errorCount} errors</span>
          </div>

          <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-slate-200/70">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Code</th>
                  <th className="px-3 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Section</th>
                  <th className="px-3 py-2 font-medium">Start date</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.rowNumber}
                    className={`border-t border-slate-200/70 align-top transition-colors hover:bg-blue-50/30 ${
                      row.status === "error"
                        ? "bg-red-50/60"
                        : row.status === "duplicate"
                          ? "bg-amber-50/60"
                          : ""
                    }`}
                  >
                    <td className="px-3 py-2 tabular-nums text-slate-500">
                      {row.rowNumber}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {row.code || "—"}
                    </td>
                    <td className="px-3 py-2">{row.displayName || "—"}</td>
                    <td className="px-3 py-2">
                      {row.sectionName || "—"}
                      {row.sectionId
                        ? ""
                        : createMissingSections
                          ? " (new)"
                          : " (unmatched)"}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{row.startDate}</td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          row.status === "ready"
                            ? "font-medium text-blue-700"
                            : row.status === "duplicate"
                              ? "font-medium text-amber-700"
                              : "font-medium text-red-700"
                        }
                      >
                        {row.status === "ready"
                          ? "Ready"
                          : row.status === "duplicate"
                            ? "Duplicate"
                            : "Error"}
                      </span>
                      {row.messages.length > 0 && (
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {row.messages.join(" · ")}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void confirmImport()}
              disabled={busy || readyRows.length === 0}
              className="rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
            >
              {busy && progress.total > 0
                ? `Saving ${progress.done} of ${progress.total}…`
                : busy
                  ? "Reading file…"
                  : `Confirm import (${readyRows.length})`}
            </button>
            <span className="text-xs text-slate-500">
              Only rows marked Ready are created.
            </span>
          </div>
        </>
      )}

      {result && (
        <div className="mt-3 rounded-xl border border-slate-200/70 bg-slate-50 px-3.5 py-2.5 text-sm">
          <p className="font-medium text-slate-900">
            Imported {result.imported} student
            {result.imported === 1 ? "" : "s"}
            {result.failed > 0 ? `, ${result.failed} failed` : ""}.
          </p>
          {result.messages.length > 0 && (
            <ul className="mt-1 max-h-40 space-y-1 overflow-auto text-xs text-red-700">
              {result.messages.map((message, index) => (
                <li key={`${message}-${index}`}>{message}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
