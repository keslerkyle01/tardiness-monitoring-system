"use client";

import { useState, type FormEvent, type ReactNode } from "react";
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

const CARD =
  "rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]";
const INPUT =
  "mt-1 w-full rounded-xl border border-slate-300 bg-white/90 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-blue-600 focus:ring-4 focus:ring-blue-500/15";
const PRIMARY_BUTTON =
  "inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

function SearchIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.2-3.2" />
    </svg>
  );
}

function ClockIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function EditIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function BatchIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  );
}

function initials(name: StudentSearchResult): string {
  return `${name.first_name.charAt(0)}${name.last_name.charAt(0)}`.toUpperCase();
}

function CardHeading({
  tone,
  icon,
  title,
  description,
}: {
  tone: "blue" | "red";
  icon: ReactNode;
  title: string;
  description: string;
}) {
  const toneClasses =
    tone === "blue"
      ? "bg-blue-50 text-blue-700 ring-blue-100"
      : "bg-red-50 text-red-600 ring-red-100";

  return (
    <div className="flex items-start gap-3">
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${toneClasses}`}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{description}</p>
      </div>
    </div>
  );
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
    <div className="mt-6 space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <form
          onSubmit={lookup}
          className={`${CARD} p-5 sm:p-6 lg:col-span-3`}
        >
          <CardHeading
            tone="blue"
            icon={<SearchIcon className="h-5 w-5" />}
            title="Find student"
            description="Search by name, then choose the matching student."
          />

          <label className="mt-5 block text-sm font-medium text-slate-700">
            Student name
            <div className="relative mt-1">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400">
                <SearchIcon />
              </span>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. Dela Cruz, Juan"
                className={`${INPUT} mt-0 pl-10`}
              />
            </div>
          </label>
          <button
            type="submit"
            disabled={busy || query.trim().length < 2}
            className={`${PRIMARY_BUTTON} mt-3`}
          >
            {busy ? "Searching…" : "Search"}
          </button>

          {results.length > 0 && (
            <ul className="mt-4 space-y-2">
              {results.map((result) => {
                const selected = student?.student_id === result.student_id;
                return (
                  <li key={result.student_id}>
                    <button
                      type="button"
                      onClick={() => setStudent(result)}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left text-sm transition ${
                        selected
                          ? "border-blue-300 bg-blue-50/80 ring-2 ring-blue-500/15"
                          : "border-slate-200 bg-white/70 hover:border-blue-200 hover:bg-blue-50/40"
                      }`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-blue-700 to-blue-500 text-xs font-semibold text-white">
                        {initials(result)}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-900">
                          {studentLabel(result)}
                        </span>
                        <span className="block truncate text-xs text-slate-500">
                          {studentSection(result)}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {student && (
            <div className="mt-4 flex items-center gap-3 rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-white p-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-700 text-sm font-semibold text-white">
                {initials(student)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {studentLabel(student)}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {studentSection(student)}
                </p>
              </div>
              <span className="ml-auto rounded-full bg-blue-100 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-blue-700">
                Selected
              </span>
            </div>
          )}

          {notice && (
            <p
              role="status"
              className={`mt-4 rounded-xl px-3.5 py-2.5 text-sm ${
                notice.kind === "ok"
                  ? "border border-blue-200 bg-blue-50 text-blue-700"
                  : "border border-red-200 bg-red-50 text-red-700"
              }`}
            >
              {notice.text}
            </p>
          )}
        </form>

        <div className="flex flex-col gap-6 lg:col-span-2">
          <div className={`${CARD} p-5 sm:p-6`}>
            <CardHeading
              tone="blue"
              icon={<ClockIcon />}
              title="Live arrival"
              description="Stamps the server clock (PHT) at the 06:00 time-in."
            />
            <button
              type="button"
              onClick={recordLive}
              disabled={!student || busy}
              className={`${PRIMARY_BUTTON} mt-5`}
            >
              <ClockIcon className="h-4 w-4" />
              Record arrival now
            </button>
            <p className="mt-3 text-center text-xs text-slate-500">
              {student
                ? `Ready for ${studentLabel(student)}`
                : "Select a student to enable recording."}
            </p>
          </div>

          <form onSubmit={recordManual} className={`${CARD} p-5 sm:p-6`}>
            <CardHeading
              tone="red"
              icon={<EditIcon />}
              title="Manual encoding"
              description="Backfill an arrival with an explicit date and time."
            />
            <label className="mt-5 block text-sm font-medium text-slate-700">
              Arrival date &amp; time (PHT)
              <input
                type="datetime-local"
                value={manualAt}
                onChange={(e) => setManualAt(e.target.value)}
                className={INPUT}
              />
            </label>
            <div
              className={`mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
                manualMinutes > 0
                  ? "bg-red-50 text-red-700 ring-1 ring-inset ring-red-100"
                  : "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-100"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  manualMinutes > 0 ? "bg-red-500" : "bg-blue-500"
                }`}
              />
              {manualMinutes > 0
                ? `Late by ${formatMinutes(manualMinutes)}`
                : "On time (06:00 or earlier)"}
            </div>
            <button
              type="submit"
              disabled={!student || busy}
              className="mt-4 inline-flex w-full items-center justify-center rounded-xl border border-slate-300 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-red-200 hover:bg-red-50/50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Save manual entry
            </button>
          </form>
        </div>
      </div>

      <form onSubmit={submitBatch} className={`${CARD} p-5 sm:p-6`}>
        <CardHeading
          tone="blue"
          icon={<BatchIcon />}
          title="Batch historical encoding"
          description="Paste rows to backfill several arrivals at once."
        />
        <p className="mt-4 text-xs text-slate-500">
          One row per line:{" "}
          <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-slate-700">
            LAST NAME, FIRST NAME | YYYY-MM-DD HH:MM
          </code>
          . Minutes late are computed automatically.
        </p>
        <textarea
          value={batchText}
          onChange={(e) => setBatchText(e.target.value)}
          rows={5}
          placeholder={"Dela Cruz, Juan | 2026-11-24 06:15\nSantos, Maria | 2026-11-24 06:42"}
          className={`${INPUT} font-mono`}
        />
        <button
          type="submit"
          disabled={batchBusy || batchText.trim().length === 0}
          className="mt-3 inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-700/20 transition hover:from-blue-800 hover:to-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {batchBusy ? "Saving…" : "Save batch"}
        </button>

        {batchResults.length > 0 && (
          <ul className="mt-4 space-y-1.5 text-sm">
            {batchResults.map((result, index) => (
              <li
                key={`${result.label}-${index}`}
                className={`flex items-start gap-2 rounded-lg px-3 py-1.5 ${
                  result.ok
                    ? "bg-blue-50/70 text-blue-700"
                    : "bg-red-50/70 text-red-700"
                }`}
              >
                <span
                  className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                    result.ok ? "bg-blue-500" : "bg-red-500"
                  }`}
                />
                <span>
                  <span className="font-mono">{result.label}</span> —{" "}
                  {result.ok ? "saved" : result.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </form>

      <HistoricalImport />
    </div>
  );
}
