"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { StatusBadge } from "@/components/status-badge";
import type { AttendanceRow } from "@/lib/types";
import { formatMinutes, formatPhtTime, todayPht } from "@/lib/types";

type Row = AttendanceRow & {
  students: { school_id: string; first_name: string; last_name: string } | null;
};

const SELECT_FIELDS =
  "id, student_id, attendance_date, recorded_at, applied_cutoff, status, minutes_late, is_excused, excuse_reason, excused_by, excused_at, voided_at, voided_by, void_reason, students(school_id, first_name, last_name)";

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
      p_reason: "Voided by recorder (same-day)",
    });
    setBusy(false);
    setConfirmId(null);
    if (error) {
      setNotice({ kind: "error", text: error.message });
      return;
    }
    setNotice({
      kind: "ok",
      text: `Voided ${row.students?.school_id ?? "arrival"} — record kept for history.`,
    });
    await reload();
  }

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">Today&apos;s arrivals ({todayPht()})</h3>
        <button
          type="button"
          onClick={() => void reload()}
          className="rounded-md border border-black/15 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
        >
          Refresh
        </button>
      </div>

      {notice && (
        <p
          role="status"
          className={`mt-3 rounded-md px-3 py-2 text-sm ${
            notice.kind === "ok"
              ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="mt-3 overflow-x-auto rounded-xl border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/[.04] text-left dark:bg-white/[.05]">
            <tr>
              <th className="px-4 py-2.5 font-medium">School ID</th>
              <th className="px-4 py-2.5 font-medium">Student</th>
              <th className="px-4 py-2.5 font-medium">Arrival (PHT)</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">Minutes late</th>
              <th className="px-4 py-2.5 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.id}
                className="border-t border-black/10 align-top dark:border-white/10"
              >
                <td className="px-4 py-2.5 font-mono">
                  {row.students?.school_id ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  {row.students
                    ? `${row.students.first_name} ${row.students.last_name}`
                    : "—"}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {formatPhtTime(row.recorded_at)}
                </td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={row.status} />
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {row.minutes_late && row.minutes_late > 0
                    ? formatMinutes(row.minutes_late)
                    : "—"}
                </td>
                <td className="px-4 py-2.5">
                  {row.voided_at ? (
                    <span className="text-xs text-zinc-500">
                      Voided: {row.void_reason ?? ""}
                    </span>
                  ) : confirmId === row.id ? (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => void voidRow(row)}
                        disabled={busy}
                        className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium dark:border-white/20"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmId(row.id);
                        setNotice(null);
                      }}
                      className="rounded-md border border-black/15 px-2.5 py-1 text-xs font-medium transition-colors hover:bg-black/[.04] dark:border-white/20 dark:hover:bg-white/[.06]"
                    >
                      Void
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-center text-zinc-500">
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