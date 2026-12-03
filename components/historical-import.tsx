"use client";

import { useMemo, useState, type ChangeEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { SectionRecord } from "@/lib/types";
import {
  computeMinutesLate,
  formatStudentName,
  todayPht,
} from "@/lib/types";
import {
  cell,
  findTable,
  normalizeCode,
  normalizeKey,
  normalizeSection,
  parseExcelDate,
  parseExcelTime,
  readWorkbook,
  splitFullName,
  type ParsedTable,
  type SheetRow,
} from "@/lib/excel-import";

type ImportStatus = "ready" | "warning" | "duplicate" | "error";

type ExistingStudent = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  is_active: boolean;
  student_code?: string | null;
};

type CurrentSection = {
  gradeLevel: string;
  sectionName: string;
};

type AttendanceImportRow = {
  rowNumber: number;
  code: string;
  studentName: string;
  studentId: string | null;
  fileSection: string;
  studentSection: string;
  date: string;
  time: string;
  minutesLate: number | null;
  recordedAt: string;
  status: ImportStatus;
  messages: string[];
};

type ImportResult = {
  imported: number;
  failed: number;
  messages: string[];
};

type StudentMatch = {
  student: ExistingStudent | null;
  error: string | null;
};

const ATTENDANCE_GROUPS = [
  [
    "Student Code",
    "Student ID",
    "Student No",
    "Student Number",
    "Code",
    "ID",
    "LRN",
  ],
  ["Student", "Student Name", "Full Name", "Name"],
  [
    "Arrival Date",
    "Attendance Date",
    "Date",
  ],
  ["Arrival Time", "Time In", "Time", "Arrival"],
  ["Minutes Late", "Late Minutes", "Minutes", "Mins Late", "Mins"],
  ["Section", "Section Name"],
];

const CODE_ALIASES = ATTENDANCE_GROUPS[0];
const NAME_ALIASES = ATTENDANCE_GROUPS[1];
const DATE_ALIASES = ATTENDANCE_GROUPS[2];
const TIME_ALIASES = ATTENDANCE_GROUPS[3];
const MINUTES_ALIASES = ATTENDANCE_GROUPS[4];
const SECTION_ALIASES = ATTENDANCE_GROUPS[5];

const INPUT_CLASS =
  "mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function addToMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const current = map.get(key);
  if (current) current.push(value);
  else map.set(key, [value]);
}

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

function matchStudent(
  code: string,
  name: string,
  fileSection: string,
  codeMap: Map<string, ExistingStudent[]>,
  nameMap: Map<string, ExistingStudent[]>,
  sectionMap: Map<string, CurrentSection>,
): StudentMatch {
  let candidates: ExistingStudent[] = [];

  if (code) {
    candidates = codeMap.get(normalizeCode(code)) ?? [];
  }

  if (candidates.length === 0 && name) {
    candidates = nameMap.get(normalizeKey(name)) ?? [];
    if (candidates.length === 0) {
      const split = splitFullName(name);
      const nameCandidates = [
        [split.firstName, split.middleName, split.lastName]
          .map(normalizeKey)
          .filter(Boolean)
          .join(" "),
        [split.lastName, split.firstName, split.middleName]
          .map(normalizeKey)
          .filter(Boolean)
          .join(" "),
        [split.firstName, split.lastName]
          .map(normalizeKey)
          .filter(Boolean)
          .join(" "),
      ];
      for (const key of nameCandidates) {
        const found = nameMap.get(key);
        if (found && found.length > 0) {
          candidates = found;
          break;
        }
      }
    }
  }

  if (candidates.length === 0) {
    return {
      student: null,
      error: code
        ? `No registered student with code ${code}`
        : name
          ? `No registered student named ${name}`
          : "Missing student code or name",
    };
  }

  if (candidates.length === 1) return { student: candidates[0], error: null };

  const target = normalizeSection(fileSection);
  if (target) {
    const filtered = candidates.filter((student) => {
      const current = sectionMap.get(student.id);
      if (!current) return false;
      return (
        normalizeSection(current.sectionName) === target ||
        normalizeSection(`${current.gradeLevel} ${current.sectionName}`) ===
          target
      );
    });
    if (filtered.length === 1) return { student: filtered[0], error: null };
  }

  return {
    student: null,
    error: `Multiple students match ${code || name}; add a section to disambiguate`,
  };
}

function timeFromMinutes(minutes: number): string {
  const total = (((6 * 60 + minutes) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

function isSchoolDay(date: string, calendar: Map<string, boolean>): boolean {
  const exception = calendar.get(date);
  if (exception !== undefined) return exception;
  const [year, month, day] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

async function fetchReferenceData(): Promise<{
  students: ExistingStudent[];
  sections: SectionRecord[];
  sectionByStudent: Map<string, CurrentSection>;
  error: string | null;
}> {
  const supabase = createClient();
  const withCode = await supabase
    .from("students")
    .select("id, first_name, middle_name, last_name, is_active, student_code");

  let students: ExistingStudent[];
  if (!withCode.error) {
    students = (withCode.data ?? []) as unknown as ExistingStudent[];
  } else {
    const fallback = await supabase
      .from("students")
      .select("id, first_name, middle_name, last_name, is_active");
    if (fallback.error) {
      return {
        students: [],
        sections: [],
        sectionByStudent: new Map(),
        error: fallback.error.message,
      };
    }
    students = (fallback.data ?? []) as unknown as ExistingStudent[];
  }

  const [sectionsResult, enrollmentsResult] = await Promise.all([
    supabase
      .from("sections")
      .select("id, grade_level, section_name, school_year, is_active")
      .order("grade_level")
      .order("section_name"),
    supabase
      .from("student_enrollments")
      .select("student_id, section_id, is_active, start_date, end_date")
      .order("start_date", { ascending: false }),
  ]);

  if (sectionsResult.error) {
    return {
      students: [],
      sections: [],
      sectionByStudent: new Map(),
      error: sectionsResult.error.message,
    };
  }
  if (enrollmentsResult.error) {
    return {
      students: [],
      sections: [],
      sectionByStudent: new Map(),
      error: enrollmentsResult.error.message,
    };
  }

  const sections = (sectionsResult.data ?? []) as SectionRecord[];
  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const sectionByStudent = new Map<string, CurrentSection>();
  const today = todayPht();

  for (const enrollment of enrollmentsResult.data ?? []) {
    if (!enrollment.is_active) continue;
    if (enrollment.start_date > today) continue;
    if (enrollment.end_date !== null && enrollment.end_date < today) continue;
    if (sectionByStudent.has(enrollment.student_id)) continue;

    const section = sectionById.get(enrollment.section_id);
    if (section) {
      sectionByStudent.set(enrollment.student_id, {
        gradeLevel: section.grade_level,
        sectionName: section.section_name,
      });
    }
  }

  return { students, sections, sectionByStudent, error: null };
}

async function fetchExistingAttendance(
  dates: string[],
): Promise<{ keys: Set<string>; error: string | null }> {
  if (dates.length === 0) return { keys: new Set(), error: null };

  const supabase = createClient();
  const { data, error } = await supabase
    .from("attendance")
    .select("student_id, attendance_date")
    .in("attendance_date", dates)
    .is("voided_at", null);

  if (error) return { keys: new Set(), error: error.message };

  return {
    keys: new Set(
      (data ?? []).map((row) => `${row.student_id}|${row.attendance_date}`),
    ),
    error: null,
  };
}

async function fetchCalendar(
  dates: string[],
): Promise<Map<string, boolean>> {
  if (dates.length === 0) return new Map();
  const supabase = createClient();
  const { data } = await supabase
    .from("calendar_exceptions")
    .select("exception_date, is_school_day")
    .in("exception_date", dates);

  return new Map(
    (data ?? []).map((row) => [row.exception_date, row.is_school_day]),
  );
}

function buildRows(
  table: ParsedTable,
  students: ExistingStudent[],
  sectionByStudent: Map<string, CurrentSection>,
  existingAttendance: Set<string>,
  calendar: Map<string, boolean>,
): AttendanceImportRow[] {
  const codeMap = new Map<string, ExistingStudent[]>();
  const nameMap = new Map<string, ExistingStudent[]>();
  for (const student of students) {
    for (const key of codeKeysOf(student)) addToMap(codeMap, key, student);
    for (const key of nameKeysOf(student)) addToMap(nameMap, key, student);
  }

  const seenInFile = new Map<string, number>();
  const today = todayPht();
  const rows: AttendanceImportRow[] = [];

  const readRow = (row: SheetRow, index: number): AttendanceImportRow => {
    const rowNumber = table.headerIndex + index + 2;
    const code = String(cell(row, CODE_ALIASES) ?? "").trim();
    const name = String(cell(row, NAME_ALIASES) ?? "").trim();
    const fileSection = String(cell(row, SECTION_ALIASES) ?? "").trim();
    const date = parseExcelDate(cell(row, DATE_ALIASES)) ?? "";
    const minutesRaw = cell(row, MINUTES_ALIASES);
    const minutesText = String(minutesRaw ?? "").trim();
    const providedMinutes =
      minutesText === ""
        ? null
        : Number(minutesText.replace(/[^0-9.-]/g, ""));

    let time = parseExcelTime(cell(row, TIME_ALIASES)) ?? "";
    if (!time && providedMinutes !== null && Number.isFinite(providedMinutes)) {
      time = timeFromMinutes(providedMinutes);
    }

    const messages: string[] = [];
    let status: ImportStatus = "ready";

    if (!date) {
      messages.push("Missing or invalid arrival date");
      status = "error";
    }

    if (!time) {
      messages.push("Missing or invalid arrival time");
      status = "error";
    }

    if (
      minutesText !== "" &&
      (providedMinutes === null || !Number.isFinite(providedMinutes))
    ) {
      messages.push("Invalid minutes late");
      status = "error";
    }

    if (date && date > today) {
      messages.push("Future dates are not allowed");
      status = "error";
    }

    if (date && !isSchoolDay(date, calendar)) {
      messages.push("Not a school day");
      status = "error";
    }

    const recordedAt = date && time ? `${date}T${time}:00+08:00` : "";
    const computedMinutes =
      date && time ? computeMinutesLate(recordedAt, date) : null;

    if (
      computedMinutes !== null &&
      providedMinutes !== null &&
      Number.isFinite(providedMinutes) &&
      Math.abs(computedMinutes - providedMinutes) > 1
    ) {
      messages.push(
        `Minutes late (${providedMinutes}) does not match arrival time (${computedMinutes})`,
      );
      status = "error";
    }

    const match = matchStudent(
      code,
      name,
      fileSection,
      codeMap,
      nameMap,
      sectionByStudent,
    );

    if (match.error || !match.student) {
      messages.push(match.error ?? "Student not found");
      status = "error";
    }

    const student = match.student;
    const current = student ? sectionByStudent.get(student.id) : undefined;
    const studentSection = current
      ? `${current.gradeLevel} · ${current.sectionName}`
      : "";

    if (student && !student.is_active) {
      messages.push("Student is inactive");
      status = "error";
    }

    if (
      student &&
      fileSection &&
      current &&
      normalizeSection(fileSection) !== normalizeSection(current.sectionName) &&
      normalizeSection(`${current.gradeLevel} ${current.sectionName}`) !==
        normalizeSection(fileSection)
    ) {
      messages.push(
        `File section ${fileSection} differs from current section ${studentSection}`,
      );
      if (status === "ready") status = "warning";
    }

    if (student && date) {
      const key = `${student.id}|${date}`;
      const duplicateRow = seenInFile.get(key);
      if (duplicateRow !== undefined) {
        messages.push(`Duplicate of row ${duplicateRow} in this file`);
        status = "duplicate";
      } else {
        seenInFile.set(key, rowNumber);
      }

      if (status !== "duplicate" && existingAttendance.has(key)) {
        messages.push("Attendance already exists for this date");
        status = "duplicate";
      }
    }

    return {
      rowNumber,
      code,
      studentName: student ? formatStudentName(student) : code || name,
      studentId: student?.id ?? null,
      fileSection,
      studentSection,
      date,
      time,
      minutesLate: computedMinutes,
      recordedAt,
      status,
      messages,
    };
  };

  table.rows.forEach((row, index) => {
    rows.push(readRow(row, index));
  });

  return rows;
}

async function recordHistoricalArrival(
  supabase: ReturnType<typeof createClient>,
  studentId: string,
  recordedAt: string,
): Promise<{ error: { message: string } | null }> {
  const result = await supabase.rpc("record_manual_arrival", {
    p_student_id: studentId,
    p_recorded_at: recordedAt,
  });

  if (
    result.error &&
    /p_reason|function .*not found|could not find the function|schema cache/i.test(
      result.error.message,
    )
  ) {
    return supabase.rpc("record_manual_arrival", {
      p_student_id: studentId,
      p_recorded_at: recordedAt,
      p_reason: "Batch historical import",
    });
  }

  return result;
}

export function HistoricalImport() {
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<AttendanceImportRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<ImportResult | null>(null);

  const importableRows = useMemo(
    () => rows.filter((row) => row.status === "ready" || row.status === "warning"),
    [rows],
  );
  const duplicateCount = rows.filter((row) => row.status === "duplicate").length;
  const errorCount = rows.filter((row) => row.status === "error").length;

  async function parseFile(nextFile: File) {
    setBusy(true);
    setParseError(null);
    setResult(null);
    setRows([]);

    try {
      const [workbook, reference] = await Promise.all([
        readWorkbook(nextFile),
        fetchReferenceData(),
      ]);

      if (reference.error) {
        setParseError(reference.error);
        setBusy(false);
        return;
      }

      const table = findTable(workbook, ATTENDANCE_GROUPS, [
        "All Records",
        "Attendance",
        "Records",
      ]);

      if (!table) {
        setParseError(
          "No usable sheet found. Include headers such as Student Code, Arrival Date, and Arrival Time.",
        );
        setBusy(false);
        return;
      }

      const dates = [
        ...new Set(
          table.rows
            .map((row) => parseExcelDate(cell(row, DATE_ALIASES)))
            .filter((date): date is string => Boolean(date)),
        ),
      ];

      const [existing, calendar] = await Promise.all([
        fetchExistingAttendance(dates),
        fetchCalendar(dates),
      ]);

      if (existing.error) {
        setParseError(existing.error);
        setBusy(false);
        return;
      }

      setRows(
        buildRows(
          table,
          reference.students,
          reference.sectionByStudent,
          existing.keys,
          calendar,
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
    setFileName(nextFile?.name ?? "");
    if (!nextFile) {
      setRows([]);
      setParseError(null);
      return;
    }
    await parseFile(nextFile);
  }

  function clear() {
    setFileName("");
    setRows([]);
    setParseError(null);
    setResult(null);
  }

  async function confirmImport() {
    if (importableRows.length === 0) return;

    setBusy(true);
    setResult(null);
    setProgress({ done: 0, total: importableRows.length });

    const supabase = createClient();
    const messages: string[] = [];
    const importedRows = new Set<number>();
    let imported = 0;
    let failed = 0;

    for (const row of importableRows) {
      if (!row.studentId) {
        failed += 1;
        messages.push(`Row ${row.rowNumber}: student not matched`);
        setProgress((current) => ({ ...current, done: current.done + 1 }));
        continue;
      }

      const response = await recordHistoricalArrival(
        supabase,
        row.studentId,
        row.recordedAt,
      );

      if (response.error) {
        failed += 1;
        messages.push(
          `Row ${row.rowNumber} (${row.studentName}, ${row.date}): ${response.error.message}`,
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
  }

  return (
    <div className="mt-6 rounded-2xl border border-white/70 bg-white/95 p-5 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)] sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-100">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-5 w-5"
            >
              <path d="M12 16V4" />
              <path d="m7 9 5-5 5 5" />
              <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
          </span>
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Batch historical encoding — Excel import
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Upload an Excel file with Student Code, Arrival Date, Arrival Time,
              and Minutes Late columns. Rows are matched to registered students
              before anything is saved.
            </p>
          </div>
        </div>
        {rows.length > 0 && (
          <button
            type="button"
            onClick={clear}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-white disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>

      <label className="mt-3 block text-sm">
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

      {parseError && (
        <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {parseError}
        </p>
      )}

      {rows.length > 0 && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span>{rows.length} rows parsed</span>
            <span className="text-blue-700">
              {importableRows.length} ready
            </span>
            <span className="text-amber-700">{duplicateCount} duplicates</span>
            <span className="text-red-700">{errorCount} errors</span>
          </div>

          <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-slate-200/70">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Student</th>
                  <th className="px-3 py-2 font-medium">Section</th>
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Time</th>
                  <th className="px-3 py-2 font-medium">Minutes</th>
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
                          : row.status === "warning"
                            ? "bg-yellow-50/50"
                            : ""
                    }`}
                  >
                    <td className="px-3 py-2 tabular-nums text-slate-500">
                      {row.rowNumber}
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-medium">
                        {row.studentName || "—"}
                      </span>
                      {row.code && row.studentName !== row.code && (
                        <span className="ml-1 font-mono text-xs text-slate-500">
                          {row.code}
                        </span>
                      )}
                      {row.studentSection && (
                        <span className="mt-0.5 block text-xs text-slate-500">
                          Current: {row.studentSection}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{row.fileSection || "—"}</td>
                    <td className="px-3 py-2 tabular-nums">{row.date || "—"}</td>
                    <td className="px-3 py-2 tabular-nums">{row.time || "—"}</td>
                    <td className="px-3 py-2 tabular-nums">
                      {row.minutesLate ?? "—"}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          row.status === "ready"
                            ? "font-medium text-blue-700"
                            : row.status === "warning"
                              ? "font-medium text-yellow-700"
                              : row.status === "duplicate"
                                ? "font-medium text-amber-700"
                                : "font-medium text-red-700"
                        }
                      >
                        {row.status === "ready"
                          ? "Ready"
                          : row.status === "warning"
                            ? "Ready (warning)"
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
              disabled={busy || importableRows.length === 0}
              className="rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 disabled:opacity-50"
            >
              {busy && progress.total > 0
                ? `Saving ${progress.done} of ${progress.total}…`
                : busy
                  ? "Reading file…"
                  : `Confirm import (${importableRows.length})`}
            </button>
            <span className="text-xs text-slate-500">
              Only matched rows are saved. The 06:00 PHT cutoff still applies.
            </span>
          </div>
        </>
      )}

      {result && (
        <div className="mt-3 rounded-xl border border-slate-200/70 bg-slate-50 px-3.5 py-2.5 text-sm">
          <p className="font-medium text-slate-900">
            Imported {result.imported} attendance record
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
