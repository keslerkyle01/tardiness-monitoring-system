"use client";

import { useState, type FormEvent } from "react";
import { HistoricalImport } from "@/components/historical-import";
import { createClient } from "@/lib/supabase/client";
import type { AttendanceRow, StudentSearchResult } from "@/lib/types";
import {
  computeMinutesLate,
  formatMiddleInitial,
  formatMinutes,
  formatPhtTime,
  nowLocalInputValue,
} from "@/lib/types";

type Notice = { kind: "ok" | "error"; text: string } | null;

type BatchEntry = {
  lastName: string;
  firstName: string;
  recordedAt: string;
};

type BatchResult = {
  label: string;
  ok: boolean;
  message: string;
};

function studentLabel(student: StudentSearchResult): string {
  const initial = formatMiddleInitial(student.middle_name);
  return `${student.last_name}, ${student.first_name}${initial ? ` ${initial}` : ""}`;
}

function studentSection(student: StudentSearchResult): string {
  return (
    [student.grade_level, student.section_name].filter(Boolean).join(" · ") ||
    "No section"
  );
}

function parseBatch(input: string): {
  entries: BatchEntry[];
  errors: string[];
} {
  const entries: BatchEntry[] = [];
  const errors: string[] = [];

  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;

    const pipe = line.split("|");
    if (pipe.length !== 2) {
      errors.push(
        `Line ${index + 1}: expected "LAST NAME, FIRST NAME | YYYY-MM-DD HH:MM".`,
      );
      return;
    }

    const [lastName, firstName] = pipe[0]
      .split(",")
      .map((part) => part.trim());
    if (!lastName || !firstName) {
      errors.push(
        `Line ${index + 1}: include both last name and first name.`,
      );
      return;
    }

    const datePart = pipe[1].trim();
    const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(datePart);
    if (!match) {
      errors.push(`Line ${index + 1}: invalid date/time "${datePart}".`);
      return;
    }

    entries.push({
      lastName,
      firstName,
      recordedAt: `${match[1]}T${match[2]}:00+08:00`,
    });
  });

  return { entries, errors };
}

export function AttendanceRecorder() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<StudentSearchResult[]>([]);
  const [student, setStudent] = useState<StudentSearchResult | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const [manualAt, setManualAt] = useState(nowLocalInputValue());

  const [batchText, setBatchText] = useState("");
  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);

  const manualMinutes = manualAt
    ? computeMinutesLate(`${manualAt}:00+08:00`, manualAt.slice(0, 10))
    : 0;

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const needle = query.trim();
    setNotice(null);
    setStudent(null);
    setResults([]);

    if (needle.length < 2) {
      setNotice({ kind: "error", text: "Enter at least 2 characters of a name." });
      return;
    }

    setBusy(true);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("find_students", {
      p_query: needle,
    });
    setBusy(false);

    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }

    const rows = (data ?? []) as StudentSearchResult[];
    if (rows.length === 0) {
      setNotice({
        kind: "error",
        text: `No active student found for "${needle}".`,
      });
      return;
    }

    setResults(rows);
  }

  function showResult(
    data: AttendanceRow | null,
    error: { message: string } | null,
    verb: string,
  ) {
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }

    const minutes =
      data?.minutes_late ??
      (data ? computeMinutesLate(data.recorded_at, data.attendance_date) : 0);
    const late = (data?.status ?? "on_time") === "late";

    setNotice({
      kind: "ok",
      text: `${verb} — ${late ? `LATE by ${formatMinutes(minutes)}` : "ON TIME"} at ${formatPhtTime(data?.recorded_at ?? null)} (time-in ${data?.applied_cutoff ?? "06:00"}).`,
    });
  }

  async function recordLive() {
    if (!student) return;
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("record_arrival", {
      p_student_id: student.student_id,
    });
    setBusy(false);
    showResult(data as AttendanceRow | null, error, "Arrival recorded");
  }

  async function recordManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!student) return;
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("record_manual_arrival", {
      p_student_id: student.student_id,
      p_recorded_at: `${manualAt}:00+08:00`,
    });
    setBusy(false);
    showResult(data as AttendanceRow | null, error, "Manual entry saved");
  }

  async function submitBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setBatchResults([]);

    const { entries, errors } = parseBatch(batchText);
    const parsedErrors: BatchResult[] = errors.map((message) => ({
      label: "—",
      ok: false,
      message,
    }));

    if (entries.length === 0) {
      setBatchResults(parsedErrors);
      setNotice({
        kind: "error",
        text: "No valid rows found. Use one LAST NAME, FIRST NAME | YYYY-MM-DD HH:MM per line.",
      });
      return;
    }

    setBatchBusy(true);
    const supabase = createClient();
    const results: BatchResult[] = [...parsedErrors];

    for (const entry of entries) {
      const label = `${entry.lastName}, ${entry.firstName}`;
      const { data: matches, error: findError } = await supabase.rpc(
        "find_students",
        { p_query: label },
      );

      if (findError) {
        results.push({ label, ok: false, message: findError.message });
        continue;
      }

      const exact = ((matches ?? []) as StudentSearchResult[]).filter(
        (candidate) =>
          candidate.last_name.toLowerCase() === entry.lastName.toLowerCase() &&
          candidate.first_name.toLowerCase() === entry.firstName.toLowerCase(),
      );

      if (exact.length === 0) {
        results.push({ label, ok: false, message: "Student not found" });
        continue;
      }
      if (exact.length > 1) {
        results.push({
          label,
          ok: false,
          message: "Multiple students match this name",
        });
        continue;
      }

      const { error } = await supabase.rpc("record_manual_arrival", {
        p_student_id: exact[0].student_id,
        p_recorded_at: entry.recordedAt,
      });

      results.push({
        label,
        ok: !error,
        message: error?.message ?? `Saved ${entry.recordedAt}`,
      });
    }

    setBatchBusy(false);
    setBatchResults(results);

    const saved = results.filter((result) => result.ok).length;
    setNotice({
      kind: saved === results.length ? "ok" : "error",
      text: `${saved} of ${results.length} rows saved.`,
    });
  }

  return (
    <div className="mt-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={lookup}
          className="rounded-lg border border-slate-200 bg-white shadow-sm p-5"
        >
          <h3 className="text-base font-semibold text-slate-900">Find student</h3>
          <label className="mt-3 block text-sm">
            Student name
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Dela Cruz, Juan"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
            />
          </label>
          <button
            type="submit"
            disabled={busy || query.trim().length < 2}
            className="mt-3 w-full rounded-lg bg-blue-700 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? "Working…" : "Search"}
          </button>

          {results.length > 0 && (
            <ul className="mt-4 space-y-1">
              {results.map((result) => {
                const selected = student?.student_id === result.student_id;
                return (
                  <li key={result.student_id}>
                    <button
                      type="button"
                      onClick={() => setStudent(result)}
                      className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                        selected
                          ? "border-blue-300 bg-blue-50 text-blue-800"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <span className="font-medium">{studentLabel(result)}</span>
                      <span className="ml-2 text-xs text-slate-500">
                        {studentSection(result)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {student && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm">
              <p className="font-medium">{studentLabel(student)}</p>
              <p className="text-xs text-slate-500">{studentSection(student)}</p>
            </div>
          )}

          {notice && (
            <p
              role="status"
              className={`mt-4 rounded-lg px-3 py-2 text-sm ${
                notice.kind === "ok"
                  ? "border border-blue-200 bg-blue-50 text-blue-700"
                  : "border border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {notice.text}
            </p>
          )}
        </form>

        <div className="flex flex-col gap-6">
          <div className="rounded-lg border border-slate-200 bg-white shadow-sm p-5">
            <h3 className="text-base font-semibold text-slate-900">Live arrival</h3>
            <p className="mt-1 text-xs text-slate-500">
              Uses the server clock (PHT) and the 06:00 time-in.
            </p>
            <button
              type="button"
              onClick={recordLive}
              disabled={!student || busy}
              className="mt-3 w-full rounded-lg bg-blue-700 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50"
            >
              Record arrival now
            </button>
          </div>

          <form
            onSubmit={recordManual}
            className="rounded-lg border border-slate-200 bg-white shadow-sm p-5"
          >
            <h3 className="text-base font-semibold text-slate-900">Manual encoding</h3>
            <label className="mt-3 block text-sm">
              Arrival date &amp; time (PHT)
              <input
                type="datetime-local"
                value={manualAt}
                onChange={(e) => setManualAt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </label>
            <p className="mt-2 text-xs text-slate-500">
              {manualMinutes > 0
                ? `Late by ${formatMinutes(manualMinutes)}.`
                : "On time (06:00 or earlier)."}
            </p>
            <button
              type="submit"
              disabled={!student || busy}
              className="mt-3 w-full rounded-lg border border-slate-300 py-2 text-sm font-medium transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              Save manual entry
            </button>
          </form>
        </div>
      </div>

      <form
        onSubmit={submitBatch}
        className="mt-6 rounded-lg border border-slate-200 bg-white shadow-sm p-5"
      >
        <h3 className="text-base font-semibold text-slate-900">Batch historical encoding</h3>
        <p className="mt-1 text-xs text-slate-500">
          One row per line:{" "}
          <code className="rounded bg-slate-100 px-1 py-0.5 font-mono">
            LAST NAME, FIRST NAME | YYYY-MM-DD HH:MM
          </code>
          . Minutes late are computed automatically.
        </p>
        <textarea
          value={batchText}
          onChange={(e) => setBatchText(e.target.value)}
          rows={5}
          placeholder={"Dela Cruz, Juan | 2026-11-24 06:15\nSantos, Maria | 2026-11-24 06:42"}
          className="mt-3 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
        />
        <button
          type="submit"
          disabled={batchBusy || batchText.trim().length === 0}
          className="mt-3 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50"
        >
          {batchBusy ? "Saving…" : "Save batch"}
        </button>

        {batchResults.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm">
            {batchResults.map((result, index) => (
              <li
                key={`${result.label}-${index}`}
                className={result.ok ? "text-blue-700" : "text-red-700"}
              >
                <span className="font-mono">{result.label}</span> —{" "}
                {result.ok ? "saved" : result.message}
              </li>
            ))}
          </ul>
        )}
      </form>

      <HistoricalImport />
    </div>
  );
}
