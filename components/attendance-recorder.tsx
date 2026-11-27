"use client";

import { useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AttendanceRow, StudentSummary } from "@/lib/types";
import {
  computeMinutesLate,
  formatMinutes,
  formatPhtTime,
  nowLocalInputValue,
} from "@/lib/types";

type Notice = { kind: "ok" | "error"; text: string } | null;

type BatchEntry = {
  schoolId: string;
  attendanceDate: string;
  recordedAt: string;
};

type BatchResult = {
  schoolId: string;
  ok: boolean;
  message: string;
};

function parseBatch(input: string): {
  entries: BatchEntry[];
  errors: string[];
} {
  const entries: BatchEntry[] = [];
  const errors: string[] = [];

  input.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line) return;

    const parts = line.split(/[,\t]+/).map((part) => part.trim());
    if (parts.length < 2) {
      errors.push(
        `Line ${index + 1}: expected "SCHOOL_ID, YYYY-MM-DD HH:MM".`,
      );
      return;
    }

    const schoolId = parts[0].toUpperCase();
    const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(parts[1]);
    if (!match) {
      errors.push(`Line ${index + 1}: invalid date/time "${parts[1]}".`);
      return;
    }

    entries.push({
      schoolId,
      attendanceDate: match[1],
      recordedAt: `${match[1]}T${match[2]}:00+08:00`,
    });
  });

  return { entries, errors };
}

export function AttendanceRecorder() {
  const [schoolId, setSchoolId] = useState("");
  const [student, setStudent] = useState<StudentSummary | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const [manualAt, setManualAt] = useState(nowLocalInputValue());
  const [reason, setReason] = useState("");

  const [batchText, setBatchText] = useState("");
  const [batchReason, setBatchReason] = useState("");
  const [batchResults, setBatchResults] = useState<BatchResult[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);

  const manualMinutes = manualAt
    ? computeMinutesLate(`${manualAt}:00+08:00`, manualAt.slice(0, 10))
    : 0;

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setStudent(null);
    setBusy(true);

    const supabase = createClient();
    const { data, error } = await supabase
      .from("students")
      .select("id, school_id, first_name, middle_name, last_name")
      .eq("school_id", schoolId.trim().toUpperCase())
      .eq("is_active", true)
      .maybeSingle();

    setBusy(false);

    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    if (!data) {
      setNotice({
        kind: "error",
        text: `No active student found for "${schoolId.trim()}".`,
      });
      return;
    }
    setStudent(data as StudentSummary);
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
      p_school_id: student.school_id,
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
      p_school_id: student.school_id,
      p_recorded_at: `${manualAt}:00+08:00`,
      p_reason: reason.trim() || "Manual encoding",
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
      schoolId: "—",
      ok: false,
      message,
    }));

    if (entries.length === 0) {
      setBatchResults(parsedErrors);
      setNotice({
        kind: "error",
        text: "No valid rows found. Use one SCHOOL_ID, YYYY-MM-DD HH:MM per line.",
      });
      return;
    }

    setBatchBusy(true);
    const supabase = createClient();
    const results: BatchResult[] = [...parsedErrors];

    for (const entry of entries) {
      const { error } = await supabase.rpc("record_manual_arrival", {
        p_school_id: entry.schoolId,
        p_recorded_at: entry.recordedAt,
        p_reason: batchReason.trim() || "Batch historical encoding",
      });

      results.push({
        schoolId: entry.schoolId,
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
          className="rounded-xl border border-black/10 p-5 dark:border-white/10"
        >
          <h3 className="text-sm font-semibold">Find student</h3>
          <label className="mt-3 block text-sm">
            School ID
            <input
              value={schoolId}
              onChange={(e) => setSchoolId(e.target.value)}
              placeholder="e.g. 2026-0001"
              className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 font-mono uppercase outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
            />
          </label>
          <button
            type="submit"
            disabled={busy || schoolId.trim().length === 0}
            className="mt-3 w-full rounded-md bg-foreground py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Working…" : "Look up"}
          </button>

          {student && (
            <div className="mt-4 rounded-lg bg-black/[.03] p-3 text-sm dark:bg-white/[.05]">
              <p className="font-medium">
                {student.first_name} {student.last_name}
              </p>
              <p className="font-mono text-xs text-zinc-500 dark:text-zinc-400">
                {student.school_id}
              </p>
            </div>
          )}

          {notice && (
            <p
              role="status"
              className={`mt-4 rounded-md px-3 py-2 text-sm ${
                notice.kind === "ok"
                  ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
              }`}
            >
              {notice.text}
            </p>
          )}
        </form>

        <div className="flex flex-col gap-6">
          <div className="rounded-xl border border-black/10 p-5 dark:border-white/10">
            <h3 className="text-sm font-semibold">Live arrival</h3>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Uses the server clock (PHT) and the 06:00 time-in.
            </p>
            <button
              type="button"
              onClick={recordLive}
              disabled={!student || busy}
              className="mt-3 w-full rounded-md bg-foreground py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              Record arrival now
            </button>
          </div>

          <form
            onSubmit={recordManual}
            className="rounded-xl border border-black/10 p-5 dark:border-white/10"
          >
            <h3 className="text-sm font-semibold">Manual encoding</h3>
            <label className="mt-3 block text-sm">
              Arrival date &amp; time (PHT)
              <input
                type="datetime-local"
                value={manualAt}
                onChange={(e) => setManualAt(e.target.value)}
                className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
              />
            </label>
            <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
              {manualMinutes > 0
                ? `Late by ${formatMinutes(manualMinutes)}.`
                : "On time (06:00 or earlier)."}
            </p>
            <label className="mt-3 block text-sm">
              Reason
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Late arrival encoded from paper log"
                className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
              />
            </label>
            <button
              type="submit"
              disabled={!student || busy}
              className="mt-3 w-full rounded-md border border-black/15 py-2 text-sm font-medium transition-colors hover:bg-black/[.04] disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/[.06]"
            >
              Save manual entry
            </button>
          </form>
        </div>
      </div>

      <form
        onSubmit={submitBatch}
        className="mt-6 rounded-xl border border-black/10 p-5 dark:border-white/10"
      >
        <h3 className="text-sm font-semibold">Batch historical encoding</h3>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          One row per line:{" "}
          <code className="rounded bg-black/[.06] px-1 py-0.5 font-mono dark:bg-white/[.08]">
            SCHOOL_ID, YYYY-MM-DD HH:MM
          </code>
          . Minutes late are computed automatically.
        </p>
        <textarea
          value={batchText}
          onChange={(e) => setBatchText(e.target.value)}
          rows={5}
          placeholder={"2026-0001, 2026-11-24 06:15\n2026-0002, 2026-11-24 06:42"}
          className="mt-3 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 font-mono text-sm outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
        />
        <label className="mt-3 block text-sm">
          Reason
          <input
            value={batchReason}
            onChange={(e) => setBatchReason(e.target.value)}
            placeholder="e.g. Historical records from paper log"
            className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-3 py-2 outline-none focus:border-black/40 dark:border-white/20 dark:focus:border-white/50"
          />
        </label>
        <button
          type="submit"
          disabled={batchBusy || batchText.trim().length === 0}
          className="mt-3 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {batchBusy ? "Saving…" : "Save batch"}
        </button>

        {batchResults.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm">
            {batchResults.map((result, index) => (
              <li
                key={`${result.schoolId}-${index}`}
                className={
                  result.ok
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-red-700 dark:text-red-300"
                }
              >
                <span className="font-mono">{result.schoolId}</span> —{" "}
                {result.ok ? "saved" : result.message}
              </li>
            ))}
          </ul>
        )}
      </form>
    </div>
  );
}
