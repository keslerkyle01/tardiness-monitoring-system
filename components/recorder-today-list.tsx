"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow } from "@/lib/types";
import {
  formatMinutes,
  formatPhtTime,
  formatStudentName,
  phtInputValue,
  todayPht,
} from "@/lib/types";
import { LoadingTableRow } from "@/components/loading-state";

type Row = AttendanceRow & {
  students: {
    first_name: string;
    middle_name: string | null;
    last_name: string;
  } | null;
};

const SELECT_FIELDS =
  "id, student_id, attendance_date, recorded_at, applied_cutoff, status, minutes_late, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, students(first_name, middle_name, last_name)";

async function fetchToday(): Promise<{ rows: Row[]; error: string | null }> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("attendance")
    .select(SELECT_FIELDS)
    .eq("attendance_date", todayPht())
    .order("recorded_at", { ascending: true });

  if (error) return { rows: [], error: error.message };
  return { rows: (data ?? []) as unknown as Row[], error: null };
}

export function RecorderTodayList() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [correctId, setCorrectId] = useState<string | null>(null);
  const [correctValue, setCorrectValue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchToday().then((result) => {
      if (!active) return;
      setLoading(false);
      if (result.error) {
        setNotice({ kind: "error", text: result.error });
        setRows([]);
        return;
      }
      setRows(result.rows);
    });
    return () => {
      active = false;
    };
  }, []);

  async function reload() {
    setLoading(true);
    const result = await fetchToday();
    setLoading(false);
    if (result.error) {
      setNotice({ kind: "error", text: result.error });
      setRows([]);
      return;
    }
    setRows(result.rows);
  }

  async function voidRow(row: Row) {
    setBusy(true);
    setNotice(null);
    const supabase = createClient();
    const { error } = await supabase.rpc("void_arrival", {
      p_attendance_id: row.id,
    });
    setBusy(false);
    setConfirmId(null);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Voided ${row.students ? formatStudentName(row.students) : "arrival"} — record kept for history.`,
    });
    await reload();
  }

  function openCorrect(row: Row) {
    setCorrectId(row.id);
    setCorrectValue(phtInputValue(row.recorded_at));
    setConfirmId(null);
    setNotice(null);
  }

  async function submitCorrect(row: Row) {
    if (!correctValue) return;
    setBusy(true);
    setNotice(null);

    const supabase = createClient();
    const { data, error } = await supabase.rpc("correct_arrival", {
      p_attendance_id: row.id,
      p_new_recorded_at: `${correctValue}:00+08:00`,
    });

    setBusy(false);
    setCorrectId(null);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Corrected ${row.students ? formatStudentName(row.students) : "arrival"} — status is now ${data?.status ?? "updated"}.`,
    });
    await reload();
  }

  const activeRows = rows.filter((row) => !row.voided_at);
  const lateCount = activeRows.filter((row) => row.status === "late").length;
  const onTimeCount = activeRows.length - lateCount;

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Today&apos;s arrivals
          </h3>
          <p className="text-xs text-slate-500">{todayPht()} · PHT</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/70 bg-white/90 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            {activeRows.length} total
          </span>
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-100 bg-blue-50/90 px-3 py-1 text-xs font-medium text-blue-700 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
            {onTimeCount} on time
          </span>
          <span className="inline-flex items-center gap-2 rounded-full border border-red-100 bg-red-50/90 px-3 py-1 text-xs font-medium text-red-700 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
            {lateCount} late
          </span>
          <button
            type="button"
            onClick={() => void reload()}
            className="rounded-lg border border-slate-300 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white"
          >
            Refresh
          </button>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-3 rounded-xl px-3.5 py-2.5 text-sm ${
            notice.kind === "ok"
              ? "border border-blue-200 bg-blue-50 text-blue-700"
              : "border border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-3 overflow-x-auto rounded-2xl border border-white/70 bg-white/95 shadow-[0_12px_40px_-16px_rgba(30,64,175,0.35)]">
        <table className="w-full text-sm">
          <thead className="bg-gradient-to-r from-slate-50 to-blue-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-semibold">Student</th>
              <th className="px-4 py-3 font-semibold">Arrival (PHT)</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Minutes late</th>
              <th className="px-4 py-3 font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-slate-200/70 align-top transition-colors hover:bg-blue-50/30"
              >
                <td className="px-4 py-3 font-medium text-slate-900">
                  {row.students ? formatStudentName(row.students) : "—"}
                </td>
                <td className="px-4 py-3 tabular-nums text-slate-600">
                  {formatPhtTime(row.recorded_at)}
                </td>
                <td className="px-4 py-3">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-4 py-3 tabular-nums text-slate-600">
                  {row.minutes_late && row.minutes_late > 0
                    ? formatMinutes(row.minutes_late)
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  {row.voided_at ? (
                    <span className="text-xs text-slate-500">Voided</span>
                  ) : correctId === row.id ? (
                    <div className="flex flex-col gap-1">
                      <input
                        type="datetime-local"
                        value={correctValue}
                        onChange={(e) => setCorrectValue(e.target.value)}
                        disabled={busy}
                        className="rounded-lg border border-slate-300 bg-white/90 px-2 py-1 text-xs outline-none transition focus:border-blue-600 focus:ring-2 focus:ring-blue-500/15"
                      />
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => void submitCorrect(row)}
                          disabled={busy || !correctValue}
                          className="rounded-lg bg-blue-700 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-800 disabled:opacity-50"
                        >
                          {busy ? "Saving…" : "Save"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCorrectId(null)}
                          disabled={busy}
                          className="rounded-lg border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-white"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : confirmId === row.id ? (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void voidRow(row)}
                        disabled={busy}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-red-700 disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => openCorrect(row)}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                      >
                        Correct
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmId(row.id);
                          setCorrectId(null);
                          setNotice(null);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                      >
                        Void
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {loading && (
              <LoadingTableRow colSpan={5} label="Loading today's arrivals…" />
            )}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                  No arrivals recorded today yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}